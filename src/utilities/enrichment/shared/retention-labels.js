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

/** Each Retention Category the template lists, by its lower-case form. */
const CANONICAL_LABELS = new Map(
  RETENTION_CATEGORY_VALUES.map((label) => [label.toLowerCase(), label])
)

/**
 * A retention category string, trimmed, and in the template's own case when
 * it is one of its labels (e.g. "created" → "Created"). The text values gate
 * accepts a list value in any case, so every reader of the column does too.
 * Any other text is returned trimmed, as it was.
 *
 * @param {unknown} value
 * @returns {string | null}
 */
export function normaliseRetentionCategory(value) {
  if (typeof value !== 'string') {
    return null
  }
  const label = value.trim()
  return CANONICAL_LABELS.get(label.toLowerCase()) ?? label
}
