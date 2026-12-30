import { enrichPostInterventionAreaHabitat } from '../../../utilities/enrichment/post-intervention/enrich-post-intervention-area-habitat.js'
import { NO_OP_LOGGER } from '../../../utilities/enrichment/shared/enrich-units-shared.js'
import { HABITAT_STATUS } from '../../../services/upload/habitat-status.js'

const PROPOSED_RECOMPUTE_KEYS = Object.freeze([
  'distinctiveness',
  'distinctivenessScore',
  'conditionScore',
  'timeMultiplier',
  'difficultyMultiplier',
  'standardTimeToTargetCondition',
  'difficulty',
  'standardDifficulty',
  'strategicSignificanceCategory',
  'strategicSignificanceScore',
  'advanceOrDelay',
  'finalTimeToTargetCondition'
])

/**
 * @param {object} proposed
 * @returns {Record<string, unknown>}
 */
export function pickProposedRecomputeFields(proposed) {
  /** @type {Record<string, unknown>} */
  const fields = {}
  for (const key of PROPOSED_RECOMPUTE_KEYS) {
    fields[key] = proposed[key] ?? null
  }
  return fields
}

/**
 * Recompute post-intervention area-habitat units after a dropdown edit, using
 * the same retention-category dispatch as upload enrichment.
 *
 * @param {object} existing — persisted post-intervention habitat feature
 * @param {{ broadType: string | null, habitatType: string | null, condition: string | null }} edits
 * @param {{ warn: Function }} [logger] receives the warning when the stored
 *   proposed strategic significance is invalid and the habitat units remain null
 * @returns {{
 *   distinctiveness: string | null,
 *   distinctivenessScore: number | null,
 *   conditionScore: number | null,
 *   timeMultiplier: number | null,
 *   difficultyMultiplier: number | null,
 *   standardTimeToTargetCondition: string | null,
 *   difficulty: string | null,
 *   standardDifficulty: string | null,
 *   strategicSignificanceCategory: string | null,
 *   strategicSignificanceScore: number | null,
 *   advanceOrDelay: string | null,
 *   finalTimeToTargetCondition: string | null,
 *   units: number | null,
 *   status: 'Complete' | 'Incomplete',
 *   updatedFeature: object
 * }}
 */
export function recomputePostInterventionAreaHabitat(
  existing,
  edits,
  logger = NO_OP_LOGGER
) {
  const feature = structuredClone(existing)
  feature.proposed = {
    ...feature.proposed,
    broadType: edits.broadType,
    type: edits.habitatType,
    condition: edits.condition
  }
  feature.units = null
  feature.status = HABITAT_STATUS.INCOMPLETE

  enrichPostInterventionAreaHabitat(feature, logger)

  return {
    ...pickProposedRecomputeFields(feature.proposed),
    units: feature.units ?? null,
    status: feature.status,
    updatedFeature: feature
  }
}
