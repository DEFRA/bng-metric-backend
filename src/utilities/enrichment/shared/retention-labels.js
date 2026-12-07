// The Retention Category labels, and the one way the service reads the column.
// Shared, so the validation root (comment-check.js) and the post-intervention
// enrichment read a value the same way.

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
