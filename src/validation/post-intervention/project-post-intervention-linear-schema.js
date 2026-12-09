/**
 * Joi schemas for a post-intervention hedgerow and watercourse. Both are
 * linear features; a watercourse adds the encroachment categories and their
 * multipliers.
 */
import Joi from 'joi'
import { createdTimingSelectionFields } from './project-timing-fields.js'
import {
  baselineCommonFields,
  postInterventionLinearFeatureFields,
  proposedCommonFields
} from './project-post-intervention-fields.js'

import { BASELINE_STRATEGIC_SIGNIFICANCE_DESCRIPTION } from '../project-shared-schemas.js'
import { listedFileText, shortFileText } from '../text-joi.js'

const postInterventionLinearBaselineSubSchema = Joi.object({
  type: shortFileText().description(
    'Baseline hedgerow type from Baseline Hedge Type column.'
  ),
  ...baselineCommonFields(),
  strategicSignificance: listedFileText('strategicSignificance').description(
    BASELINE_STRATEGIC_SIGNIFICANCE_DESCRIPTION
  )
}).description(
  'Baseline hedgerow values from the Baseline * GeoPackage columns.'
)

const postInterventionLinearProposedSubSchema = Joi.object({
  ...createdTimingSelectionFields(),
  type: shortFileText().description(
    'Proposed hedgerow type from Proposed Hedge Type column.'
  ),
  ...proposedCommonFields(),
  strategicSignificance: listedFileText('strategicSignificance').description(
    'Proposed Strategic Significance from the GeoPackage.'
  )
}).description(
  'Proposed hedgerow values from the Proposed * GeoPackage columns.'
)

export const postInterventionLinearHabitatSchema = Joi.object({
  ...postInterventionLinearFeatureFields({
    geometryRow: 'bng.post_intervention_hedgerows',
    layer: 'hedgerows'
  }),
  baseline: postInterventionLinearBaselineSubSchema,
  proposed: postInterventionLinearProposedSubSchema,
  properties: Joi.object()
    .unknown(true)
    .description(
      'Raw attribute columns copied verbatim from the GeoPackage Hedgerows layer.'
    )
}).description('A post-intervention hedgerow (linear) feature.')

const watercourseEncroachmentFields = {
  riparianEncroachment: listedFileText('riparianEncroachment').description(
    'Riparian-zone encroachment category.'
  ),
  watercourseEncroachment: listedFileText(
    'watercourseEncroachment'
  ).description('Watercourse encroachment category.'),
  strategicSignificance: listedFileText('strategicSignificance').description(
    'Strategic Significance from the GeoPackage.'
  ),
  waterEncroachmentMultiplier: Joi.number()
    .allow(null)
    .description(
      'Watercourse-encroachment multiplier applied by bng-library/metric when computing units.'
    ),
  riparianEncroachmentMultiplier: Joi.number()
    .allow(null)
    .description(
      'Riparian-encroachment multiplier applied by bng-library/metric when computing units.'
    )
}

export const postInterventionWatercourseSchema = Joi.object({
  editedAdvanceYears: Joi.number()
    .allow(null)
    .description(
      'Advance years explicitly saved by a Created watercourse edit, including null when cleared. Takes precedence over the raw uploaded advance when lineage is recalculated.'
    ),
  ...postInterventionLinearFeatureFields({
    geometryRow: 'bng.post_intervention_watercourses',
    layer: 'watercourses'
  }),
  enhancementUnitLoss: Joi.boolean().description(
    "The watercourse enhancement unit loss error: true on an Enhanced watercourse whose units are less than the baseline units it is compared with, false otherwise. Those are its baseline watercourse's units × (the shorter of the length being enhanced and its drawn length ÷ the baseline length). The length being enhanced is the baseline length it was priced against: its baseline watercourse less any Retained parts, shared between several Enhanced parts by drawn length. A re-meandered watercourse is so capped at that length, and one drawn shorter is compared with its drawn length only, the rest being lost. Equal units raise no error. Only checked when the enhancement passed the enhancement rules (invalidEnhancement absent) and its units were calculated; it is false otherwise. An error, not an orange flag: the habitat stays Complete and its units count in the totals and trading rules. Set on import, on every edit to the watercourse, and when a baseline edit re-derives the document. Absent on a project saved before the check existed until it is uploaded again or edited."
  ),
  baseline: Joi.object({
    type: shortFileText().description(
      'Baseline watercourse type from Baseline River Type column.'
    ),
    ...baselineCommonFields(),
    ...watercourseEncroachmentFields,
    strategicSignificance: listedFileText('strategicSignificance').description(
      BASELINE_STRATEGIC_SIGNIFICANCE_DESCRIPTION
    )
  }).description(
    'Baseline watercourse values from the Baseline * GeoPackage columns.'
  ),
  proposed: Joi.object({
    ...createdTimingSelectionFields(),
    type: shortFileText().description(
      'Proposed watercourse type from Proposed River Type column.'
    ),
    ...proposedCommonFields(),
    ...watercourseEncroachmentFields
  }).description(
    'Proposed watercourse values from the Proposed * GeoPackage columns.'
  ),
  properties: Joi.object()
    .unknown(true)
    .description(
      'Raw attribute columns copied verbatim from the GeoPackage Watercourses layer.'
    )
}).description('A post-intervention watercourse (linear) feature.')
