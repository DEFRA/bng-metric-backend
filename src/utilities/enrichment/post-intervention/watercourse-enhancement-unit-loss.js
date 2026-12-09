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
 * The baseline units for the length an Enhanced watercourse enhances: its
 * baseline watercourse's units × (length being enhanced ÷ baseline length).
 * The length being enhanced is the one it was priced against, so a drawn
 * length longer or shorter than that does not change it.
 *
 * @returns {number | null} null when the baseline cannot be found or priced
 */
function baselineUnitsForLengthBeingEnhanced(feature, lengths, index) {
  const parent = findBaselineWatercourse(feature, index)
  if (!Number.isFinite(parent?.units)) {
    return null
  }
  let enhancedKm
  try {
    enhancedKm = lookupBaselineLinearLength(feature, lengths, 'watercourse')
  } catch {
    return null
  }
  return (parent.units * enhancedKm) / pricedLengthKm(parent.sizeMetres)
}

/**
 * Only an Enhanced watercourse that passed the enhancement rules (BMD-820) and
 * was priced is checked. One that broke a rule had its proposed attributes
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
 * @param {Map<string, number>} lengths the baseline lengths the watercourses
 *   were priced against, with the Enhanced shares (withEnhancedWatercourseShares)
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
 * Enhanced one whose units are less than the baseline units for the length
 * being enhanced, false on every other. Runs after pricing, with the lengths
 * the watercourses were priced against. Changes no units or status.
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
