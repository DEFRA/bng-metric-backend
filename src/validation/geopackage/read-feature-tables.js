import {
  FEATURE_UUID,
  isInheritedColumn,
  withParentBaseline
} from 'bng-library/bng-service'
import { wkbToGeoJSON } from 'bng-library/gpkg-io'

import { createLogger } from '../../common/helpers/logging/logger.js'
import {
  logPerf,
  perfNow,
  msSince,
  memoryUsageMb
} from '../../common/helpers/perf-evidence.js'

import {
  EPSG_WGS84,
  EPSG_BNG,
  GPKG_MAGIC_BYTE_G,
  GPKG_MAGIC_BYTE_P,
  GPKG_FLAGS_BYTE_INDEX,
  GPKG_HEADER_BYTES,
  GPKG_ENVELOPE_INDICATOR_MASK,
  GPKG_ENVELOPE_SIZES,
  GPKG_CONTENTS_FEATURES_DATA_TYPE
} from './geopackage-constants.js'
import {
  SAFE_SQL_IDENTIFIER,
  quoteSqliteIdent
} from './geopackage-internals-sqlite.js'
import {
  resolveTemplateTables,
  templateFeatureProperties
} from './service-template/template-tables.js'

const logger = createLogger()

/**
 * Single-pass reader for the feature layers of an open BNG Service template
 * GeoPackage. Every table the template mapping reads at the requested stage
 * is opened, selected and walked exactly once, each row yielding its
 * attribute columns and, where wanted, its decoded GeoJSON geometry, which
 * the geometry and data-quality validation downstream consumes.
 */

/** SRIDs the service can hand on to PostGIS. */
const SUPPORTED_SRIDS = new Set([EPSG_WGS84, EPSG_BNG])

/**
 * How much of a feature layer a read should materialise.
 *
 * Three modes rather than a boolean, because decoding a geometry blob into a
 * GeoJSON object graph costs roughly 14x the file size, and almost nothing
 * needs the result. The data-quality checks read `feature.properties` and never
 * touch a coordinate; persistence needs the geometry only as the JSON text it
 * binds into SQL. GEOS is the sole consumer of the object graph, and it opens
 * the file itself in its worker.
 *
 * - `properties` one feature per row carrying its attribute columns, with the
 *                geometry left as an undecoded blob. What the data-quality
 *                checks need.
 * - `serialised` properties plus the geometry as JSON TEXT, with the decoded
 *                object graph dropped. What persistence needs: the insert binds
 *                the text straight into ST_GeomFromGeoJSON and never reads a
 *                coordinate. The object graph costs roughly three times its own
 *                serialisation, so holding only the text is most of the saving.
 * - `full`       properties plus BOTH the object graph and its serialisation.
 *                What GEOS needs — it walks coordinates — and nothing else.
 */
export const FEATURE_READ_MODE = Object.freeze({
  properties: 'properties',
  serialised: 'serialised',
  full: 'full'
})

/**
 * The logical layers a read returns, each an empty list when the file's
 * template mapping finds no table for it.
 */
const LOGICAL_LAYERS = Object.freeze([
  'redline',
  'areas',
  'hedgerows',
  'watercourses',
  'trees',
  'verticalHabitats'
])

/**
 * @typedef {object} FeatureTable
 * @property {string} tableName actual `gpkg_contents.table_name`
 * @property {Map<string, string|null>} columnMap how each of the table's
 *   columns is carried
 * @property {string|null} geometryColumn registered geometry column name
 * @property {number|null} nativeSrid registered `srs_id`
 * @property {object[]} features decoded GeoJSON features (decoded layers only)
 * @property {Error|null} selectFailure table/column could not be read
 * @property {Error|null} decodeFailure first geometry that could not be decoded
 */

/**
 * Decode a GeoPackage geometry blob into a GeoJSON geometry and its SRS id.
 *
 * The GeoPackageBinary header is validated here (magic + envelope indicator,
 * per OGC GeoPackage 1.2 §2.1.3) so a malformed baseline is rejected rather
 * than silently accepted. The WKB → GeoJSON decode itself is delegated to
 * bng-library/gpkg-io (`wkbToGeoJSON`), which is the single source of truth
 * for the format.
 *
 * @param {Buffer} blob
 * @returns {{ geometry: object, srsId: number } | null}
 */
function decodeGpkgBlob(blob) {
  if (!blob || blob.length < GPKG_HEADER_BYTES) {
    return null
  }
  if (blob[0] !== GPKG_MAGIC_BYTE_G || blob[1] !== GPKG_MAGIC_BYTE_P) {
    throw new Error('Invalid GeoPackage geometry blob: bad magic')
  }
  const flags = blob[GPKG_FLAGS_BYTE_INDEX]
  const envelopeIndicator = (flags >> 1) & GPKG_ENVELOPE_INDICATOR_MASK
  if (GPKG_ENVELOPE_SIZES[envelopeIndicator] === undefined) {
    throw new Error(
      `Invalid GeoPackage envelope indicator: ${envelopeIndicator}`
    )
  }
  const isLittleEndian = (flags & 0x01) === 1
  const srsId = isLittleEndian ? blob.readInt32LE(4) : blob.readInt32BE(4)
  return { geometry: wkbToGeoJSON(blob), srsId }
}

/**
 * Feature layer names as registered in gpkg_contents, in their original case.
 * @param {import('better-sqlite3').Database} db
 * @returns {string[]}
 */
function featureTableNames(db) {
  return db
    .prepare(
      'SELECT table_name FROM gpkg_contents WHERE lower(CAST(data_type AS TEXT)) = ?'
    )
    .all(GPKG_CONTENTS_FEATURES_DATA_TYPE)
    .map((row) => row.table_name)
}

/**
 * @param {import('better-sqlite3').Database} db
 * @param {string} tableName
 * @returns {{ column_name: string, srs_id: number } | undefined}
 */
function geometryRegistration(db, tableName) {
  return db
    .prepare(
      'SELECT column_name, srs_id FROM gpkg_geometry_columns WHERE lower(table_name) = ?'
    )
    .get(tableName.toLowerCase())
}

/**
 * @param {import('better-sqlite3').Database} db
 * @param {string} tableName
 * @returns {string[]}
 */
function tableColumnNames(db, tableName) {
  return db
    .prepare(`PRAGMA table_info(${quoteSqliteIdent(tableName)})`)
    .all()
    .map((column) => column.name)
}

/**
 * Every row of the table, or the error that stopped us reading it.
 * @param {import('better-sqlite3').Database} db
 * @param {FeatureTable} table
 * @returns {object[] | null}
 */
function selectAllRows(db, table) {
  try {
    return db
      .prepare(`SELECT * FROM ${quoteSqliteIdent(table.tableName)}`)
      .all()
  } catch (err) {
    table.selectFailure = err
    return null
  }
}

// A baseline row's length, which a version 1.0 post-intervention row held as
// its Baseline Length.
const LENGTH_COLUMN = 'Length'

/**
 * The columns of a baseline table a post-intervention row takes from its
 * parent, with the parent's id: its baseline values, and its length.
 *
 * @param {import('better-sqlite3').Database} db
 * @param {string} parentTable
 * @returns {string[]}
 */
function parentColumns(db, parentTable) {
  return tableColumnNames(db, parentTable).filter(
    (column) =>
      column === FEATURE_UUID ||
      column === LENGTH_COLUMN ||
      isInheritedColumn(column)
  )
}

/**
 * The rows of a post-intervention table that holds no baseline values
 * (template version 1.1 on, BMD-1255), each with its parent's filled in: the
 * baseline row its parent_uuid names. A value the row holds is kept, and a row
 * with no parent, or a Newly Planted tree, takes none (bng-library's
 * withParentBaseline). The rest of the pipeline then reads the row as the same
 * site's version 1.0 row. When the baseline table cannot be read the rows are
 * returned as they are, and the checks on that table report it.
 *
 * @param {import('better-sqlite3').Database} db
 * @param {object[]} rows
 * @param {string} parentTable
 * @returns {object[]}
 */
function withParentValues(db, rows, parentTable) {
  const columns = parentColumns(db, parentTable)
  if (!columns.includes(FEATURE_UUID)) {
    return rows
  }
  try {
    const parents = db
      .prepare(
        `SELECT ${columns.map(quoteSqliteIdent).join(', ')} FROM ${quoteSqliteIdent(parentTable)}`
      )
      .all()
    return withParentBaseline(parents, rows)
  } catch (err) {
    logger.warn(
      `readFeatureTables: the parents in ${parentTable} could not be read (${err.message}); ${rows.length} rows read without their baseline values`
    )
    return rows
  }
}

/**
 * Decode one row into a GeoJSON Feature in its native SRID (PostGIS reprojects
 * to 27700 in-query). Returns null for a blob too short to carry a header.
 * @param {object} row
 * @param {Buffer} blob
 * @param {FeatureTable} table
 * @param {boolean} keepGeometryObject retain the decoded object graph as well
 *   as its serialisation. False for the persistence read, which binds the text
 *   into SQL and never looks at a coordinate.
 */
function decodeFeature(row, blob, table, keepGeometryObject) {
  const decoded = decodeGpkgBlob(blob)
  if (!decoded) {
    return null
  }

  const featureSrid = decoded.srsId || table.nativeSrid
  if (!SUPPORTED_SRIDS.has(featureSrid)) {
    throw new Error(
      `Unsupported SRID ${featureSrid} in table ${table.tableName}. ` +
        `Supported: ${[...SUPPORTED_SRIDS].join(', ')}.`
    )
  }

  const feature = {
    type: 'Feature',
    properties: templateFeatureProperties(
      row,
      table.geometryColumn,
      table.columnMap
    ),
    // Stringified once here so validation, sizing and persist can all reuse
    // it rather than each re-serialising the same geometry. In-memory only.
    geometryJson: JSON.stringify(decoded.geometry),
    nativeSrid: featureSrid
  }
  if (keepGeometryObject) {
    feature.nativeGeometry = decoded.geometry
  }
  // Otherwise `decoded.geometry` goes out of scope here and the object graph
  // becomes garbage immediately, leaving only the text behind.
  return feature
}

/**
 * The single pass: collect every row with a geometry, decoding it once where
 * the mode wants it. A row whose geometry cannot be decoded records the
 * failure and leaves the remaining rows undecoded; toLayers surfaces it.
 *
 * @param {object[]} rows
 * @param {FeatureTable} table
 * @param {string} mode one of {@link FEATURE_READ_MODE}
 */
function scanRows(rows, table, mode) {
  const keepGeometryObject = mode === FEATURE_READ_MODE.full
  const decode = keepGeometryObject || mode === FEATURE_READ_MODE.serialised

  for (const row of rows) {
    const blob = row[table.geometryColumn]
    if (blob === null || blob === undefined) {
      continue
    }
    if (table.decodeFailure) {
      return
    }
    collectRow(row, blob, table, { decode, keepGeometryObject })
  }
}

/**
 * Collect one row at the requested depth: a decoded feature for the
 * geometry-bearing modes, attributes only for `properties`.
 *
 * @param {object} row
 * @param {Buffer} blob
 * @param {FeatureTable} table
 * @param {{ decode: boolean, keepGeometryObject: boolean }} depth
 */
function collectRow(row, blob, table, { decode, keepGeometryObject }) {
  if (decode) {
    collectFeature(row, blob, table, keepGeometryObject)
  } else {
    collectProperties(row, table)
  }
}

/**
 * @param {object} row
 * @param {Buffer} blob
 * @param {FeatureTable} table
 */
function collectFeature(row, blob, table, keepGeometryObject) {
  try {
    const feature = decodeFeature(row, blob, table, keepGeometryObject)
    if (feature) {
      table.features.push(feature)
    }
  } catch (err) {
    table.decodeFailure = err
  }
}

/**
 * The properties-only counterpart of {@link collectFeature}: the attribute
 * columns, and deliberately no geometry.
 *
 * The SRID check that {@link decodeFeature} performs is skipped along with the
 * decode, which is safe here because nothing downstream of a properties-only
 * read touches a coordinate — an unsupported SRID still surfaces from the `full`
 * read on the persistence path, before anything is written.
 *
 * @param {object} row
 * @param {FeatureTable} table
 */
function collectProperties(row, table) {
  table.features.push({
    type: 'Feature',
    properties: templateFeatureProperties(
      row,
      table.geometryColumn,
      table.columnMap
    )
  })
}

/**
 * @param {string} tableName
 * @param {Map<string, string | null>} columnMap
 * @returns {FeatureTable}
 */
function emptyFeatureTable(tableName, columnMap) {
  return {
    tableName,
    columnMap,
    geometryColumn: null,
    nativeSrid: null,
    features: [],
    selectFailure: null,
    decodeFailure: null
  }
}

/**
 * Read one registered feature layer end to end.
 * @param {import('better-sqlite3').Database} db
 * @param {string} tableName
 * @param {string} mode one of {@link FEATURE_READ_MODE}
 * @param {Map<string, string | null>} columnMap how the table's columns are
 *   carried
 * @param {string} [parentTable] the baseline table a post-intervention row
 *   takes its baseline values from, when its own table holds none
 * @returns {FeatureTable}
 */
function readFeatureTable(db, tableName, mode, columnMap, parentTable) {
  const table = emptyFeatureTable(tableName, columnMap)

  const registration = geometryRegistration(db, tableName)
  if (!registration) {
    return table
  }
  table.geometryColumn = registration.column_name
  table.nativeSrid = registration.srs_id
  if (!SAFE_SQL_IDENTIFIER.test(table.geometryColumn)) {
    return table
  }

  // Heap is sampled either side of each stage so the evidence separates the two
  // costs this read carries: pulling the raw WKB blobs out of SQLite, and
  // expanding them into GeoJSON object graphs. They scale very differently —
  // the fetch tracks the file size, the decode multiplies it — and knowing the
  // split is what tells us whether batching the decode is worth the work.
  //
  // heapUsed moves under GC as well as under allocation, so a single delta is
  // indicative rather than exact, and a negative one just means a collection
  // landed mid-stage. Read these across several files, not off one line.
  const heapBefore = memoryUsageMb().heapUsedMb
  const fetchStart = perfNow()
  const selected = selectAllRows(db, table)
  const rows =
    selected && parentTable
      ? withParentValues(db, selected, parentTable)
      : selected
  const fetchMs = msSince(fetchStart)
  const heapAfterFetch = memoryUsageMb().heapUsedMb
  if (!rows) {
    return table
  }
  if (!tableColumnNames(db, tableName).includes(table.geometryColumn)) {
    table.selectFailure = new Error(`no such column: ${table.geometryColumn}`)
    return table
  }

  const scanStart = perfNow()
  scanRows(rows, table, mode)
  // Evidence (Item 2 — every feature and geometry is loaded synchronously): the
  // whole table is pulled into memory with .all(), then every row is collected
  // (and, when decoding, unpacked to GeoJSON) in this synchronous walk.
  // better-sqlite3 has no async mode, so the event loop is blocked for
  // fetchMs + decodeMs together, and both grow with the row count.
  logPerf(logger, 'sync-feature-load', {
    table: tableName,
    rowCount: rows.length,
    featureCount: table.features.length,
    mode,
    fetchMs,
    decodeMs: msSince(scanStart),
    fetchHeapMb: heapAfterFetch - heapBefore,
    decodeHeapMb: memoryUsageMb().heapUsedMb - heapAfterFetch
  })
  return table
}

/**
 * Read the layers of one stage of a BNG Service template file from an open
 * GeoPackage — one SELECT and one walk per table. Each logical layer comes
 * from the table its `source` names, with each column carried as the template
 * version's mapping says.
 *
 * @param {import('better-sqlite3').Database} db
 * @param {{ mode: string, source: import('./service-template/template-tables.js').TemplateReadSource }} options
 *   `mode` is one of {@link FEATURE_READ_MODE}
 * @returns {{
 *   tables: Map<string, FeatureTable>,
 *   logicalTables: Map<string, string>,
 *   missingLayers: string[],
 *   tableNames: string[]
 * }}
 */
export function readFeatureTables(db, { mode, source }) {
  const tableNames = featureTableNames(db)
  const { logicalTables, missingLayers, columnMaps, parentTables } =
    resolveTemplateTables(tableNames, source)

  const tables = new Map()
  for (const tableName of logicalTables.values()) {
    const key = tableName.toLowerCase()
    tables.set(
      key,
      readFeatureTable(
        db,
        tableName,
        mode,
        columnMaps.get(key),
        parentTables.get(key)
      )
    )
  }

  return { tables, logicalTables, missingLayers, tableNames }
}

/**
 * Shape the result of {@link readFeatureTables} into the layers object the
 * geometry and data-quality validation consumes.
 *
 * A layer that could not be read or decoded throws here rather than during the
 * read, so that a file the format gate rejects reports its validation errors
 * instead of an exception.
 *
 * @param {ReturnType<typeof readFeatureTables>} featureTables
 * @returns {{
 *   redline: object[],
 *   areas: object[],
 *   hedgerows: object[],
 *   watercourses: object[],
 *   trees: object[],
 *   verticalHabitats: object[],
 *   missingLayers: string[],
 *   layerTables: Record<string, string>
 * }} `layerTables` names the table each layer was read from, so a message
 *   can name it
 */
export function toLayers({ tables, logicalTables, missingLayers }) {
  const layers = {}
  for (const logical of LOGICAL_LAYERS) {
    layers[logical] = []
  }

  for (const [logical, tableName] of logicalTables) {
    const table = tables.get(tableName.toLowerCase())
    const failure = table.selectFailure ?? table.decodeFailure
    if (failure) {
      throw failure
    }
    layers[logical] = table.features
  }

  layers.missingLayers = missingLayers
  layers.layerTables = Object.fromEntries(logicalTables)
  return layers
}
