import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  ERROR_CODES,
  makeError
} from '../../src/validation/geopackage/errors.js'

export const LAYER_RLB = 'Red Line Boundary'
export const LAYER_HABITATS = 'Habitats'
export const ALL_LAYERS = [LAYER_RLB, LAYER_HABITATS]

/** Optional layers used to exercise readGeoPackage resolution */
export const FULL_READ_LAYERS = [
  LAYER_RLB,
  LAYER_HABITATS,
  'Hedgerows',
  'Rivers',
  'Urban Trees'
]

export const TEST_SW_EASTING = 400000
export const TEST_SW_NORTHING = 100000
export const TEST_NE_EASTING = 400100
export const TEST_NE_NORTHING = 100100
export const TEST_MID_EASTING = 400050
export const TEST_MID_NORTHING = 100050
export const TEST_QUARTER_EASTING = 400025
export const TEST_QUARTER_NORTHING = 100025

// The legacy Natural England template, which the service refuses. Tests build
// files in it to check the refusal, and use it as a plain GeoPackage schema
// for the structural comparison the format gate shares.
export const baselineSchema = JSON.parse(
  readFileSync(
    join(
      dirname(fileURLToPath(import.meta.url)),
      '..',
      'fixtures',
      'legacy-template.schema.json'
    ),
    'utf8'
  )
)

// The legacy template's Habitats layer, lower-cased as gpkg_contents is read.
export const HABITATS_LYR = 'habitats'

export const missingLayerError = (name) =>
  makeError(
    ERROR_CODES.GPKG_MISSING_LAYER,
    `Missing required feature layer in GeoPackage: ${name}`,
    { layer: name }
  )
