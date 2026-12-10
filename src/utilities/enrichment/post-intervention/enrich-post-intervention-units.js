// Post-intervention unit enrichment. Dispatches on `feature.retentionCategory`
// to call the correct bng-library/metric post-intervention calculator. The baseline
// sub-object is always enriched with the baseline engine (informational scores);
// only the primary units calculation on the proposed side uses the new functions.
//
// For Enhanced watercourses the caller must supply a pre-built Map<ref, lengthKm>
// from the project's stored baseline watercourses — see the third argument.

import {
  addPostInterventionNetUnitChanges,
  summarizeFeatureSetUnitsTotals
} from '../../features/feature-set-units.js'
import {
  NO_OP_LOGGER,
  enrichCollectionIfNonEmpty
} from '../shared/enrich-units-shared.js'
import { enrichPostInterventionAreaHabitat } from './enrich-post-intervention-area-habitat.js'
import { enrichPostInterventionHedgerowWithUnits } from './enrich-post-intervention-hedgerow.js'
import { enrichPostInterventionWatercourseWithUnits } from './enrich-post-intervention-watercourse.js'
import { withEnhancedWatercourseShares } from './linear-baseline-length-by-ref.js'
import { enrichPostInterventionAreaTradingRules } from './enrich-post-intervention-area-trading-rules.js'
import { enrichPostInterventionWatercourseTradingRules } from './enrich-post-intervention-watercourse-trading-rules.js'
import { enrichPostInterventionHedgerowTradingRules } from './enrich-post-intervention-hedgerow-trading-rules.js'
import { applyPostInterventionOrangeFlags } from './post-intervention-orange-flags.js'
import { applyWatercourseEnhancementUnitLoss } from './watercourse-enhancement-unit-loss.js'
import { markUnitsIncomplete } from '../shared/required-attribute-completeness.js'
import { isPresentEngineString } from '../shared/is-present-engine-string.js'

/**
 * Prices every post-intervention watercourse, each Enhanced part of a split
 * watercourse against its share of the parent, which depends on its siblings,
 * then sets each one's enhancement unit loss against the same lengths.
 *
 * @param {object[] | undefined} watercourses
 * @param {{ warn: (msg: string) => void }} logger
 * @param {{ baselineLengthByRef?: Map<string, number>, baselineDocument?: object }} options
 */
function enrichPostInterventionWatercourses(
  watercourses,
  logger,
  { baselineLengthByRef, baselineDocument }
) {
  if (!Array.isArray(watercourses) || watercourses.length === 0) {
    return
  }
  const watercourseLengths = withEnhancedWatercourseShares(
    baselineLengthByRef,
    watercourses
  )
  for (const watercourse of watercourses) {
    enrichPostInterventionWatercourseWithUnits(
      watercourse,
      logger,
      watercourseLengths
    )
  }
  applyWatercourseEnhancementUnitLoss(
    watercourses,
    watercourseLengths,
    baselineDocument?.watercourses
  )
}

/**
 * Prices a post-intervention tree as an area habitat. A tree with no size
 * class keeps the area it was saved with but has no units (BMD-1117,
 * BMD-1129), so it is left unpriced here, before the totals, flags and
 * trading rules are worked out from the trees' units.
 *
 * @param {object} tree
 * @param {{ warn: (msg: string) => void }} logger
 */
function enrichPostInterventionTree(tree, logger) {
  enrichPostInterventionAreaHabitat(tree, logger, 'Individual tree')
  if (!isPresentEngineString(tree.proposed?.treeSize)) {
    markUnitsIncomplete(tree)
  }
}

/**
 * Mutates `postInterventionDocument`: for each feature, enriches the `proposed`
 * sub-object with units and scores from the appropriate post-intervention engine
 * function (selected by `retentionCategory`), and enriches the `baseline`
 * sub-object with informational distinctiveness/conditionScore. Always sets
 * `postInterventionDocument.units` totals afterward.
 *
 * For Enhanced watercourses the engine needs the baseline feature length. Pass
 * a `Map<parcelRef, lengthKm>` built from the project's stored baseline
 * watercourses as `options.baselineLengthByRef`; if missing, Enhanced watercourse
 * features will be marked Incomplete with a warning.
 *
 * @param {{ habitats?: object[], trees?: object[], verticalHabitats?: object[], hedgerows?: object[], watercourses?: object[] }} postInterventionDocument
 * @param {{ warn: (msg: string) => void }} [logger]
 * @param {{ baselineLengthByRef?: Map<string, number>, baselineUnits?: object, baselineDocument?: object }} [options]
 * @returns {typeof postInterventionDocument}
 */
export function enrichPostInterventionDocumentWithUnits(
  postInterventionDocument,
  logger = NO_OP_LOGGER,
  { baselineLengthByRef, baselineUnits, baselineDocument } = {}
) {
  enrichCollectionIfNonEmpty(
    postInterventionDocument?.habitats,
    (habitat, log) =>
      enrichPostInterventionAreaHabitat(habitat, log, 'Habitat parcel'),
    logger
  )
  // Individual trees are a special area habitat: they enrich on the same
  // baseline/proposed area path, with each side using its own notional area.
  enrichCollectionIfNonEmpty(
    postInterventionDocument?.trees,
    enrichPostInterventionTree,
    logger
  )
  // Vertical area habitats are area habitats sized by their typed face area.
  enrichCollectionIfNonEmpty(
    postInterventionDocument?.verticalHabitats,
    (vertical, log) =>
      enrichPostInterventionAreaHabitat(vertical, log, 'Vertical area habitat'),
    logger
  )
  if (
    Array.isArray(postInterventionDocument?.hedgerows) &&
    postInterventionDocument.hedgerows.length > 0
  ) {
    for (const hedgerow of postInterventionDocument.hedgerows) {
      enrichPostInterventionHedgerowWithUnits(
        hedgerow,
        logger,
        baselineLengthByRef
      )
    }
  }
  enrichPostInterventionWatercourses(
    postInterventionDocument?.watercourses,
    logger,
    { baselineLengthByRef, baselineDocument }
  )

  summarizeFeatureSetUnitsTotals(postInterventionDocument)
  applyPostInterventionOrangeFlags(postInterventionDocument)
  addPostInterventionNetUnitChanges(postInterventionDocument, baselineUnits)
  enrichPostInterventionAreaTradingRules(
    postInterventionDocument,
    baselineDocument,
    logger
  )
  enrichPostInterventionWatercourseTradingRules(
    postInterventionDocument,
    baselineDocument?.watercourses ?? [],
    logger
  )
  enrichPostInterventionHedgerowTradingRules(
    postInterventionDocument,
    baselineDocument,
    logger
  )
  return postInterventionDocument
}
