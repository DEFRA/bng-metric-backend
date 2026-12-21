import Database from 'better-sqlite3'

import { createLogger } from '../../common/helpers/logging/logger.js'
import { ERROR_CODES, makeError } from './errors.js'
import {
  GPKG_APPLICATION_IDS,
  GPKG_CONTENTS_FEATURES_DATA_TYPE
} from './geopackage-constants.js'
import { readFeatureTables, toLayers } from './read-feature-tables.js'

const logger = createLogger()

/**
 * System tables that every valid GeoPackage must contain.
 */
const REQUIRED_SYSTEM_TABLES = [
  'gpkg_contents',
  'gpkg_geometry_columns',
  'gpkg_spatial_ref_sys'
]

const INVALID_FILE_ERROR = makeError(
  ERROR_CODES.GPKG_INVALID_FILE,
  'File is not a valid GeoPackage'
)

/**
 * Is this a GeoPackage at all: a GeoPackage application_id, then the system
 * tables every GeoPackage has, ahead of anything template-specific.
 *
 * @param {import('better-sqlite3').Database} db
 * @returns {Array<{ code: string, message: string }>} empty when it is
 */
function checkGeoPackageIdentity(db) {
  // 1. Application ID confirms this is a GeoPackage, not a plain SQLite file
  let appId
  try {
    appId = db.pragma('application_id', { simple: true })
  } catch {
    /* v8 ignore next 2 */
    return [INVALID_FILE_ERROR]
  }
  if (!GPKG_APPLICATION_IDS.has(appId)) {
    return [
      makeError(
        ERROR_CODES.GPKG_NOT_A_GEOPACKAGE,
        `File is not a GeoPackage (application_id 0x${appId.toString(16).toUpperCase()} is not a recognised GeoPackage identifier)`,
        { applicationId: appId }
      )
    ]
  }

  // 2. Required system tables
  const errors = []
  checkSystemTables(db, errors)
  return errors
}

/**
 * Open a candidate GeoPackage that is already on disk and hand the open
 * database to `withDb`. Nothing is copied into memory and nothing is staged:
 * better-sqlite3 reads the file where it lies, so the downloaded file is the
 * only copy of the upload in play. The database is closed before returning;
 * removing the file stays the caller's job.
 *
 * @param {string} filePath
 * @param {(db: import('better-sqlite3').Database) => T} withDb
 * @returns {T | { valid: false, errors: Array<{ code: string, message: string }> }}
 * @template T
 */
function withGpkgFileDatabase(filePath, withDb) {
  let db
  try {
    db = openGpkgFile(filePath)
  } catch (err) {
    logger.info(
      `withGpkgFileDatabase: failed to open downloaded file as a GeoPackage: ${err.message}`
    )
    return invalidFileResult()
  }
  return useAndClose(db, withDb)
}

/**
 * Finds a schema object that would run code from the file when its rows are
 * read: a view, or a table column SQLite keeps hidden (a generated column, or
 * a hidden column of a virtual table). `PRAGMA table_info` does not list hidden
 * columns, so the template checks would not see one, but `SELECT *` still
 * computes it. No BNG Service template file has either.
 */
const SCHEMA_CODE_SQL = `
  SELECT name FROM sqlite_schema WHERE type = 'view'
  UNION ALL
  SELECT m.name FROM sqlite_schema AS m, pragma_table_xinfo(m.name) AS x
   WHERE m.type = 'table' AND x.hidden <> 0
  LIMIT 1`

/**
 * Open an uploaded GeoPackage read-only, with schema code turned off, and
 * refuse it if it holds a view or a hidden column. Throws if the file cannot
 * be opened or is refused; the database is closed first.
 *
 * @param {string} filePath
 * @returns {import('better-sqlite3').Database}
 */
function openGpkgFile(filePath) {
  const db = new Database(filePath, { readonly: true, fileMustExist: true })
  try {
    db.pragma('trusted_schema = OFF')
    if (db.prepare(SCHEMA_CODE_SQL).get()) {
      throw new Error('file contains a view or a hidden column')
    }
    return db
  } catch (err) {
    db.close()
    throw err
  }
}

function invalidFileResult() {
  return { valid: false, errors: [INVALID_FILE_ERROR] }
}

function useAndClose(db, withDb) {
  try {
    return withDb(db)
  } finally {
    db.close()
  }
}

/**
 * Checks that all required GeoPackage system tables are present.
 * Pushes an error for each missing table.
 * @param {import('better-sqlite3').Database} db
 * @param {string[]} errors
 */
function checkSystemTables(db, errors) {
  const existingTables = getTableNames(db)
  for (const table of REQUIRED_SYSTEM_TABLES) {
    if (!existingTables.has(table)) {
      errors.push(
        makeError(
          ERROR_CODES.GPKG_MISSING_SYSTEM_TABLE,
          `Missing required GeoPackage system table: ${table}`,
          { table }
        )
      )
    }
  }
}

/**
 * Returns lower-cased names of all feature layers registered in gpkg_contents.
 * @param {import('better-sqlite3').Database} db
 * @returns {Set<string>}
 */
function getFeatureLayerNames(db) {
  return new Set(
    db
      .prepare(
        'SELECT lower(table_name) AS table_name FROM gpkg_contents WHERE lower(CAST(data_type AS TEXT)) = ?'
      )
      .all(GPKG_CONTENTS_FEATURES_DATA_TYPE)
      .map((row) => row.table_name)
  )
}

/**
 * Checks that every layer the template schema marks required is present.
 * Matched against the `table_name` column in gpkg_contents (case-insensitive).
 * @param {{ layers: Array<{ tableName: string, required?: boolean }> }} schema
 * @param {Set<string>} contentTables - Lower-cased layer names from gpkg_contents
 * @param {string[]} errors
 */
function checkRequiredLayersFromSchema(schema, contentTables, errors) {
  for (const layerDef of schema.layers) {
    if (!layerDef.required) {
      continue
    }
    if (!contentTables.has(layerDef.tableName.toLowerCase())) {
      errors.push(
        makeError(
          ERROR_CODES.GPKG_MISSING_LAYER,
          `Missing required feature layer in GeoPackage: ${layerDef.tableName}`,
          { layer: layerDef.tableName }
        )
      )
    }
  }
}

/**
 * Returns a Set of lower-cased table names present in the database.
 * @param {import('better-sqlite3').Database} db
 * @returns {Set<string>}
 */
function getTableNames(db) {
  return new Set(
    db
      .prepare(
        "SELECT lower(name) AS name FROM sqlite_master WHERE type = 'table'"
      )
      .all()
      .map((row) => row.name)
  )
}

/**
 * Open a BNG Service template GeoPackage that has passed the format gate and
 * return the layers of one stage as GeoJSON Features carrying their native
 * geometry and SRID.
 *
 * @param {string} filePath
 * @param {string} mode one of FEATURE_READ_MODE (read-feature-tables.js): `full` is what the
 *   GEOS worker needs; callers that only read attributes should ask for
 *   `properties` and skip the decode
 * @param {import('./service-template/template-tables.js').TemplateReadSource} source
 *   the template version and stage to read, from the format gate
 * @returns {ReturnType<typeof toLayers>}
 */
export function readGeoPackage(filePath, mode, source) {
  const db = openGpkgFile(filePath)
  try {
    const featureTables = readFeatureTables(db, { mode, source })
    logger.info(
      `readGeoPackage - file: ${filePath}, feature tables: ${JSON.stringify(featureTables.tableNames)}`
    )
    return toLayers(featureTables)
  } finally {
    db.close()
  }
}

// For the BNG Service template's gate (service-template/), which opens and
// identifies a file before checking it against its template.
export {
  checkGeoPackageIdentity,
  checkRequiredLayersFromSchema,
  getFeatureLayerNames,
  withGpkgFileDatabase
}
