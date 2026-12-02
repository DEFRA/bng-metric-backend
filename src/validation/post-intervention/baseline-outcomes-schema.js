/**
 * Joi validation schema for what a BNG Service template upload does to each
 * of its baseline habitats, stored in
 * `project.postIntervention.baselineOutcomes` (BMD-1206).
 *
 * Composed into postInterventionDataSchema by
 * project-post-intervention-schema.js, and used directly by persist-project.js
 * to validate the fragment it writes.
 */
import Joi from 'joi'

const SIZE_SQUARE_METRES_DESCRIPTION =
  'An area habitat, vertical area habitat or tree: the size, in square metres.'
const SIZE_METRES_DESCRIPTION =
  'A hedgerow or watercourse: the length, in metres.'
const UNITS_DESCRIPTION =
  "The baseline habitat's units in proportion to this size, as the Metric works out its units retained, enhanced or lost: the retained, enhanced and lost units add up to the baseline habitat's units. Null when the baseline habitat has no units, or no size to share them by."

const shareSchema = (description) =>
  Joi.object({
    sizeSquareMetres: Joi.number()
      .min(0)
      .description(SIZE_SQUARE_METRES_DESCRIPTION),
    sizeMetres: Joi.number().min(0).description(SIZE_METRES_DESCRIPTION),
    units: Joi.number()
      .min(0)
      .allow(null)
      .required()
      .description(UNITS_DESCRIPTION)
  })
    .xor('sizeSquareMetres', 'sizeMetres')
    .required()
    .description(description)

const baselineOutcomeSchema = Joi.object({
  layer: Joi.string()
    .valid('habitats', 'verticalHabitats', 'hedgerows', 'watercourses', 'trees')
    .required()
    .description('The baseline layer the habitat is in.'),
  featureId: Joi.string()
    .uuid()
    .required()
    .description('The featureId of the baseline feature.'),
  retained: shareSchema(
    'The size of its Retained post-intervention habitats, and its baseline units retained. When it is kept whole (`lost` is zero), its Retained and Enhanced habitats share all of its size in proportion to theirs, so a sliver they leave or a length they add is not counted.'
  ),
  enhanced: shareSchema(
    'The size of its Enhanced post-intervention habitats, and its baseline units enhanced, shared with `retained` as that describes when it is kept whole.'
  ),
  lost: shareSchema(
    'Its size less that retained and enhanced, and its units lost, as `lostHabitats` records it: zero when it is kept whole, which includes kept but for a sliver. Retained, enhanced and lost always add up to its size and units.'
  )
}).description(
  'What a BNG Service template upload does to one baseline habitat.'
)

const baselineOutcomesSchema = Joi.array()
  .items(baselineOutcomeSchema)
  .description(
    'What a BNG Service template upload does to each of its baseline habitats: the size and baseline units retained, enhanced and lost. Worked out from its parent links when it is imported, and again when a post-intervention edit changes a habitat (BMD-1206). Absent on a legacy upload, and on a template upload saved before it was recorded.'
  )

export { baselineOutcomesSchema }
