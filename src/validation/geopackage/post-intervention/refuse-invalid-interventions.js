// Refuse a post-intervention file in which a habitat has no intervention type,
// or one the service does not accept (BMD-847).
//
// Each row's Retention Category must be Retained, Created or Enhanced, in any
// case and with or without a numbered list prefix ("1. created"), as the text
// values gate accepts a list value. Lost is accepted too
// (BMD-534): an area habitat recorded as Lost is read as Created, and a Lost
// hedgerow, watercourse, tree or vertical area habitat is left out. Any
// other value is refused here: a blank, a list's "(no selection)", or a value
// in no list. The text values check leaves this column's list to this check,
// so the user is told which habitats have the wrong intervention type rather
// than only that a value is not in its list (text-values-gate.js).
//
// It is one of the data-quality checks of the post-intervention stage
// (runDataQualityChecks, index.js), which the validate route runs with or
// without a project to save against, and importUploadFile runs too. So it
// reads the file's rows before any document is built from them: a legacy
// file's baseline is derived from these same rows, and a row with no
// intervention type would otherwise be refused there for a baseline fault
// that is not the user's real one. Without it the post-intervention schema
// refused the file as INVALID_FILE_METADATA, naming no habitat.

import { deriveRetentionCategory } from '../../../utilities/enrichment/post-intervention/retention-category.js'
import { ERROR_CODES } from '../errors.js'
import { cleanHabitatRef } from '../habitat-ref-check.js'
import { collated, describeOffender, labelOffender } from '../offenders.js'
import { PROP_KEYS, pickProp } from '../properties.js'

const MESSAGE =
  'One or more post-intervention habitats have no intervention type, or one that is not Created, Retained, Enhanced or Lost'

/**
 * The post-intervention feature layers as read, in the order they are
 * listed, each with the name an offender gives it: the document's, which the
 * frontend names it by. Area habitats are read as `areas`.
 */
const LAYERS = Object.freeze([
  ['areas', 'habitats'],
  ['verticalHabitats', 'verticalHabitats'],
  ['hedgerows', 'hedgerows'],
  ['watercourses', 'watercourses'],
  ['trees', 'trees']
])

/** A tree is named by its Tree Ref; every other feature by its Parcel Ref. */
function refOf(layer, props) {
  return layer === 'trees'
    ? pickProp(props, PROP_KEYS.treeRef)
    : cleanHabitatRef(pickProp(props, PROP_KEYS.parcelRef))
}

function hasValidIntervention(props) {
  return (
    deriveRetentionCategory(pickProp(props, PROP_KEYS.retentionCategory)) !==
    null
  )
}

function label(offending) {
  return offending.feature_ref == null || offending.feature_ref === ''
    ? labelOffender(offending)
    : `Feature Ref ${offending.feature_ref}`
}

/**
 * Check every post-intervention row's intervention type, and refuse the file
 * if any is missing or not one the service accepts.
 *
 * @param {object} layers the file's post-intervention layers, as read
 * @returns {{ code: string, message: string, details: { count: number, sample: object[] } } | null}
 *   one error naming every offending habitat, or null when there are none
 */
export function refuseInvalidInterventions(layers) {
  // A BNG Service template file names its tables; a legacy file does not, and
  // its offenders are named by their layer (offenders.js).
  const tables = layers?.layerTables
  const offenders = LAYERS.flatMap(([readAs, layer]) =>
    (layers?.[readAs] ?? []).flatMap((feature, idx) => {
      const props = feature?.properties ?? {}
      return hasValidIntervention(props)
        ? []
        : [
            {
              ...describeOffender(layer, feature, idx, tables?.[readAs]),
              feature_ref: refOf(layer, props) ?? null
            }
          ]
    })
  )
  return collated(
    ERROR_CODES.INTERVENTION_TYPE_INVALID,
    MESSAGE,
    offenders,
    label
  )
}
