// Which post-intervention rows describe a baseline habitat.
//
// A Created row has no baseline habitat: its Baseline* columns hold a
// placeholder ("To be created", "N/A", ...) or nothing.

import { PROP_KEYS, pickProp } from '../../validation/geopackage/properties.js'
import {
  RETENTION_CREATED,
  normaliseRetentionCategory
} from '../../utilities/enrichment/post-intervention/retention-category.js'

/** Baseline type values that mean "no baseline habitat", compared lower-cased. */
const BASELINE_TYPE_PLACEHOLDERS = new Set([
  'null',
  'n/a',
  '(no selection)',
  'to be created'
])

function isBlank(value) {
  return value == null || (typeof value === 'string' && value.trim() === '')
}

function isPlaceholder(value) {
  return (
    typeof value === 'string' &&
    BASELINE_TYPE_PLACEHOLDERS.has(value.trim().toLowerCase())
  )
}

function retentionOf(feature) {
  return normaliseRetentionCategory(
    pickProp(feature?.properties ?? {}, PROP_KEYS.retentionCategory)
  )
}

/**
 * Whether a type column holds no type: blank, or one of the placeholders
 * written where nothing was chosen. The one definition of "no
 * type", shared with the watercourse red line check (BMD-1109).
 *
 * @param {unknown} value
 * @returns {boolean}
 */
export function hasNoBaselineType(value) {
  return isBlank(value) || isPlaceholder(value)
}

/**
 * Whether a post-intervention row has a baseline habitat: it is not Created.
 *
 * @param {object} feature
 * @returns {boolean}
 */
export function isBaselineRow(feature) {
  return retentionOf(feature) !== RETENTION_CREATED
}
