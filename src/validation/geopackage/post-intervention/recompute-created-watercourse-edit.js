import { proposedAttributes } from './created-feature-edit.js'
import { enrichPostInterventionWatercourseWithUnits } from '../../../utilities/enrichment/post-intervention/enrich-post-intervention-watercourse.js'
import { clearEngineDerivedProposedFields } from '../../../utilities/enrichment/post-intervention/enrich-post-intervention-shared.js'
import { NO_OP_LOGGER } from '../../../utilities/enrichment/shared/enrich-units-shared.js'
import { HABITAT_STATUS } from '../../../services/upload/habitat-status.js'
import { applyWatercourseEnhancementUnitLoss } from '../../../utilities/enrichment/post-intervention/watercourse-enhancement-unit-loss.js'

export function recomputeCreatedWatercourseEdit(existing, edits) {
  const feature = structuredClone(existing)
  feature.ref = edits.ref.trim()
  feature.proposed = {
    ...proposedAttributes(feature.proposed, edits),
    watercourseEncroachment: edits.watercourseEncroachment,
    riparianEncroachment: edits.riparianEncroachment,
    waterEncroachmentMultiplier: null,
    riparianEncroachmentMultiplier: null
  }
  feature.editedAdvanceYears = feature.proposed.advanceYears
  clearEngineDerivedProposedFields(feature)
  enrichPostInterventionWatercourseWithUnits(feature, NO_OP_LOGGER)
  // As for a Created area, the recompute gives an Incomplete edit zero units,
  // the figure the edit form shows. What is saved is not this: a watercourse
  // edit re-derives the whole post-intervention document, which stores an
  // Incomplete watercourse's units as null (BMD-1070).
  if (feature.status === HABITAT_STATUS.INCOMPLETE) {
    feature.units = 0
  }
  return {
    updatedFeature: feature,
    units: feature.units,
    status: feature.status,
    distinctiveness: feature.proposed.distinctiveness
  }
}

/**
 * Recompute an Enhanced watercourse's complete edit (BMD-1047), priced against
 * its baseline parent's length, as an Enhanced hedgerow's is
 * (recomputeEnhancedHedgerowEdit). An edit that leaves an attribute the
 * calculation needs blank, its encroachments included, is recomputed at zero
 * units; the re-derive that follows every watercourse edit stores it as null
 * (BMD-1070).
 *
 * @param {object} existing the stored Enhanced watercourse
 * @param {object} edits the validated edit
 * @param {{ baselineLengthByRef: Map<string, number>, baselineWatercourses?: object[] }} options
 * @returns {object} as recomputeCreatedWatercourseEdit returns
 */
export function recomputeEnhancedWatercourseEdit(
  existing,
  edits,
  { baselineLengthByRef, baselineWatercourses }
) {
  const feature = structuredClone(existing)
  const ref = edits.ref.trim()
  feature.proposed = {
    ...proposedAttributes(feature.proposed, edits),
    watercourseEncroachment: edits.watercourseEncroachment,
    riparianEncroachment: edits.riparianEncroachment,
    waterEncroachmentMultiplier: null,
    riparianEncroachmentMultiplier: null
  }
  clearEngineDerivedProposedFields(feature)
  enrichPostInterventionWatercourseWithUnits(
    feature,
    NO_OP_LOGGER,
    baselineLengthByRef
  )
  // Checked against the baseline it was just priced on, before its ref takes
  // the edit. The edit re-derives the whole document afterwards, which checks it again with its share of a split parent. The
  // rule an import found broken no longer applies: the edit replaced the
  // values that broke it, and was checked against the rules itself.
  delete feature.invalidEnhancement
  applyWatercourseEnhancementUnitLoss(
    [feature],
    baselineLengthByRef,
    baselineWatercourses
  )
  feature.ref = ref
  if (feature.status === HABITAT_STATUS.INCOMPLETE) {
    feature.units = 0
  }
  return {
    updatedFeature: feature,
    units: feature.units,
    status: feature.status,
    distinctiveness: feature.proposed.distinctiveness
  }
}
