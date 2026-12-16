import { GPKG_CONTENTS_FEATURES_DATA_TYPE } from '../../src/validation/geopackage/geopackage-constants.js'

import { baselineSchema } from './gpkg-db-fixtures.js'
import { createLayerTableDDL, quoteIdent } from './gpkg-db-ddl.js'

export const GPKG_TEST_GEOMETRY_COLUMN_Z = 0
export const GPKG_TEST_GEOMETRY_COLUMN_M = 0

function registerOneFeatureLayer(db, layerKey, layerFeatures) {
  const layerDef = baselineSchema.layers.find(
    (l) => l.tableName.toLowerCase() === layerKey.toLowerCase()
  )
  if (!layerDef) {
    throw new Error(
      `Test layer "${layerKey}" must exist in legacy-template.schema.json`
    )
  }
  const geomColumnName = layerDef.geometryColumn.name

  db.exec(createLayerTableDDL(layerDef))

  db.prepare(
    `INSERT INTO gpkg_contents (table_name, data_type, identifier, srs_id)
       VALUES (?, ?, ?, ?)`
  ).run(
    layerDef.tableName,
    GPKG_CONTENTS_FEATURES_DATA_TYPE,
    layerDef.tableName,
    layerDef.srsId
  )

  db.prepare(
    `INSERT INTO gpkg_geometry_columns (table_name, column_name, geometry_type_name, srs_id, z, m)
       VALUES (?, ?, ?, ?, ?, ?)`
  ).run(
    layerDef.tableName,
    geomColumnName,
    layerDef.geometryColumn.geometryType,
    layerDef.srsId,
    GPKG_TEST_GEOMETRY_COLUMN_Z,
    GPKG_TEST_GEOMETRY_COLUMN_M
  )

  const insert = db.prepare(
    `INSERT INTO ${quoteIdent(layerDef.tableName)} (${quoteIdent(geomColumnName)}) VALUES (?)`
  )
  for (const geom of layerFeatures[layerKey] ?? []) {
    insert.run(geom)
  }
}

/**
 * Create and register the named legacy-template layers, inserting each
 * layer's geometries from `layerFeatures`.
 *
 * @param {import('better-sqlite3').Database} db
 * @param {string[]} featureLayers
 * @param {Record<string, Buffer[]>} layerFeatures
 */
export function insertFeatureLayers(db, featureLayers, layerFeatures) {
  for (const layerKey of featureLayers) {
    registerOneFeatureLayer(db, layerKey, layerFeatures)
  }
}
