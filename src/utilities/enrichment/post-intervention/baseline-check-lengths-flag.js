// The Check lengths orange flag (BMD-1244, FLAG11). It is saved against a
// baseline watercourse, but rests on the post-intervention watercourses
// linked to it, so it is worked out once both documents of an upload are
// built rather than with the baseline's own flags.
//
// A post-intervention edit cannot change a watercourse's length, retention
// category or parent, and the baseline cannot be edited once a
// post-intervention file is saved with it (BMD-1194), so the flag only
// changes when a file is imported. A baseline edit the backend still accepts
// works it out again for the edited watercourse, so the edit cannot drop it.

import {
  withCheckLengthsFlag,
  raisesCheckLengthsFlag
} from '../shared/orange-flags.js'
import {
  RETENTION_ENHANCED,
  RETENTION_RETAINED,
  resolveRetentionCategory
} from './retention-category.js'

function measuredMetres(feature) {
  return typeof feature.sizeMetres === 'number' &&
    Number.isFinite(feature.sizeMetres)
    ? feature.sizeMetres
    : 0
}

/**
 * The retained and enhanced length, in metres, linked to each baseline
 * watercourse: a Map keyed by the parent's featureId.
 *
 * @param {object[]} watercourses post-intervention watercourses
 * @returns {Map<string, { retainedMetres: number, enhancedMetres: number }>}
 */
function linkedLengthsByParent(watercourses) {
  const lengths = new Map()
  for (const feature of watercourses) {
    const category = resolveRetentionCategory(feature)
    if (
      !feature?.parentFeatureId ||
      (category !== RETENTION_RETAINED && category !== RETENTION_ENHANCED)
    ) {
      continue
    }
    const totals = lengths.get(feature.parentFeatureId) ?? {
      retainedMetres: 0,
      enhancedMetres: 0
    }
    const key =
      category === RETENTION_RETAINED ? 'retainedMetres' : 'enhancedMetres'
    totals[key] += measuredMetres(feature)
    lengths.set(feature.parentFeatureId, totals)
  }
  return lengths
}

function raisesForWatercourse(watercourse, linked) {
  const lengths = linked.get(watercourse.featureId)
  return (
    lengths !== undefined &&
    raisesCheckLengthsFlag({
      baselineMetres: watercourse.sizeMetres,
      ...lengths
    })
  )
}

/**
 * One baseline watercourse's flags with FLAG11 set or cleared from the
 * post-intervention watercourses linked to it.
 *
 * @param {{ featureId?: string, sizeMetres?: number, orangeFlags?: string[] }} watercourse
 * @param {object | undefined} postInterventionDocument
 * @returns {string[]}
 */
export function baselineWatercourseFlagsWithCheckLengths(
  watercourse,
  postInterventionDocument
) {
  const linked = linkedLengthsByParent(
    postInterventionDocument?.watercourses ?? []
  )
  return withCheckLengthsFlag(
    watercourse.orangeFlags,
    raisesForWatercourse(watercourse, linked)
  )
}

/**
 * Set or clear FLAG11 on every baseline watercourse, from the
 * post-intervention watercourses saved with it. Changes the baseline
 * document in place.
 *
 * @param {object | undefined} baselineDocument
 * @param {object | undefined} postInterventionDocument linked to it
 */
export function applyBaselineCheckLengthsFlags(
  baselineDocument,
  postInterventionDocument
) {
  const baselineWatercourses = baselineDocument?.watercourses
  if (!Array.isArray(baselineWatercourses)) {
    return
  }
  const linked = linkedLengthsByParent(
    postInterventionDocument?.watercourses ?? []
  )
  for (const watercourse of baselineWatercourses) {
    watercourse.orangeFlags = withCheckLengthsFlag(
      watercourse.orangeFlags,
      raisesForWatercourse(watercourse, linked)
    )
  }
}
