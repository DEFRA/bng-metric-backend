// Enhancement rules: an enhanced habitat must be a valid enhancement
// of the baseline habitat it enhances. The rules are bng-library's
// (`checkEnhancement`); this reads a post-intervention feature's baseline and
// proposed sides into the labels it takes.
//
// A rule is checked only when it can be: both sides must resolve to a habitat
// and condition the rules know, and the baseline's distinctiveness must have a
// rule. Anything else is left to the checks that own those attributes.

import {
  ENHANCEMENT_KIND,
  checkEnhancement,
  enhancementRulesFor,
  unenhanceableBaseline
} from 'bng-library/metric'

import { engineHabitatTypeCandidates } from '../../../utilities/enrichment/shared/engine-helpers.js'
import { conditionScore } from '../service-template/lineage/habitat-change.js'
import { trimCondition } from '../../../utilities/enrichment/shared/condition.js'
import {
  canonicalHabitatType,
  canonicalHedgerowType,
  canonicalWatercourseType
} from '../../reference/habitat-distinctiveness.js'

/**
 * @param {{ type?: unknown, broadType?: unknown } | undefined} side
 * @returns {string | null} the metric's "<broad> - <type>" label
 */
function areaHabitat(side) {
  for (const type of engineHabitatTypeCandidates(side ?? {})) {
    const habitat = canonicalHabitatType(type)
    if (habitat) {
      return habitat
    }
  }
  return null
}

/**
 * @param {(type: unknown) => string | null} canonicalType
 * @returns {(side: { type?: unknown } | undefined) => string | null}
 */
function linearHabitat(canonicalType) {
  return (side) => canonicalType(side?.type)
}

/**
 * The layers the rules cover, by post-intervention document key. Individual
 * trees are not covered: the rules are for areas, hedgerows and
 * watercourses. A vertical area habitat is an area habitat, enhanced by the
 * area rules.
 */
const KIND_BY_LAYER = Object.freeze({
  habitats: { kind: ENHANCEMENT_KIND.area, habitatOf: areaHabitat },
  verticalHabitats: { kind: ENHANCEMENT_KIND.area, habitatOf: areaHabitat },
  hedgerows: {
    kind: ENHANCEMENT_KIND.hedgerow,
    habitatOf: linearHabitat(canonicalHedgerowType)
  },
  watercourses: {
    kind: ENHANCEMENT_KIND.watercourse,
    habitatOf: linearHabitat(canonicalWatercourseType)
  }
})

/** The post-intervention layers the enhancement rules are checked on. */
export const ENHANCEMENT_RULE_LAYERS = Object.freeze(Object.keys(KIND_BY_LAYER))

/**
 * The one rule an Enhanced individual tree can break: its proposed condition
 * must be better than its baseline one. Its size and Native or Non-native
 * type are its baseline tree's (tree-lineage.js). Its Urban or Rural setting
 * may differ from its baseline tree's (BMD-1243): the Metric holds the same
 * enhancement figures for both, so no rule checks it.
 */
export const TREE_ENHANCEMENT_RULE = 'tree-better-condition'

/**
 * @param {string} layer a post-intervention document key
 * @returns {string[]} the ENHANCEMENT_RULE values an enhancement on that layer
 *   can break
 */
export function enhancementRulesForLayer(layer) {
  if (layer === 'trees') {
    return [TREE_ENHANCEMENT_RULE]
  }
  const kind = KIND_BY_LAYER[layer]?.kind
  return kind ? enhancementRulesFor(kind) : []
}

/**
 * Check an Enhanced individual tree's condition against its baseline one, by
 * the Metric's condition scores for its habitat (Good, Fairly Good, Moderate,
 * Fairly Poor, Poor). A tree in Good condition at baseline cannot be
 * enhanced, as no condition is better.
 *
 * @param {{ baseline?: object, proposed?: object }} tree
 * @returns {{ rule: string, valid: boolean, baseline: object, proposed: object } | null}
 *   null when either condition is not one the Metric scores for the tree
 *   (left to the checks that own it)
 */
export function checkTreeEnhancement(tree) {
  const baselineScore = conditionScore('trees', tree?.baseline ?? {})
  const proposedScore = conditionScore('trees', tree?.proposed ?? {})
  if (baselineScore === null || proposedScore === null) {
    return null
  }
  const side = (value) => ({
    habitat: areaHabitat(value) ?? '',
    condition: trimCondition(value?.condition)
  })
  return {
    rule: TREE_ENHANCEMENT_RULE,
    valid: proposedScore > baselineScore,
    baseline: side(tree.baseline),
    proposed: side(tree.proposed)
  }
}

/**
 * @param {{ habitatOf: (side: object | undefined) => string | null }} layerKind
 * @param {object | undefined} side
 * @returns {EnhancementSide}
 */
function readSide(layerKind, side) {
  return {
    habitat: layerKind.habitatOf(side),
    condition: trimCondition(side?.condition)
  }
}

/**
 * An area habitat side as the area rules read it: the metric's habitat label
 * and the condition, trimmed. The habitat is null when
 * the rules do not recognise it (BMD-1045).
 *
 * @param {object | undefined} side
 * @returns {EnhancementSide}
 */
export function readAreaSide(side) {
  return readSide(KIND_BY_LAYER.habitats, side)
}

/**
 * A hedgerow side as the hedgerow rules read it: the metric's hedgerow type
 * and the condition, trimmed. The habitat is null when
 * the rules do not recognise it (BMD-1046).
 *
 * @param {object | undefined} side
 * @returns {EnhancementSide}
 */
export function readHedgerowSide(side) {
  return readSide(KIND_BY_LAYER.hedgerows, side)
}

/**
 * A watercourse side as the watercourse rules read it: the metric's
 * watercourse type and the condition, trimmed. The
 * habitat is null when the rules do not recognise it (BMD-1047).
 *
 * @param {object | undefined} side
 * @returns {EnhancementSide}
 */
export function readWatercourseSide(side) {
  return readSide(KIND_BY_LAYER.watercourses, side)
}

/**
 * @typedef {object} EnhancementSide
 * @property {string | null} habitat the metric's label, null if unrecognised
 * @property {unknown} condition trimmed
 */

/**
 * One side of an enhancement the library checked. It recognised the habitat
 * and condition, so both are strings.
 *
 * @typedef {object} CheckedSide
 * @property {string} habitat the metric's label
 * @property {string} condition trimmed
 * @property {string} distinctiveness
 */

/**
 * @param {EnhancementSide} side a side the library recognised
 * @param {string} distinctiveness
 * @returns {CheckedSide}
 */
function checkedSide(side, distinctiveness) {
  return {
    habitat: side.habitat ?? '',
    condition: typeof side.condition === 'string' ? side.condition : '',
    distinctiveness
  }
}

/**
 * @typedef {object} FeatureEnhancementCheck
 * @property {string} rule one of ENHANCEMENT_RULE
 * @property {boolean} valid
 * @property {CheckedSide} baseline
 * @property {CheckedSide} proposed
 */

/**
 * Check a feature's enhancement against the rule for its baseline.
 *
 * @param {string} layer a post-intervention document key: habitats,
 *   hedgerows or watercourses
 * @param {{ baseline?: object, proposed?: object }} feature
 * @returns {FeatureEnhancementCheck | null} null when no rule can be checked:
 *   bad data (left to the checks that own it) and a baseline out of the rules'
 *   scope are both skipped
 */
export function checkFeatureEnhancement(layer, feature) {
  const layerKind = KIND_BY_LAYER[layer]
  if (!layerKind) {
    return null
  }
  const baseline = readSide(layerKind, feature?.baseline)
  const proposed = readSide(layerKind, feature?.proposed)
  const check = checkEnhancement(layerKind.kind, baseline, proposed)
  if (!check.checked) {
    return null
  }
  return {
    rule: check.rule,
    valid: check.valid,
    baseline: checkedSide(baseline, check.baselineDistinctiveness),
    proposed: checkedSide(proposed, check.proposedDistinctiveness)
  }
}

/**
 * Whether `proposed` is a valid enhancement of `baseline`, read as
 * checkFeatureEnhancement reads a feature, and the metric's enhancement time
 * to target between them. Offered as an edit form's choices (BMD-1045).
 *
 * @param {string} layer a post-intervention document key: habitats,
 *   hedgerows or watercourses
 * @param {{ baseline?: object, proposed?: object }} feature
 * @returns {{ valid: boolean, timeToTarget: unknown }} `valid: false` when no
 *   rule can be checked; timeToTarget is years, "30+", "Not Possible" or null
 */
export function enhancementTarget(layer, feature) {
  const layerKind = KIND_BY_LAYER[layer]
  if (!layerKind) {
    return { valid: false, timeToTarget: null }
  }
  const check = checkEnhancement(
    layerKind.kind,
    readSide(layerKind, feature?.baseline),
    readSide(layerKind, feature?.proposed)
  )
  return check.checked
    ? { valid: check.valid, timeToTarget: check.timeToTarget }
    : { valid: false, timeToTarget: null }
}

/**
 * @typedef {object} UnenhanceableFeatureBaseline
 * @property {string} rule one of bng-library's UNENHANCEABLE_BASELINE
 * @property {boolean} mvsOnly
 * @property {CheckedSide} baseline
 */

/**
 * The layers checked for a baseline that cannot be enhanced. Individual trees
 * are area habitats there (a Rural or Urban tree is a Medium habitat), though
 * the enhancement rules do not cover them.
 */
const BASELINE_KIND_BY_LAYER = Object.freeze({
  ...KIND_BY_LAYER,
  trees: { kind: ENHANCEMENT_KIND.area, habitatOf: areaHabitat }
})

/** The post-intervention layers checked for a baseline that cannot be enhanced. */
export const UNENHANCEABLE_BASELINE_LAYERS = Object.freeze(
  Object.keys(BASELINE_KIND_BY_LAYER)
)

/**
 * Whether a baseline is one the service cannot enhance at all (BMD-1182),
 * whatever it is enhanced into. The rules are bng-library's
 * (`unenhanceableBaseline`).
 *
 * @param {string} layer a post-intervention document key: habitats,
 *   hedgerows, watercourses or trees
 * @param {{ type?: unknown, broadType?: unknown, condition?: unknown } | undefined} side
 *   the baseline habitat: a post-intervention feature's `baseline` side, or a
 *   baseline document feature
 * @returns {UnenhanceableFeatureBaseline | null} null when the baseline can be
 *   enhanced, or its habitat is not one the metric knows (left to the checks
 *   that own it)
 */
export function checkBaselineEnhanceable(layer, side) {
  const layerKind = BASELINE_KIND_BY_LAYER[layer]
  if (!layerKind) {
    return null
  }
  const baseline = readSide(layerKind, side)
  const match = unenhanceableBaseline(layerKind.kind, baseline)
  if (!match) {
    return null
  }
  return {
    rule: match.rule,
    mvsOnly: match.mvsOnly,
    baseline: checkedSide(baseline, match.distinctiveness)
  }
}

/**
 * @typedef {object} ProposedSide
 * @property {string | null} habitat the metric's label, or the file's own
 *   habitat in the same form when the metric does not know it; null when
 *   there is none
 * @property {string | null} condition trimmed; null when there is none
 */

/**
 * A feature's proposed habitat and condition as a person reads them, for
 * showing next to a baseline that cannot be enhanced. Unlike the checks, it
 * keeps a value the metric does not know rather than dropping it.
 * @param {string} layer one of UNENHANCEABLE_BASELINE_LAYERS
 * @param {{ type?: unknown, broadType?: unknown, condition?: unknown } | undefined} side
 *   a post-intervention feature's `proposed` side
 * @returns {ProposedSide}
 */
export function describeProposedSide(layer, side) {
  const layerKind = BASELINE_KIND_BY_LAYER[layer]
  const { habitat, condition } = readSide(layerKind, side)
  return {
    habitat: habitat ?? fileHabitatLabel(layerKind, side),
    condition: textOrNull(condition)
  }
}

/**
 * The file's own habitat, read the way the metric's labels read: an area
 * habitat as "<broad> - <type>" when the file gives its broad habitat.
 * @param {{ kind: string }} layerKind
 * @param {{ type?: unknown, broadType?: unknown } | undefined} side
 * @returns {string | null}
 */
function fileHabitatLabel(layerKind, side) {
  const type = textOrNull(side?.type)
  const broadType = textOrNull(side?.broadType)
  if (type && broadType && layerKind.kind === ENHANCEMENT_KIND.area) {
    return `${broadType} - ${type}`
  }
  return type
}

/**
 * @param {unknown} value
 * @returns {string | null}
 */
function textOrNull(value) {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null
}
