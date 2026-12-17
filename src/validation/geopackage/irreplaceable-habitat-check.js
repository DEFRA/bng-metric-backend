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

/** The habitat types that may be irreplaceable, as values are compared. */
const MAY_BE_IRREPLACEABLE = new Set(
  IRREPLACEABLE_HABITAT_TYPES.map(normaliseListValue)
)

/**
 * Whether an area habitat could be irreplaceable, by its Baseline Habitat
 * Type: the template's list of answers keys on it at both stages, so a habitat
 * created after the baseline, which has none, is never one.
 */
function areaMayBeIrreplaceable(properties) {
  const habitatType = pickProp(properties, PROP_KEYS.habitatType)
  return (
    typeof habitatType === 'string' &&
    MAY_BE_IRREPLACEABLE.has(normaliseListValue(habitatType))
  )
}

/**
 * The layers the check reads, with how each names a feature and says whether
 * it could be irreplaceable. Every individual tree could be, an ancient or
 * veteran tree, so for a tree the column must always say "No"; the template
 * fills in "No" for a newly planted one.
 */
const LAYERS = [
  {
    layer: 'areas',
    refKeys: PROP_KEYS.habitatRef,
    typeKeys: PROP_KEYS.habitatType,
    mayBeIrreplaceable: areaMayBeIrreplaceable
  },
  {
    layer: 'verticalHabitats',
    refKeys: PROP_KEYS.habitatRef,
    typeKeys: PROP_KEYS.habitatType,
    mayBeIrreplaceable: areaMayBeIrreplaceable
  },
  {
    layer: 'trees',
    refKeys: PROP_KEYS.habitatRef,
    typeKeys: PROP_KEYS.ruralOrUrbanTree,
    mayBeIrreplaceable: () => true
  }
]

/**
 * Whether a feature's table holds an Irreplaceable Habitat answer for it. From
 * template version 1.1 a post-intervention table does not (BMD-1255): a row
 * takes its parent's answer, which is checked on the parent, and a row with
 * no parent, or a Newly Planted tree, is not irreplaceable. A blank cell is
 * an answer the surveyor left out, and still refused where it must say "No".
 */
const holdsAnswer = (properties) =>
  PROP_KEYS.irreplaceable.some((key) => Object.hasOwn(properties, key))

/**
 * Whether a feature makes the file refused: it is marked "Yes", or it could
 * be irreplaceable and is not marked "No".
 */
function isRefused(properties, mayBeIrreplaceable) {
  if (!holdsAnswer(properties)) {
    return false
  }
  return (
    irreplaceableFromProps(properties) ||
    (!markedNotIrreplaceable(properties) && mayBeIrreplaceable(properties))
  )
}

function describe(feature, idx, { layer, refKeys, typeKeys }, table) {
  const properties = feature?.properties ?? {}
  const ref = pickProp(properties, refKeys)
  const fid = pickProp(properties, PROP_KEYS.fid)
  const habitatType = pickProp(properties, typeKeys)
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
 * Refuse area habitats, vertical area habitats and individual trees that are,
 * or may be, irreplaceable: the service does not accept irreplaceable
 * habitats. A feature is refused when its Irreplaceable Habitat says "Yes",
 * or when it is a habitat the template lets be irreplaceable, such as a
 * woodland or any tree, and it does not say "No": a blank cell is not taken
 * as "No" for these. Run on each stage's tables, so a habitat at either stage
 * refuses the file.
 *
 * @param {object} layers Output of readGeoPackage
 * @returns {{ code: string, message: string, details: { count: number, sample: object[] } }|null}
 */
export function checkIrreplaceableHabitats(layers) {
  const offenders = []
  for (const spec of LAYERS) {
    const table = layers?.layerTables?.[spec.layer]
    const features = layers?.[spec.layer] ?? []
    features.forEach((feature, idx) => {
      if (isRefused(feature?.properties, spec.mayBeIrreplaceable)) {
        offenders.push(describe(feature, idx, spec, table))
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
    `One or more habitats or trees are, or may be, irreplaceable. Irreplaceable Habitat must be "No" for every tree and every habitat that can be irreplaceable, and cannot be "Yes" for any, because the service does not accept irreplaceable habitats: ${shown}${more}`,
    { count: offenders.length, sample }
  )
}
