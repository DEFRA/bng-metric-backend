// Shared aggregation for post-intervention trading-rules enrichers.
//
// The three modules sum already-computed units by the habitat type a feature
// delivers into, then hand the totals to a bng-library calculator. A type the
// reference data does not know is warned and left out, and an Incomplete
// feature counts where it has a habitat type (BMD-1263), so the modules cannot
// drift on what such a feature does to a total.

import {
  RETENTION_RETAINED,
  resolveRetentionCategory
} from './retention-category.js'
import { HABITAT_STATUS } from '../../../services/upload/habitat-status.js'
import { shownValue } from '../../../validation/geopackage/text-limits.js'
import { isPresentEngineString } from '../shared/is-present-engine-string.js'

const NO_UNITS = 0

/**
 * The side of a post-intervention feature whose habitat its units are
 * attributed to. Enhancement and creation deliver into the proposed habitat; a
 * retained feature keeps its baseline habitat (its proposed columns may be an
 * "N/A" placeholder, so the baseline type is authoritative).
 *
 * @param {object} feature
 * @returns {object}
 */
export function deliveredSideOf(feature) {
  if (resolveRetentionCategory(feature) === RETENTION_RETAINED) {
    return feature?.baseline ?? {}
  }
  return feature?.proposed ?? {}
}

/**
 * The habitat type as it can safely appear in a log line.
 *
 * The value is whatever the GeoPackage carried, so it is not necessarily a
 * string. Every branch returns one, and `String()` is only ever handed a
 * primitive, so nothing can reach the log as "[object Object]" — which would
 * name nothing an operator could act on. Nothing here throws either: a log
 * line must never be the thing that fails an upload.
 *
 * @param {unknown} rawType
 * @returns {string}
 */
function describeType(rawType) {
  if (typeof rawType === 'string') {
    return shownValue(rawType)
  }
  if (rawType == null) {
    return ''
  }
  if (
    typeof rawType === 'number' ||
    typeof rawType === 'boolean' ||
    typeof rawType === 'bigint'
  ) {
    return String(rawType)
  }
  try {
    return JSON.stringify(rawType) ?? ''
  } catch {
    return ''
  }
}

/**
 * No type, by the status rules' own test: null, blank or "N/A", which they
 * read as not answered. A value that is not a string is a type that was
 * given, and is not in the reference data.
 *
 * @param {unknown} rawType
 * @returns {boolean} whether the feature has no habitat type selected
 */
function hasNoTypeSelected(rawType) {
  return (
    rawType == null ||
    (typeof rawType === 'string' && !isPresentEngineString(rawType))
  )
}

/**
 * The units a feature adds to its type's total, or null when it adds none.
 *
 * An Incomplete feature counts with the units saved against it, and with 0
 * when none were saved (BMD-1263): its habitat type is still listed, so the
 * trading summary shows its distinctiveness group. Until BMD-1263 an
 * Incomplete feature was left out. A Complete feature whose units are not a
 * finite number has nothing to add.
 *
 * @param {object} feature
 * @returns {number | null}
 */
function unitsToAdd(feature) {
  const units = feature?.units
  if (typeof units === 'number' && Number.isFinite(units)) {
    return units
  }
  return feature?.status === HABITAT_STATUS.INCOMPLETE ? NO_UNITS : null
}

/**
 * Add a feature's units to the running total for its type. Complete and
 * Incomplete features both count, as `unitsToAdd` describes.
 *
 * A feature with no habitat type selected is skipped with no warning: it
 * cannot be put in a distinctiveness group, so the trading summary ignores it
 * (BMD-1263 AC4). A type the reference data rejects is warned and skipped, so
 * an unrecognised row never enters the totals.
 *
 * @param {Record<string, number>} unitsByType mutated
 * @param {object} feature
 * @param {{ type?: string | null, raw?: unknown }} resolved
 * @param {(type: string | null | undefined) => boolean} isKnownType
 * @param {{ warn: (msg: string) => void }} logger
 * @param {string} logPrefix
 */
function addFeatureUnits(
  unitsByType,
  feature,
  resolved,
  isKnownType,
  logger,
  logPrefix
) {
  const units = unitsToAdd(feature)
  if (units === null) {
    return
  }
  const type = resolved?.type
  if (!isKnownType(type)) {
    if (
      feature?.status === HABITAT_STATUS.INCOMPLETE &&
      hasNoTypeSelected(resolved?.raw)
    ) {
      return
    }
    const featureId = feature?.featureId ?? 'unknown'
    const described = describeType(resolved?.raw)
    logger.warn(
      `${logPrefix}featureId ${featureId}: habitat type '${described}' is not in the reference data, excluded from trading rules`
    )
    return
  }
  unitsByType[type] = (unitsByType[type] ?? 0) + units
}

/**
 * Sum finite units by the type `typeOf` resolves. `typeOf` returns the
 * aggregation key and the raw value to name in a warning. `isKnownType`
 * rejects keys the reference data does not hold.
 *
 * @param {Array<object[] | undefined>} collections
 * @param {(feature: object) => { type?: string | null, raw?: unknown }} typeOf
 * @param {(type: string | null | undefined) => boolean} isKnownType
 * @param {{ warn: (msg: string) => void }} logger
 * @param {string} [logPrefix]
 * @returns {Record<string, number>}
 */
export function sumUnitsByType(
  collections,
  typeOf,
  isKnownType,
  logger,
  logPrefix = ''
) {
  const unitsByType = {}
  for (const collection of collections) {
    if (!Array.isArray(collection)) {
      continue
    }
    for (const feature of collection) {
      addFeatureUnits(
        unitsByType,
        feature,
        typeOf(feature),
        isKnownType,
        logger,
        logPrefix
      )
    }
  }
  return unitsByType
}
