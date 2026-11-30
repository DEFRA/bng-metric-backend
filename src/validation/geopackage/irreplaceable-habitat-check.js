import { HABITAT_REF } from 'bng-library/bng-service'

import { ERROR_CODES, makeError } from './errors.js'
import {
  irreplaceableFromProps,
  markedNotIrreplaceable
} from './irreplaceable.js'
import { PROP_KEYS, pickProp } from './properties.js'
import { normaliseListValue, shownValue } from './text-limits.js'
import { IRREPLACEABLE_HABITAT_TYPES } from '../reference/irreplaceable-habitats.js'

const SAMPLE_CAP = 50

/** The layers the check reads: area habitats and vertical area habitats. */
const HABITAT_LAYERS = ['areas', 'verticalHabitats']

/** The habitat types that may be irreplaceable, as values are compared. */
const MAY_BE_IRREPLACEABLE = new Set(
  IRREPLACEABLE_HABITAT_TYPES.map(normaliseListValue)
)

/**
 * Whether a habitat could be irreplaceable, by its Baseline Habitat Type: the
 * template's list of answers keys on it at both stages, so a habitat created
 * after the baseline, which has none, is never one.
 */
function mayBeIrreplaceable(properties) {
  const habitatType = pickProp(properties, PROP_KEYS.habitatType)
  return (
    typeof habitatType === 'string' &&
    MAY_BE_IRREPLACEABLE.has(normaliseListValue(habitatType))
  )
}

/**
 * Whether a habitat makes the file refused: it is marked "Yes", or it could
 * be irreplaceable and is not marked "No". Undefined for a file with no
 * Irreplaceable Habitat column, as a legacy file has none.
 */
function isRefused(properties) {
  const notIrreplaceable = markedNotIrreplaceable(properties)
  if (notIrreplaceable === undefined) {
    return undefined
  }
  return (
    irreplaceableFromProps(properties) === true ||
    (!notIrreplaceable && mayBeIrreplaceable(properties))
  )
}

function describe(feature, idx, layer, table) {
  const properties = feature?.properties ?? {}
  const ref = pickProp(properties, PROP_KEYS.parcelRef)
  const fid = pickProp(properties, PROP_KEYS.fid)
  const habitatType = pickProp(properties, PROP_KEYS.habitatType)
  return {
    layer,
    ...(table && { table }),
    feature_ref: ref == null || ref === '' ? null : String(ref),
    fid: fid == null || fid === '' ? null : fid,
    idx,
    habitat_type: habitatType == null || habitatType === '' ? null : habitatType
  }
}

function labelOf(sample) {
  const name = sample.table ?? sample.layer
  if (sample.feature_ref != null) {
    return `${name} ${HABITAT_REF} ${shownValue(sample.feature_ref)}`
  }
  if (sample.fid != null) {
    return `${name} fid ${sample.fid}`
  }
  return `${name} feature #${sample.idx}`
}

/**
 * Refuse area habitats and vertical area habitats that are, or may be,
 * irreplaceable: the service does not accept irreplaceable habitats. A
 * habitat is refused when its Irreplaceable Habitat says "Yes", or when its
 * habitat type is one the template lets be irreplaceable, such as a woodland,
 * and it does not say "No": a blank cell is not taken as "No" for these.
 * Run on each stage's tables, so a habitat at either stage refuses the file.
 * A legacy file, which has no such column, is never refused by it.
 *
 * @param {object} layers Output of readGeoPackage
 * @returns {{ code: string, message: string, details: { count: number, sample: object[] } }|null}
 */
export function checkIrreplaceableHabitats(layers) {
  const offenders = []
  for (const layer of HABITAT_LAYERS) {
    const table = layers?.layerTables?.[layer]
    const features = layers?.[layer] ?? []
    features.forEach((feature, idx) => {
      if (isRefused(feature?.properties)) {
        offenders.push(describe(feature, idx, layer, table))
      }
    })
  }

  if (offenders.length === 0) {
    return null
  }

  const sample = offenders.slice(0, SAMPLE_CAP)
  const shown = sample.map(labelOf).join(', ')
  const more =
    offenders.length > sample.length
      ? ` (and ${offenders.length - sample.length} more)`
      : ''

  return makeError(
    ERROR_CODES.IRREPLACEABLE_HABITAT,
    `One or more habitats are, or may be, irreplaceable. Irreplaceable Habitat must be "No" for every habitat that can be irreplaceable, and cannot be "Yes" for any, because the service does not accept irreplaceable habitats: ${shown}${more}`,
    { count: offenders.length, sample }
  )
}
