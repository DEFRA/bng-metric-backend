// The BNG Service template's condition lists carry no list number, so a
// condition is stored, compared and looked up in the engine as written,
// trimmed.

/**
 * A condition label with surrounding whitespace removed. Non-strings pass
 * through unchanged so absent conditions (null / undefined) remain absent.
 *
 * @param {unknown} condition
 * @returns {string | unknown}
 */
export function trimCondition(condition) {
  if (typeof condition !== 'string') {
    return condition
  }
  return condition.trim()
}
