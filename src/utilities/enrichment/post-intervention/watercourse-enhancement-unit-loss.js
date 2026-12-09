// The watercourse enhancement unit loss error: an Enhanced
// watercourse whose post-intervention units are less than the baseline units
// for the length it enhances. Unlike an orange flag it is an error, and unlike
// an unpriced habitat it leaves the habitat Complete, its units counted in the
// totals and the trading rules.

import { HABITAT_STATUS } from '../../../services/upload/habitat-status.js'
import { normaliseRef } from '../../../validation/geopackage/carry-forward-feature-ids.js'
import { pricedLengthKm } from '../shared/enrich-units-shared.js'
import { lookupBaselineLinearLength } from './linear-baseline-length-by-ref.js'
import {
  RETENTION_ENHANCED,
  resolveRetentionCategory
} from './retention-category.js'

// Units are worked out in floating point, and the pro-rated baseline units can
// differ from equal post-intervention units in the last bits. The comparison
// is strictly less than, so a difference no larger than this is equal.
const UNIT_COMPARISON_TOLERANCE = 1e-9

const hasPositiveSize = (feature) =>
  typeof feature?.sizeMetres === 'number' && feature.sizeMetres > 0

/**
 * The baseline watercourses an Enhanced watercourse can be linked to, looked
 * up the way buildBaselineLinearLengthByRef keys their lengths: by featureId
 * for a parent link, and by normalised ref for a legacy feature, the last of
 * several sharing a ref winning.
 *
 * @param {object[]} baselineWatercourses
 */
function indexBaselineWatercourses(baselineWatercourses) {
  const byFeatureId = new Map()
  const byRef = new Map()
  for (const feature of baselineWatercourses.filter(hasPositiveSize)) {
    const ref = normaliseRef(feature.ref)
    if (ref !== null) {
      byRef.set(ref, feature)
    }
    if (feature.featureId) {
      byFeatureId.set(feature.featureId, feature)
    }
  }
  return { byFeatureId, byRef }
}

/**
 * The baseline watercourse an Enhanced watercourse is priced against: its
 * parent when it names one, else the one with its ref. An explicit null parent
 * has none.
 */
function findBaselineWatercourse(feature, index) {
  if (feature.parentFeatureId !== undefined) {
    return feature.parentFeatureId
      ? index.byFeatureId.get(feature.parentFeatureId)
      : undefined
  }
  const ref = normaliseRef(feature.ref)
  return ref === null ? undefined : index.byRef.get(ref)
}

/**
 * The baseline units an Enhanced watercourse is compared with: its baseline
 * watercourse's units × (the shorter of the length being enhanced and the
 * drawn length ÷ baseline length). The length being enhanced is the share of
 * the baseline it was priced against. A watercourse drawn longer (re-meandered)
 * is capped at that share, so its extra length does not raise the figure; one
 * drawn shorter counts only what is drawn, the rest being lost.
 *
 * @returns {number | null} null when the baseline cannot be found or priced
 */
function baselineUnitsForLengthBeingEnhanced(feature, lengths, index) {
  const parent = findBaselineWatercourse(feature, index)
  if (!Number.isFinite(parent?.units) || !hasPositiveSize(feature)) {
    return null
  }
  let enhancedKm
  try {
    enhancedKm = lookupBaselineLinearLength(feature, lengths, 'watercourse')
  } catch {
    return null
  }
  const comparedKm = Math.min(enhancedKm, pricedLengthKm(feature.sizeMetres))
  return (parent.units * comparedKm) / pricedLengthKm(parent.sizeMetres)
}

/**
 * The baseline units an Enhanced watercourse's units are compared with, for
 * one watercourse: see baselineUnitsForLengthBeingEnhanced.
 *
 * @param {object} feature a post-intervention watercourse
 * @param {Map<string, number> | undefined} lengths the baseline lengths it was
 *   priced against, with the Enhanced shares (withEnhancedWatercourseShares)
 * @param {object[] | undefined} baselineWatercourses the stored baseline's
 * @returns {number | null} null when the baseline cannot be found or priced
 */
export function comparedBaselineUnits(feature, lengths, baselineWatercourses) {
  return baselineUnitsForLengthBeingEnhanced(
    feature,
    lengths,
    indexBaselineWatercourses(baselineWatercourses ?? [])
  )
}

/**
 * Only an Enhanced watercourse that passed the enhancement rules and was
 * priced is checked. One that broke a rule had its proposed attributes
 * nulled; one missing an attribute its units need has none.
 */
function isCheckable(feature) {
  return (
    resolveRetentionCategory(feature) === RETENTION_ENHANCED &&
    !feature.invalidEnhancement &&
    feature.status === HABITAT_STATUS.COMPLETE &&
    Number.isFinite(feature.units)
  )
}

/**
 * @param {object} feature a post-intervention watercourse
 * @param {Map<string, number> | undefined} lengths
 * @param {ReturnType<typeof indexBaselineWatercourses>} index
 * @returns {boolean}
 */
function hasEnhancementUnitLoss(feature, lengths, index) {
  if (!isCheckable(feature)) {
    return false
  }
  const baselineUnits = baselineUnitsForLengthBeingEnhanced(
    feature,
    lengths,
    index
  )
  return (
    baselineUnits !== null &&
    baselineUnits - feature.units > UNIT_COMPARISON_TOLERANCE
  )
}

/**
 * Sets `enhancementUnitLoss` on every post-intervention watercourse: true on an
 * Enhanced one whose units are less than the baseline units it is compared
 * with, false on every other. Runs after pricing, with the lengths the
 * watercourses were priced against. Changes no units or status.
 *
 * @param {object[] | undefined} watercourses the post-intervention watercourses
 * @param {Map<string, number> | undefined} lengths
 * @param {object[] | undefined} baselineWatercourses the stored baseline's
 */
export function applyWatercourseEnhancementUnitLoss(
  watercourses,
  lengths,
  baselineWatercourses
) {
  const index = indexBaselineWatercourses(baselineWatercourses ?? [])
  for (const feature of watercourses ?? []) {
    feature.enhancementUnitLoss = hasEnhancementUnitLoss(
      feature,
      lengths,
      index
    )
  }
}
