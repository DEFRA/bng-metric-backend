import {
  FORMAT_BNG_SERVICE,
  STAGE_BASELINE,
  STAGE_POST_INTERVENTION
} from 'bng-library/bng-service'

import {
  isBlankTiming,
  parseProposedAdvanceDelayYears
} from '../post-intervention/extract-post-intervention-sub-objects.js'
import { templateForVersion } from './supported-versions.js'
import { PRIMARY_KEY as FID } from './template-mapping.js'

/**
 * Where a read finds the BNG Service template's layers.
 *
 * The format gate has already identified the file and checked it against its
 * version, so the tables are named, not searched for: each logical layer the
 * version's mapping reads comes from that layer's table at the requested stage.
 */

// The template's years created in advance and years of delay, which trees
// name differently. Its form greys out one while the other is above 0, so a
// surveyor cannot fill it in: it is left blank, and means 0 years.
const TIMING_COLUMNS = [
  [
    'Habitat created in advance/years',
    'Delay in starting habitat creation/years'
  ],
  [
    'Habitat Created/Enhanced in advance/years',
    'Delay in starting habitat creation/enhancement in years'
  ]
]
const NO_YEARS = '0'

/** Each timing column, with the one whose years grey it out. */
const GREYED_OUT_BY = TIMING_COLUMNS.flatMap(([advance, delay]) => [
  [advance, delay],
  [delay, advance]
])

// Years as the calculation reads them, so only real years grey the other
// column out: not N/A, 0, 0.0 or a negative number.
const aboveZero = (value) => (parseProposedAdvanceDelayYears(value) ?? 0) > 0

/**
 * Record the timing column the template greys out as 0 years in the row's
 * `properties`, the record of what was imported, for a row with years in
 * advance and no delay (or a delay and no years in advance). The proposed
 * advance and delay do not depend on this: buildAdvanceDelayFields reads any
 * blank on a Created or Enhanced habitat as 0 (BMD-1207).
 */
function withGreyedOutTimingAsZero(properties) {
  for (const [column, other] of GREYED_OUT_BY) {
    if (
      column in properties &&
      isBlankTiming(properties[column]) &&
      aboveZero(properties[other])
    ) {
      properties[column] = NO_YEARS
    }
  }
  return properties
}

/**
 * @typedef {object} TemplateReadSource
 * @property {string} format always bng-library's FORMAT_BNG_SERVICE
 * @property {string} version a template version the service reads
 * @property {string} stage bng-library's STAGE_BASELINE or STAGE_POST_INTERVENTION
 *
 * A plain object, so it can be posted to a GEOS worker as it is.
 */

/**
 * @param {string} version
 * @param {string} stage
 * @returns {TemplateReadSource}
 */
export function templateReadSource(version, stage) {
  return { format: FORMAT_BNG_SERVICE, version, stage }
}

/**
 * The logical layers a template read fills, the table each comes from, and
 * how each table's columns are carried.
 *
 * @param {string[]} tableNames the file's feature tables
 * @param {TemplateReadSource} source
 * @returns {{
 *   logicalTables: Map<string, string>,
 *   missingLayers: string[],
 *   columnMaps: Map<string, Map<string, string | null>>,
 *   parentTables: Map<string, string>
 * }} `columnMaps` and `parentTables` are keyed by lower-cased table name.
 *   `parentTables` names, for each post-intervention table whose rows take
 *   their baseline values from their parents (version 1.1 on), the file's
 *   baseline table of the same layer
 */
export function resolveTemplateTables(tableNames, source) {
  const template = templateForVersion(source.version)
  if (source.format !== FORMAT_BNG_SERVICE || !template) {
    throw new Error(
      `Cannot read a ${source.format} file in template version ${source.version}`
    )
  }

  const byLowerName = new Map(tableNames.map((t) => [t.toLowerCase(), t]))
  const logicalTables = new Map()
  const missingLayers = []
  const columnMaps = new Map()
  const parentTables = new Map()
  const fillsFromParent =
    template.baselineFromParent && source.stage === STAGE_POST_INTERVENTION

  for (const [logical, layer] of Object.entries(template.mapping)) {
    const tableName = byLowerName.get(layer.table(source.stage).toLowerCase())
    if (tableName) {
      logicalTables.set(logical, tableName)
      columnMaps.set(tableName.toLowerCase(), layer.columns)
      const parentTable = fillsFromParent
        ? byLowerName.get(layer.table(STAGE_BASELINE).toLowerCase())
        : undefined
      if (parentTable && parentTable !== tableName) {
        parentTables.set(tableName.toLowerCase(), parentTable)
      }
    } else {
      missingLayers.push(logical)
    }
  }

  return { logicalTables, missingLayers, columnMaps, parentTables }
}

/**
 * A template row's attributes under the names the pipeline reads them by.
 * Columns the mapping does not read are left out; the primary key is kept.
 * The timing column the template greys out is read as 0 years.
 *
 * @param {object} row
 * @param {string} geometryColumn
 * @param {Map<string, string | null>} columns
 * @returns {object}
 */
export function templateFeatureProperties(row, geometryColumn, columns) {
  const properties = {}
  for (const [column, value] of Object.entries(row)) {
    if (column === FID) {
      properties[FID] = value
      continue
    }
    const name = column === geometryColumn ? null : columns.get(column)
    if (name) {
      properties[name] = value
    }
  }
  return withGreyedOutTimingAsZero(properties)
}
