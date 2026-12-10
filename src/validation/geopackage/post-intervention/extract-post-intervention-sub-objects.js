import { MAX_YEARS, MAX_YEARS_PLUS } from 'bng-library/metric'

import {
  BASELINE_STRATEGIC_SIGNIFICANCE,
  PROP_KEYS,
  PROPOSED_PROP_KEYS,
  pickProp
} from '../properties.js'
import { stripConditionPrefix } from '../../../utilities/enrichment/shared/condition.js'
import {
  RETENTION_CREATED,
  RETENTION_ENHANCED,
  deriveRetentionCategory
} from '../../../utilities/enrichment/post-intervention/retention-category.js'

/** GeoPackage literal when advance/delay columns do not apply (Lost features). */
export const GPKG_NOT_APPLICABLE = 'N/A'

/** Shared null score/multiplier placeholders on baseline and proposed sub-objects. */
export function emptyHabitatScoreFields() {
  return {
    conditionScore: null,
    distinctiveness: null,
    distinctivenessScore: null
  }
}

/**
 * @param {string} normalized
 * @returns {number | null}
 */
function parseAdvanceDelayFromString(normalized) {
  if (normalized.toUpperCase() === GPKG_NOT_APPLICABLE) {
    return null
  }
  if (normalized === MAX_YEARS_PLUS) {
    return MAX_YEARS
  }
  const num = Number(normalized)
  if (Number.isFinite(num)) {
    return num
  }
  return null
}

/**
 * Whether an advance or delay is blank: null, whitespace-only or missing.
 *
 * @param {unknown} rawValue
 * @returns {boolean}
 */
export function isBlankTiming(rawValue) {
  return (
    rawValue === null ||
    rawValue === undefined ||
    (typeof rawValue === 'string' && !rawValue.trim())
  )
}

/**
 * Parse "Habitat created in advance/years" / "Delay in starting habitat
 * creation/years" from the GeoPackage. NE template files use the literal
 * "N/A" for Lost linear features (and some Lost area rows) where advance/delay
 * do not apply; those map to null, as does any other text. A missing or blank
 * value gives `blankValue`: null unless the caller names another.
 *
 * @param {unknown} rawValue
 * @param {number | null} [blankValue]
 * @returns {number | null}
 */
export function parseProposedAdvanceDelayYears(rawValue, blankValue = null) {
  if (isBlankTiming(rawValue)) {
    return blankValue
  }
  if (typeof rawValue === 'number') {
    if (Number.isFinite(rawValue)) {
      return rawValue
    }
    return null
  }
  if (typeof rawValue === 'string') {
    return parseAdvanceDelayFromString(rawValue.trim())
  }
  return null
}

/**
 * @param {object} props
 * @returns {'Retained' | 'Created' | 'Enhanced' | null}
 */
export function retentionCategoryFromProps(props) {
  return deriveRetentionCategory(pickProp(props, PROP_KEYS.retentionCategory))
}

/** The years a blank advance or delay stands for on a Created or Enhanced habitat. */
const BLANK_TIMING_YEARS = 0

/**
 * The value a blank, whitespace-only or missing advance or delay is saved as
 * (BMD-1207): 0 on a Created or Enhanced habitat, where the Metric reads a
 * blank as no advance and no delay, and null on any other. A Lost row reads
 * as Created here; an area habitat keeps the 0 for its replacement habitat,
 * and normaliseProposedCombinations nulls the timing of any other Lost row,
 * as it does a Retained one.
 *
 * @param {object} props
 * @returns {number | null}
 */
function blankTimingValue(props) {
  const retention = retentionCategoryFromProps(props)
  return retention === RETENTION_CREATED || retention === RETENTION_ENHANCED
    ? BLANK_TIMING_YEARS
    : null
}

/**
 * The advance and delay of a proposed habitat. Only a blank becomes 0: text
 * stays null, and the rules that null timing run after this, on the parsed
 * document, so a value they null is not then set to 0.
 *
 * @param {object} props
 * @param {{ advanceYears: string[], delayYears: string[] }} [advanceDelayKeys]
 *   column candidates; defaults to the Habitats/Hedgerows/Rivers names
 */
export function buildAdvanceDelayFields(
  props,
  advanceDelayKeys = PROPOSED_PROP_KEYS
) {
  const rawAdvance = pickProp(props, advanceDelayKeys.advanceYears)
  const rawDelay = pickProp(props, advanceDelayKeys.delayYears)
  const blankValue = blankTimingValue(props)
  return {
    advanceYears: parseProposedAdvanceDelayYears(rawAdvance, blankValue),
    delayYears: parseProposedAdvanceDelayYears(rawDelay, blankValue)
  }
}

/**
 * @param {object} props
 * @returns {object}
 */
export function buildAreaBaselineSubObject(props) {
  return {
    type: pickProp(props, PROP_KEYS.habitatType),
    broadType: pickProp(props, PROP_KEYS.broadHabitat),
    condition: stripConditionPrefix(pickProp(props, PROP_KEYS.condition)),
    ...emptyHabitatScoreFields(),
    strategicSignificance: BASELINE_STRATEGIC_SIGNIFICANCE
  }
}

/**
 * @param {object} props
 * @returns {object}
 */
export function buildAreaProposedSubObject(props) {
  return {
    type: pickProp(props, PROPOSED_PROP_KEYS.habitatType),
    broadType: pickProp(props, PROPOSED_PROP_KEYS.broadHabitat),
    condition: stripConditionPrefix(
      pickProp(props, PROPOSED_PROP_KEYS.condition)
    ),
    ...emptyHabitatScoreFields(),
    strategicSignificance: pickProp(
      props,
      PROPOSED_PROP_KEYS.strategicSignificance
    ),
    ...buildAdvanceDelayFields(props)
  }
}

/**
 * @param {object} props
 * @param {string[]} typeKey
 * @returns {object}
 */
export function buildLinearBaselineSubObject(props, typeKey) {
  return {
    type: pickProp(props, typeKey),
    condition: stripConditionPrefix(pickProp(props, PROP_KEYS.condition)),
    ...emptyHabitatScoreFields(),
    strategicSignificance: BASELINE_STRATEGIC_SIGNIFICANCE
  }
}

/**
 * @param {object} props
 * @param {string[]} typeKey
 * @returns {object}
 */
export function buildLinearProposedSubObject(props, typeKey) {
  return {
    type: pickProp(props, typeKey),
    condition: stripConditionPrefix(
      pickProp(props, PROPOSED_PROP_KEYS.condition)
    ),
    ...emptyHabitatScoreFields(),
    strategicSignificance: pickProp(
      props,
      PROPOSED_PROP_KEYS.strategicSignificance
    ),
    ...buildAdvanceDelayFields(props)
  }
}
