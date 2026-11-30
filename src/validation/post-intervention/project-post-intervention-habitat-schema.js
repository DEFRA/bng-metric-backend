/**
 * Joi schemas for a post-intervention area habitat and a vertical area
 * habitat. A vertical habitat is an area habitat sized by the face area its
 * own row gives, so the two share the baseline and proposed sub-schemas.
 */
import Joi from 'joi'
import { createdTimingSelectionFields } from './project-timing-fields.js'
import {
  parentFeatureIdField,
  parentUuidField
} from './project-lineage-fields.js'
import {
  baselineCommonFields,
  invalidEnhancementField,
  postInterventionAreaFeatureFields,
  proposedCommonFields
} from './project-post-intervention-fields.js'

import { BASELINE_STRATEGIC_SIGNIFICANCE_DESCRIPTION } from '../project-shared-schemas.js'
import { listedFileText, shortFileText } from '../text-joi.js'
import { BNG_SERVICE_ONLY } from '../template-applicability.js'

const postInterventionHabitatBaselineSubSchema = Joi.object({
  type: shortFileText().description(
    'Baseline habitat type from the GeoPackage Baseline Habitat Type column.'
  ),
  broadType: listedFileText('broadType').description(
    'Baseline broad habitat type.'
  ),
  ...baselineCommonFields(),
  strategicSignificance: listedFileText('strategicSignificance').description(
    BASELINE_STRATEGIC_SIGNIFICANCE_DESCRIPTION
  )
}).description(
  'Baseline habitat values extracted from the Baseline * GeoPackage columns.'
)

const postInterventionHabitatProposedSubSchema = Joi.object({
  ...createdTimingSelectionFields(),
  type: shortFileText().description(
    'Proposed habitat type from the GeoPackage Proposed Habitat Type column.'
  ),
  broadType: listedFileText('broadType').description(
    'Proposed broad habitat type.'
  ),
  ...proposedCommonFields(),
  strategicSignificance: listedFileText('strategicSignificance').description(
    'Proposed Strategic Significance from the GeoPackage.'
  )
}).description(
  'Proposed habitat values extracted from the Proposed * GeoPackage columns.'
)

export const postInterventionHabitatSchema = Joi.object({
  ...postInterventionAreaFeatureFields({
    geometryRow: 'bng.post_intervention_habitats',
    refDescription: 'Parcel reference from the GeoPackage (Parcel Ref column).',
    areaDescription:
      'Parcel area in square metres, rounded to the nearest integer, for display.',
    sizeDescription:
      'Parcel area in square metres, measured from the geometry (bng-library/measure), unrounded. Units are priced on it.',
    unitsDescription:
      'Post-intervention biodiversity units for the parcel, calculated from proposed values.'
  }),
  ...invalidEnhancementField('habitats'),
  ...parentFeatureIdField({ editableCreated: true }),
  ...parentUuidField(),
  referenceEdited: Joi.boolean().description(
    'Whether the user changed a Created or Enhanced area reference. Its explicit parentFeatureId is then independent of the editable ref; untouched imported rows retain the existing baseline-ref rename behaviour.'
  ),
  irreplaceable: Joi.boolean()
    .description(
      "Whether the habitat is irreplaceable, from the BNG Service template's Irreplaceable Habitat column: true for 'Yes'. A file with a habitat marked 'Yes', or with one whose habitat type can be irreplaceable that is not marked 'No', is refused (IRREPLACEABLE_HABITAT), so it is false for every habitat uploaded since that check; one uploaded before it can still be true. Absent on a legacy upload, whose template has no such column."
    )
    .meta(BNG_SERVICE_ONLY),
  baseline: postInterventionHabitatBaselineSubSchema,
  proposed: postInterventionHabitatProposedSubSchema,
  properties: Joi.object()
    .unknown(true)
    .description(
      'Raw attribute columns copied verbatim from the GeoPackage Habitats layer.'
    )
}).description(
  'A post-intervention area (polygon) habitat parcel with nested baseline and proposed sub-objects.'
)

export const postInterventionVerticalHabitatSchema = Joi.object({
  ...postInterventionAreaFeatureFields({
    geometryRow: 'bng.post_intervention_vertical_habitats',
    refDescription:
      'Habitat reference from the GeoPackage (Habitat Ref column).',
    areaDescription:
      'Area in square metres, converted from the hectares typed: the same value as sizeSquareMetres, not rounded to the square metre.',
    sizeDescription:
      "Area in square metres, converted from the hectares the surveyor estimated and typed into the template's Area (ha) column. Units are priced on it, in hectares.",
    unitsDescription:
      'Post-intervention biodiversity units for the vertical area habitat, calculated from proposed values.'
  }),
  ...invalidEnhancementField('verticalHabitats'),
  ...parentFeatureIdField(),
  ...parentUuidField(),
  irreplaceable: Joi.boolean()
    .description(
      "Whether the habitat is irreplaceable, from the BNG Service template's Irreplaceable Habitat column: true for 'Yes'. A file with a habitat marked 'Yes', or with one whose habitat type can be irreplaceable that is not marked 'No', is refused (IRREPLACEABLE_HABITAT), so it is false for every habitat uploaded since that check; one uploaded before it can still be true. Absent on a legacy upload, whose template has no such column."
    )
    .meta(BNG_SERVICE_ONLY),
  baseline: postInterventionHabitatBaselineSubSchema,
  proposed: postInterventionHabitatProposedSubSchema,
  properties: Joi.object()
    .unknown(true)
    .description(
      'Raw attribute columns copied verbatim from the GeoPackage Vertical Area Habitats Post-Intervention layer.'
    )
}).description(
  'A post-intervention vertical area habitat (green wall or intertidal hard structure), drawn as a line along its base, with nested baseline and proposed sub-objects.'
)
