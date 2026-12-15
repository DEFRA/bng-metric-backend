import { proposedAttributes } from './created-feature-edit.js'
import { recomputePostInterventionHedgerow } from './recompute-post-intervention-hedgerow.js'
import { clearEngineDerivedProposedFields } from '../../../utilities/enrichment/post-intervention/enrich-post-intervention-shared.js'
import { HABITAT_STATUS } from '../../../services/upload/habitat-status.js'

// Use the same guards, null-unit convention and result mapping as import/resync.
// The edit form derives partial display values without persisting a second shape.
export function recomputeCreatedHedgerowEdit(existing, edits) {
  const feature = structuredClone(existing)
  feature.ref = edits.ref.trim()
  feature.proposed = proposedAttributes(feature.proposed, edits)
  clearEngineDerivedProposedFields(feature)
  return recomputePostInterventionHedgerow(feature, edits)
}

/**
 * Recompute an Enhanced hedgerow's complete edit (BMD-1046), priced against
 * its baseline parent's length, whatever its ref. An edit that leaves an
 * attribute the calculation needs blank saves zero units, as BMD-1046 AC10
 * Scenario B asks.
 *
 * @param {object} existing the stored Enhanced hedgerow
 * @param {object} edits the validated edit
 * @param {{ baselineLengthByRef: Map<string, number> }} options
 * @returns {object} as recomputePostInterventionHedgerow returns
 */
export function recomputeEnhancedHedgerowEdit(
  existing,
  edits,
  { baselineLengthByRef }
) {
  const feature = structuredClone(existing)
  const ref = edits.ref.trim()
  feature.ref = ref
  feature.proposed = proposedAttributes(feature.proposed, edits)
  clearEngineDerivedProposedFields(feature)
  const result = recomputePostInterventionHedgerow(feature, edits, {
    baselineLengthByRef
  })
  result.updatedFeature.ref = ref
  if (result.status === HABITAT_STATUS.INCOMPLETE) {
    result.units = 0
    result.updatedFeature.units = 0
  }
  return result
}
