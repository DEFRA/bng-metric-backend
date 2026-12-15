// Normalisation and assignment of post-intervention retention categories from the
// GeoPackage Retention Category column.

import {
  PROP_KEYS,
  pickProp
} from '../../../validation/geopackage/properties.js'

import {
  GPKG_RETENTION_LOST,
  RETENTION_CATEGORY_VALUES,
  RETENTION_CREATED,
  RETENTION_ENHANCED,
  RETENTION_RETAINED,
  normaliseRetentionCategory
} from '../shared/retention-labels.js'

export {
  GPKG_RETENTION_LOST,
  RETENTION_CATEGORY_VALUES,
  RETENTION_CREATED,
  RETENTION_ENHANCED,
  RETENTION_RETAINED,
  normaliseRetentionCategory
} from '../shared/retention-labels.js'

/**
 * Map a raw GeoPackage Retention Category to one of the three persisted
 * retention categories. Area habitats with GPKG Lost are treated as Created
 * (replacement habitat). Hedgerows, watercourses, and trees with Lost are
 * excluded at extract time and never reach this mapping.
 *
 * @param {unknown} rawRetentionCategory
 * @returns {'Retained' | 'Created' | 'Enhanced' | null}
 */
export function deriveRetentionCategory(rawRetentionCategory) {
  const normalised = normaliseRetentionCategory(rawRetentionCategory)
  if (!normalised) {
    return null
  }
  if (normalised === RETENTION_RETAINED) {
    return RETENTION_RETAINED
  }
  if (normalised === RETENTION_CREATED) {
    return RETENTION_CREATED
  }
  if (normalised === RETENTION_ENHANCED) {
    return RETENTION_ENHANCED
  }
  if (normalised === GPKG_RETENTION_LOST) {
    return RETENTION_CREATED
  }
  return null
}

/**
 * True when the raw GPKG Retention Category is Lost (including "N. Lost").
 * Used to exclude hedgerows, watercourses, and trees at extract/sizing time.
 *
 * @param {unknown} rawRetentionCategory
 * @returns {boolean}
 */
export function isLostRetentionCategory(rawRetentionCategory) {
  return (
    normaliseRetentionCategory(rawRetentionCategory) === GPKG_RETENTION_LOST
  )
}

/**
 * The retention category a post-intervention feature is enriched by: its
 * top-level `retentionCategory`, which every upload stores, or null when it
 * holds none of the three.
 *
 * @param {{ retentionCategory?: string } | null | undefined} feature
 * @returns {'Retained' | 'Created' | 'Enhanced' | null}
 */
export function resolveRetentionCategory(feature) {
  return typeof feature?.retentionCategory === 'string' &&
    RETENTION_CATEGORY_VALUES.includes(feature.retentionCategory)
    ? feature.retentionCategory
    : null
}

/** The original import category, before an area Lost row becomes Created. */
export function importedRetentionCategory(feature) {
  return (
    normaliseRetentionCategory(
      pickProp(feature?.properties ?? {}, PROP_KEYS.retentionCategory)
    ) ?? normaliseRetentionCategory(feature?.retentionCategory)
  )
}
