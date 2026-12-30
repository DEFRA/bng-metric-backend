// The standard difficulty of a feature priced before pricing stored one.
//
// A created or enhanced feature is priced on its applied difficulty
// (`proposed.difficulty`), which an advance can lower, and pricing stores its
// standard difficulty beside it (`proposed.standardDifficulty`): the band the
// difficulty reference data holds for its intervention. A feature priced
// before that has only the applied band. Its standard band is a lookup on its
// habitat type and intervention, so a read fills it in rather than the feature
// being priced again, which would change nothing else. The read does not write
// it back; the feature's next pricing stores it.

import {
  getHedgerowStandardDifficultyLabel,
  getStandardDifficultyLabel,
  getWatercourseStandardDifficultyLabel
} from 'bng-library/metric'

import { engineHabitatTypeCandidates } from '../enrichment/shared/engine-helpers.js'
import {
  RETENTION_CREATED,
  RETENTION_ENHANCED,
  resolveRetentionCategory
} from '../enrichment/post-intervention/retention-category.js'

const INTERVENTION_BY_RETENTION_CATEGORY = Object.freeze({
  [RETENTION_CREATED]: 'Creation',
  [RETENTION_ENHANCED]: 'Enhancement'
})

/**
 * The lookup's band, or null when the reference data has none for it: a type
 * the engine does not recognise cannot have been priced, so it has no
 * standard band to show either.
 *
 * It catches every error, not only BaselineLookupError, because this runs on
 * a read: a habitat the engine knows but holds no difficulty row for (Coastal
 * lagoons) throws a plain Error, and a stored document naming one must still
 * be readable, with the band left blank.
 *
 * @param {() => string} lookup
 * @returns {string | null}
 */
function bandOrNull(lookup) {
  try {
    return lookup()
  } catch {
    return null
  }
}

/** Area habitats are named as pricing names them, with or without the broad habitat. */
function areaStandardDifficulty(proposed, intervention) {
  for (const type of engineHabitatTypeCandidates(proposed)) {
    const band = bandOrNull(() =>
      getStandardDifficultyLabel(type, intervention)
    )
    if (band) {
      return band
    }
  }
  return null
}

function hedgerowStandardDifficulty(proposed, intervention) {
  return bandOrNull(() =>
    getHedgerowStandardDifficultyLabel(proposed.type, intervention)
  )
}

function watercourseStandardDifficulty(proposed, intervention) {
  return bandOrNull(() =>
    getWatercourseStandardDifficultyLabel(proposed.type, intervention)
  )
}

/** Trees and vertical habitats are priced as area habitats. */
const STANDARD_DIFFICULTY_BY_LAYER = Object.freeze({
  habitats: areaStandardDifficulty,
  trees: areaStandardDifficulty,
  verticalHabitats: areaStandardDifficulty,
  hedgerows: hedgerowStandardDifficulty,
  watercourses: watercourseStandardDifficulty
})

/**
 * True for a priced feature with no standard difficulty stored.
 *
 * @param {object} feature
 * @returns {boolean}
 */
function lacksStandardDifficulty(feature) {
  const proposed = feature?.proposed
  return (
    proposed != null &&
    proposed.standardDifficulty == null &&
    typeof proposed.difficulty === 'string' &&
    proposed.difficulty !== ''
  )
}

/**
 * The feature with `proposed.standardDifficulty` filled in when it was priced
 * before pricing stored it, otherwise the feature itself, unchanged.
 *
 * @param {object} feature a post-intervention feature
 * @param {string} layer its layer key, e.g. `habitats` or `hedgerows`
 * @returns {object}
 */
export function withStandardDifficulty(feature, layer) {
  if (!lacksStandardDifficulty(feature)) {
    return feature
  }
  const intervention =
    INTERVENTION_BY_RETENTION_CATEGORY[resolveRetentionCategory(feature)]
  const lookup = STANDARD_DIFFICULTY_BY_LAYER[layer]
  if (!intervention || !lookup) {
    return feature
  }
  const standardDifficulty = lookup(feature.proposed, intervention)
  if (!standardDifficulty) {
    return feature
  }
  return { ...feature, proposed: { ...feature.proposed, standardDifficulty } }
}

/**
 * A post-intervention document with each of its features passed through
 * {@link withStandardDifficulty}.
 *
 * @param {object | null | undefined} document
 * @returns {object | null | undefined}
 */
export function postInterventionWithStandardDifficulty(document) {
  if (!document || typeof document !== 'object') {
    return document
  }
  const filled = { ...document }
  for (const layer of Object.keys(STANDARD_DIFFICULTY_BY_LAYER)) {
    if (Array.isArray(document[layer])) {
      filled[layer] = document[layer].map((feature) =>
        withStandardDifficulty(feature, layer)
      )
    }
  }
  return filled
}
