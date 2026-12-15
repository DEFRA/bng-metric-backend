import { ERROR_CODES } from './errors.js'
import { collated, describeOffender, hasInvalidUtf8Text } from './offenders.js'
import { PROP_KEYS, pickProp } from './properties.js'
import { LONG_TEXT_LIMIT } from './text-limits.js'

/**
 * Comment rules shared with the feature edit route (BMD-1112), which takes a
 * comment typed into the baseline habitat details page. Length is counted in
 * Unicode code points (`commentLength`), not UTF-16 code units: Joi's
 * `.max()` would count an emoji as two and refuse a comment the upload path
 * accepts.
 *
 * The longest comment the service accepts, in characters, once leading and
 * trailing whitespace has been removed: the limit an upload's text-value
 * check gives a comment (text-limits.js, BMD-1175).
 */
export const MAX_COMMENT_LENGTH = LONG_TEXT_LIMIT

const INVALID_CHARACTERS_HEADING =
  'One or more comments contain characters that are not valid UTF-8'

/** Layers that carry a Comment column. */
const COMMENT_LAYERS = Object.freeze([
  'areas',
  'verticalHabitats',
  'hedgerows',
  'watercourses',
  'trees'
])

// A CR, or a CRLF pair. A browser newline-normalises a textarea's value to
// CRLF when it submits the form, so the feature edit route would otherwise
// store a line break as two characters where an upload stores it as one.
const CARRIAGE_RETURN = /\r\n?/g

/**
 * A comment as the service stores it: line breaks as LF, leading and trailing
 * whitespace removed, and a blank one stored as null. Characters within the
 * text are kept, including spaces. A value that is not text is null. An
 * over-long comment never reaches here: the upload is refused before anything
 * is read, and an edit by its route.
 *
 * @param {unknown} value
 * @returns {string | null}
 */
export function cleanComment(value) {
  const text = commentText(value)
  if (text == null) {
    return null
  }
  const trimmed = text.replaceAll(CARRIAGE_RETURN, '\n').trim()
  return trimmed === '' ? null : trimmed
}

/**
 * The comment saved on a habitat: the Comment column of the row's own table,
 * cleaned (cleanComment). Each stage of the template has its own, so a
 * Retained post-intervention habitat keeps the comment on its row, and the
 * baseline habitat it was copied from keeps its own.
 *
 * Editing a baseline habitat's comment writes to the baseline feature alone:
 * a Retained row's stored copy is deliberately left as imported rather than
 * overwritten by an edit the user made elsewhere. The details page resolves
 * the two: GET post-intervention/features/{featureId} returns a Retained
 * row's `baselineComment`, read from the baseline feature it is linked to
 * (utilities/features/retained-baseline-comment.js). The PDF report prints
 * each side's own recorded comment by design (`services/report/site-data.js`
 * `recorded()`).
 *
 * @param {object} props
 * @returns {string | null}
 */
export function importedComment(props) {
  return cleanComment(commentOf(props))
}

/**
 * Refuse a file whose comments are not valid UTF-8: one error for every
 * habitat it applies to. A null, empty or whitespace-only comment is allowed.
 * A comment's length is checked earlier, with every other text value, by
 * text-values-gate.js.
 *
 * @param {object} layers Output of readGeoPackage
 * @returns {Array<{ code: string, message: string, details: object }>}
 */
export function checkHabitatComments(layers) {
  const invalid = []
  const tables = layers?.layerTables
  for (const layer of COMMENT_LAYERS) {
    collectCommentOffenders(layers?.[layer], layer, tables?.[layer], invalid)
  }
  return [
    collated(
      ERROR_CODES.COMMENT_INVALID_CHARACTERS,
      INVALID_CHARACTERS_HEADING,
      invalid
    )
  ].filter(Boolean)
}

/**
 * @param {object[] | undefined} features
 * @param {string} layer
 * @param {string | undefined} table
 * @param {object[]} invalid
 */
function collectCommentOffenders(features, layer, table, invalid) {
  ;(features ?? []).forEach((feature, idx) => {
    recordComment(
      feature,
      describeOffender(layer, feature, idx, table),
      invalid
    )
  })
}

/**
 * @param {object} feature
 * @param {object} offender
 * @param {object[]} invalid
 */
function recordComment(feature, offender, invalid) {
  const raw = commentOf(feature?.properties)
  if (isBlankComment(raw)) {
    return
  }
  const text = commentText(raw)
  if (text == null || hasInvalidUtf8Text(text)) {
    invalid.push(offender)
  }
}

/**
 * @param {object | undefined} props
 * @returns {unknown}
 */
function commentOf(props) {
  return pickProp(props ?? {}, PROP_KEYS.comment)
}

/**
 * @param {unknown} value
 * @returns {boolean}
 */
function isBlankComment(value) {
  return value == null || (typeof value === 'string' && value.trim() === '')
}

/**
 * Text a comment can be measured and stored as. A number is its digits. Bytes
 * SQLite returned as a BLOB are not text.
 *
 * @param {unknown} value
 * @returns {string | null}
 */
function commentText(value) {
  if (typeof value === 'string') {
    return value
  }
  if (typeof value === 'number') {
    return String(value)
  }
  return null
}

/**
 * Characters after line breaks are put back to LF and leading and trailing
 * whitespace is removed — the text as {@link cleanComment} would store it, so
 * a comment the length check passes is a comment that fits. Shared with the
 * feature edit route, which must not use Joi's UTF-16 `.max()`.
 *
 * @param {string} text
 * @returns {number}
 */
export function commentLength(text) {
  return Array.from(text.replaceAll(CARRIAGE_RETURN, '\n').trim()).length
}
