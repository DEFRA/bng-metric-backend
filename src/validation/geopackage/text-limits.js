import { TEMPLATE_ALLOWED_VALUES } from 'bng-library/bng-service'

/**
 * The longest text each column of an uploaded GeoPackage may hold, in
 * characters (Unicode code points, not bytes), once leading and trailing
 * whitespace is removed (BMD-1175). SQLite does not enforce a declared width
 * such as TEXT(99), so the service is the real check, for every upload.
 */
export const SHORT_TEXT_LIMIT = 99
export const LONG_TEXT_LIMIT = 999

/**
 * Spatial risk category is the one drop-down wider than 99 characters: two
 * intertidal values in the Metric's list are 101 and 115 characters long.
 */
export const SPATIAL_RISK_LIMIT = 255
const SPATIAL_RISK = 'Spatial risk category'

/** The column that names a feature. */
export const REF_COLUMNS = Object.freeze(['Habitat Ref'])
const PARENT_REF = 'Parent Ref'

/** Free-text columns limited to 999 characters. */
const LONG_TEXT_COLUMNS = Object.freeze([
  'Comment',
  'Site Name',
  'Survey Details',
  'Mapped by',
  'Company',
  'Base Map'
])

/** Free-text columns limited to 99 characters, besides the drop-downs. */
const SHORT_TEXT_COLUMNS = Object.freeze([
  ...REF_COLUMNS,
  PARENT_REF,
  'Location'
])

/**
 * A column name as the checks compare it. The template has a column whose
 * name ends in a space, and a file written by another tool can differ in
 * case.
 *
 * @param {string} column
 * @returns {string}
 */
export function columnKey(column) {
  return String(column).trim().toLowerCase()
}

// A list number, as in "4. Fairly Poor": digits and a full stop not
// followed by another digit, so a decimal such as "5.0" keeps its digits.
const LIST_NUMBER = /^\d+\.(?!\d)\s*/

/**
 * A list value without its list number, as in "Fairly Poor" for
 * "4. Fairly Poor". A decimal such as "5.0" keeps its digits. The one place
 * the list number is recognised: the data dictionary's words and the
 * comparison (normaliseListValue) both use it.
 *
 * @param {string} value
 * @returns {string}
 */
export function withoutListNumber(value) {
  return value.replace(LIST_NUMBER, '')
}
// A whole number of years written as a decimal, as in "5.0".
const WHOLE_DECIMAL = /^(\d+)\.0+$/
const WHITESPACE_RUN = /\s+/g
// Riparian encroachment pairs are spelt "Minor/ Minor" and "Minor/Minor".
const SLASH = '/'

/**
 * Every drop-down and filled-in column in the template, with the values any
 * of its lists offers (see allowedValuesOf).
 */
const ALLOWED_VALUES = new Map()
// Two names can be one column once compared: the template spells one timing
// column with a trailing space. Their lists are joined, not replaced.
for (const [column, values] of Object.entries(TEMPLATE_ALLOWED_VALUES)) {
  const key = columnKey(column)
  const allowed = ALLOWED_VALUES.get(key) ?? new Set()
  for (const value of values) {
    allowed.add(normaliseListValue(value))
  }
  ALLOWED_VALUES.set(key, allowed)
}

const TEXT_LIMITS = new Map([
  ...[...ALLOWED_VALUES.keys()].map((key) => [key, SHORT_TEXT_LIMIT]),
  ...SHORT_TEXT_COLUMNS.map((column) => [columnKey(column), SHORT_TEXT_LIMIT]),
  ...LONG_TEXT_COLUMNS.map((column) => [columnKey(column), LONG_TEXT_LIMIT]),
  [columnKey(SPATIAL_RISK), SPATIAL_RISK_LIMIT]
])

/**
 * The longest text a column may hold, or null for a column with no limit:
 * feature_uuid and parent_uuid, which are checked as UUIDs; parent_geom,
 * which is checked as WKT; and a column the template does not have.
 *
 * @param {string} column
 * @returns {number | null}
 */
export function textLimitOf(column) {
  return TEXT_LIMITS.get(columnKey(column)) ?? null
}

/**
 * A value as the allowed-value check compares it: without a list
 * number, with runs of whitespace as one space and none around a slash, in
 * lower case, and a whole number of years without its decimal places. A list's own values are
 * compared the same way, so "4. Fairly Poor", "Fairly Poor" and
 * "fairly poor" are all the same word.
 *
 * @param {string | number | null | undefined} value
 * @returns {string}
 */
export function normaliseListValue(value) {
  return withoutListNumber(String(value).trim())
    .replaceAll(WHITESPACE_RUN, ' ')
    .split(SLASH)
    .map((part) => part.trim())
    .join(SLASH)
    .replace(WHOLE_DECIMAL, '$1')
    .toLowerCase()
}

/**
 * Whether a value is the word GIS tools write for a missing value, which
 * the checks treat as blank, as the later checks already do.
 *
 * @param {string | number | null | undefined} value
 * @returns {boolean}
 */
export function isNullWord(value) {
  return String(value).trim().toLowerCase() === 'null'
}

/**
 * The values a drop-down or filled-in column allows, normalised as
 * normaliseListValue normalises them, or null for a free-text column. The
 * values are those of every list either template offers for the column: the
 * check is that a value is one of the template's words at all, not that it
 * fits the rest of its row, which the later checks decide as before.
 *
 * @param {string} column
 * @returns {Set<string> | null}
 */
export function allowedValuesOf(column) {
  return ALLOWED_VALUES.get(columnKey(column)) ?? null
}

/** The marker on a value cut short for a message or a log. */
export const TRUNCATION_MARKER = '… (truncated)'

/**
 * A value from a file, safe to put in a message or a log: cut to 99
 * characters and marked as truncated when it is longer, so that no value,
 * however long, reaches either whole (BMD-1175 AC7). Characters are counted
 * as code points, so a cut never splits one.
 *
 * @param {string | number | null | undefined} value
 * @returns {string}
 */
export function shownValue(value) {
  const characters = Array.from(String(value ?? ''))
  return characters.length <= SHORT_TEXT_LIMIT
    ? characters.join('')
    : `${characters.slice(0, SHORT_TEXT_LIMIT).join('')}${TRUNCATION_MARKER}`
}

/**
 * A text's length in characters (code points), once leading and trailing
 * whitespace is removed: the length a limit is compared with.
 *
 * @param {string} text
 * @returns {number}
 */
export function characterCount(text) {
  return Array.from(text.trim()).length
}
