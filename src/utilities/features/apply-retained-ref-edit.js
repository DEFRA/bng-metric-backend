// Rename a Retained post-intervention habitat (BMD-1180). Pure — does no I/O.
// The route wraps the result in its transaction and writes it back.
//
// The row's baseline parent is named by `parentFeatureId` (BMD-1083), never by
// its ref: refs are labels, not the join, so the row is renamed alone and the
// baseline keeps its own reference (BMD-1086). A rename may repeat a
// reference another habitat carries (BMD-1180 AC7).

import { cleanHabitatRef } from '../../validation/geopackage/habitat-ref-check.js'
import {
  RETENTION_RETAINED,
  resolveRetentionCategory
} from '../enrichment/post-intervention/retention-category.js'
import {
  addPostInterventionNetUnitChanges,
  summarizeFeatureSetUnitsTotals
} from './feature-set-units.js'
import { findFeature } from './find-feature.js'

const RETAINED_REF_RESULT = Object.freeze({
  OK: 'ok',
  FEATURE_NOT_FOUND: 'featureNotFound',
  NOT_RETAINED: 'notRetained'
})

/**
 * The layers whose Retained rows have an editable reference (BMD-1180), trees
 * among them.
 */
const EDITABLE_LAYERS = new Set([
  'habitats',
  'trees',
  'hedgerows',
  'watercourses'
])

function replaceAt(features, index, feature) {
  const updated = features.slice()
  updated[index] = feature
  return updated
}

/**
 * Rename the row. Its unit totals are recomputed rather than handed back as
 * stored, as a post-intervention edit refreshes them: a document saved before
 * the tree totals existed would not pass the write's schema check.
 */
function renameRowOnly(project, found, ref) {
  const { postIntervention } = project
  const layer = found.key
  const index = postIntervention[layer].findIndex(
    (row) => row?.featureId === found.feature.featureId
  )
  const feature = { ...found.feature, ref }
  const updated = {
    ...postIntervention,
    [layer]: replaceAt(postIntervention[layer], index, feature)
  }
  summarizeFeatureSetUnitsTotals(updated)
  addPostInterventionNetUnitChanges(updated, project.baseline?.units)
  return {
    status: RETAINED_REF_RESULT.OK,
    type: found.type,
    documentKey: 'postIntervention',
    layer,
    index,
    feature,
    unitsTotals: updated.units,
    postIntervention: null,
    postInterventionFeature: feature
  }
}

/**
 * Rename the Retained post-intervention habitat `featureId`.
 *
 * The result says which document's feature to write (`documentKey`, `layer`,
 * `index`, `feature`, `unitsTotals`) — the same pieces an edit hands to
 * setProjectFeature, with no re-derived post-intervention document.
 * `postInterventionFeature` is the edited row as it now stands, for the
 * response.
 *
 * @param {object} project full row.project JSONB
 * @param {{ featureId: string, ref: string }} params
 *   `ref` has already been checked by the route: not blank, valid UTF-8. It is
 *   stored trimmed and cut to the length limit, as an import stores it
 *   (BMD-1058).
 * @returns {
 *   { status: 'ok', type: string, documentKey: 'baseline' | 'postIntervention', layer: string, index: number, feature: object, unitsTotals: object, postIntervention: object | null, postInterventionFeature: object } |
 *   { status: 'featureNotFound' } |
 *   { status: 'notRetained', type: string }
 * }
 */
function applyRetainedRefEdit(project, { featureId, ref }) {
  const found = findFeature(project?.postIntervention, featureId)
  if (!found) {
    return { status: RETAINED_REF_RESULT.FEATURE_NOT_FOUND }
  }
  if (
    !EDITABLE_LAYERS.has(found.key) ||
    resolveRetentionCategory(found.feature) !== RETENTION_RETAINED
  ) {
    return { status: RETAINED_REF_RESULT.NOT_RETAINED, type: found.type }
  }
  return renameRowOnly(project, found, cleanHabitatRef(ref))
}

export { applyRetainedRefEdit, RETAINED_REF_RESULT }
