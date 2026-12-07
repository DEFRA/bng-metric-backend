// Normalisation and assignment of post-intervention retention categories from the
// GeoPackage Retention Category column.

import {
  PROP_KEYS,
  pickProp
} from '../../../validation/geopackage/properties.js'

export const RETENTION_RETAINED = 'Retained'
export const RETENTION_CREATED = 'Created'
export const RETENTION_ENHANCED = 'Enhanced'

export const RETENTION_CATEGORY_VALUES = Object.freeze([
  RETENTION_RETAINED,
  RETENTION_CREATED,
  RETENTION_ENHANCED
])

/** Raw GPKG value before mapping area-habitat Lost to Created. */
export const GPKG_RETENTION_LOST = 'Lost'

/**
 * @param {string} char
 * @returns {boolean}
 */
function isAsciiDigit(char) {
  return char >= '0' && char <= '9'
}

/**
 * @param {string} char
 * @returns {boolean}
 */
function isHorizontalWhitespace(char) {
  return char === ' ' || char === '\t'
}

/**
 * @param {string} text
 * @returns {number}
 */
function indexAfterLeadingDigits(text) {
  let index = 0
  while (index < text.length && isAsciiDigit(text[index])) {
    index += 1
  }
  return index
}

/**
 * @param {string} text
 * @param {number} startIndex
 * @returns {number}
 */
function indexAfterLeadingWhitespace(text, startIndex) {
  let index = startIndex
  while (index < text.length && isHorizontalWhitespace(text[index])) {
    index += 1
  }
  return index
}

/**
 * @param {string} text
 * @param {number} digitEnd
 * @returns {boolean}
 */
function hasNumericListPrefix(text, digitEnd) {
  if (digitEnd === 0) {
    return false
  }
  if (digitEnd >= text.length) {
    return false
  }
  return text[digitEnd] === '.'
}

/** Each Retention Category the template lists, by its lower-case form. */
const CANONICAL_LABELS = new Map(
  [...RETENTION_CATEGORY_VALUES, GPKG_RETENTION_LOST].map((label) => [
    label.toLowerCase(),
    label
  ])
)

/**
 * @param {string} text
 * @returns {string}
 */
function withoutListPrefix(text) {
  const digitEnd = indexAfterLeadingDigits(text)
  if (hasNumericListPrefix(text, digitEnd)) {
    return text.slice(indexAfterLeadingWhitespace(text, digitEnd + 1))
  }
  return text
}

/**
 * A retention category string without a leading "N. " numeric list prefix,
 * and in the template's own case when it is one of its labels (e.g.
 * "1. Created" and "created" → "Created"). The text values gate accepts a
 * list value in any case, so every reader of the column does too. Any other
 * text is returned trimmed, as it was. Uses linear string parsing to avoid
 * ReDoS.
 *
 * @param {unknown} value
 * @returns {string | null}
 */
export function normaliseRetentionCategory(value) {
  if (typeof value !== 'string') {
    return null
  }
  const label = withoutListPrefix(value.trim())
  return CANONICAL_LABELS.get(label.toLowerCase()) ?? label
}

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
 * Resolve the retention category for enrichment. Prefer the top-level
 * `retentionCategory`; fall back to legacy `baseline.retentionCategory`
 * for stored projects imported before the field moved to the feature root.
 *
 * @param {{ retentionCategory?: string, baseline?: { retentionCategory?: unknown } } | null | undefined} feature
 * @returns {'Retained' | 'Created' | 'Enhanced' | null}
 */
export function resolveRetentionCategory(feature) {
  if (
    typeof feature?.retentionCategory === 'string' &&
    RETENTION_CATEGORY_VALUES.includes(feature.retentionCategory)
  ) {
    return feature.retentionCategory
  }
  return deriveRetentionCategory(feature?.baseline?.retentionCategory)
}

/**
 * A stored feature whose retention category is only under `baseline` (a
 * project imported before the field moved to the feature root), with it moved
 * to the root, where the post-intervention schema requires it and refuses the
 * nested one. An edit writing such a feature back would otherwise fail that
 * check. Only a Retained, Created or Enhanced value moves: a legacy Lost row
 * keeps its nested value, which isLegacyLostLinear and
 * importedRetentionCategory read. Any other feature is returned as it is.
 *
 * @template {{ retentionCategory?: unknown, baseline?: { retentionCategory?: unknown } }} F
 * @param {F} feature
 * @returns {F}
 */
export function withRootRetentionCategory(feature) {
  if (
    feature?.retentionCategory != null ||
    !feature?.baseline ||
    !Object.hasOwn(feature.baseline, 'retentionCategory')
  ) {
    return feature
  }
  const nested = normaliseRetentionCategory(feature.baseline.retentionCategory)
  if (!RETENTION_CATEGORY_VALUES.includes(nested)) {
    return feature
  }
  const baseline = { ...feature.baseline }
  delete baseline.retentionCategory
  return { ...feature, retentionCategory: nested, baseline }
}

/**
 * Stored post-intervention linear features imported before Lost-linear
 * exclusion may still carry legacy `baseline.retentionCategory: Lost`.
 *
 * @param {{ retentionCategory?: string, baseline?: { retentionCategory?: unknown } } | null | undefined} feature
 * @returns {boolean}
 */
export function isLegacyLostLinear(feature) {
  if (feature?.retentionCategory) {
    return false
  }
  return isLostRetentionCategory(feature?.baseline?.retentionCategory)
}

/** The original import category, before an area Lost row becomes Created. */
export function importedRetentionCategory(feature) {
  return (
    normaliseRetentionCategory(
      pickProp(feature?.properties ?? {}, PROP_KEYS.retentionCategory)
    ) ??
    normaliseRetentionCategory(feature?.baseline?.retentionCategory) ??
    normaliseRetentionCategory(feature?.retentionCategory) ??
    resolveRetentionCategory(feature)
  )
}
