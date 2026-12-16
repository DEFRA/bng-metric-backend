// Normalisation and assignment of post-intervention retention categories from the
// GeoPackage Retention Category column.

import {
  RETENTION_CATEGORY_VALUES,
  normaliseRetentionCategory
} from '../shared/retention-labels.js'

export {
  RETENTION_CATEGORY_VALUES,
  RETENTION_CREATED,
  RETENTION_ENHANCED,
  RETENTION_RETAINED,
  normaliseRetentionCategory
} from '../shared/retention-labels.js'

/**
 * Map a raw GeoPackage Retention Category to one of the three the BNG Service
 * template lists, or null for any other value, "Lost" included: the template
 * has no Lost category, and the import refuses a row whose category this
 * returns null for (refuse-invalid-interventions.js).
 *
 * @param {unknown} rawRetentionCategory
 * @returns {'Retained' | 'Created' | 'Enhanced' | null}
 */
export function deriveRetentionCategory(rawRetentionCategory) {
  const normalised = normaliseRetentionCategory(rawRetentionCategory)
  return RETENTION_CATEGORY_VALUES.includes(normalised) ? normalised : null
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
