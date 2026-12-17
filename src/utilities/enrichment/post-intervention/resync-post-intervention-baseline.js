// Re-derive the post-intervention document after the baseline it was measured
// against has been edited.
//
// The post-intervention document carries its own copy of the baseline: every
// feature's `baseline` sub-object holds that row's Baseline * GeoPackage
// columns, and nothing re-reads it once imported. Editing a baseline feature
// therefore used to leave two disagreeing copies of the same parcel, and every
// figure computed from the post-intervention side kept quoting the old one —
// per-feature units, the unit totals, the net unit changes, and the area
// trading-rules figures the Met / Not-met verdict is derived from.
//
// A baseline *re-upload* has never had this problem: setProjectBaseline drops
// the whole postIntervention subtree in the same statement. An edit is the
// path that leaves the two documents to diverge, so it is the path that
// re-derives.
//
// Each post-intervention row names its baseline parent by `parentFeatureId`
// (BMD-1083), so it re-syncs from that parent and nothing else: refs are
// labels, not the join, so a row with no parent re-syncs from nothing, and a
// baseline rename leaves its rows' refs alone. Kept trees then take their
// parent's identity again, priced as one tree each (tree-lineage.js).

import { enforceRequiredAttributeCompleteness } from '../shared/required-attribute-completeness.js'
import { normaliseRef } from '../../../validation/geopackage/carry-forward-feature-ids.js'
import { NO_OP_LOGGER } from '../shared/enrich-units-shared.js'
import {
  RETAINED_AREA_PROPOSED_FIELDS,
  RETAINED_HEDGEROW_PROPOSED_FIELDS,
  RETAINED_TREE_PROPOSED_FIELDS,
  RETAINED_WATERCOURSE_PROPOSED_FIELDS
} from './copy-retained-proposed-from-baseline.js'
import { enrichPostInterventionDocumentWithUnits } from './enrich-post-intervention-units.js'
import {
  applyLineageOutcomes,
  restoreUploadedWatercourseAdvance
} from './lineage-outcomes.js'
import { postInterventionEnrichOptions } from './post-intervention-enrich-options.js'
import {
  RETENTION_CREATED,
  RETENTION_ENHANCED,
  RETENTION_RETAINED,
  resolveRetentionCategory
} from './retention-category.js'

const LOG_PREFIX = 'resyncPostInterventionBaseline: '

const STRATEGIC_SIGNIFICANCE_FIELD = 'strategicSignificance'

/**
 * An Enhanced tree's Urban or Rural setting: its habitat type and the file's
 * value it was read from. One still in its baseline tree's old setting has not
 * switched (BMD-1243), so it moves with the baseline tree, as a Retained
 * tree's whole identity does; one switched to the other setting keeps it.
 */
const ENHANCED_TREE_TRACKED_FIELDS = new Set(['type', 'ruralOrUrban'])

/**
 * The fields that say *what a feature is*, as opposed to the scores enrichment
 * derives from them. This is the same set the retained-proposed copy uses, and
 * deliberately shares its lists: a column that identifies a habitat on one side
 * identifies it on the other, so a new one is added in a single place.
 *
 * A baseline tree is editable, but only its condition, Urban or Rural
 * setting, reference and comment: the size class and count are read-only, so
 * the identity fields an edit can move are the condition and the setting,
 * which the re-derive carries across like any other.
 */
const IDENTITY_FIELDS_BY_LAYER = Object.freeze({
  habitats: RETAINED_AREA_PROPOSED_FIELDS,
  verticalHabitats: RETAINED_AREA_PROPOSED_FIELDS,
  trees: RETAINED_TREE_PROPOSED_FIELDS,
  hedgerows: RETAINED_HEDGEROW_PROPOSED_FIELDS,
  watercourses: RETAINED_WATERCOURSE_PROPOSED_FIELDS
})

/**
 * Index a document layer by featureId, so a row's parent can be found.
 *
 * @param {object[] | undefined} features
 * @returns {Map<string, object>}
 */
function buildFeatureById(features) {
  const byId = new Map()
  if (!Array.isArray(features)) {
    return byId
  }
  for (const feature of features) {
    if (feature?.featureId) {
      byId.set(feature.featureId, feature)
    }
  }
  return byId
}

/**
 * Move one identity field from the baseline document onto a post-intervention
 * feature's baseline sub-object.
 *
 * A Retained feature's proposed identity is a copy of its baseline, made at
 * extract time by copyRetainedProposedFromBaseline when the Proposed columns
 * were blank. A proposed value that still equals the one being replaced is that
 * copy, so it moves too; one that had already diverged came from the GeoPackage
 * and is left exactly as imported.
 *
 * Strategic significance is never copied. A baseline edit cannot change it, so
 * copying it could only carry a value saved before BMD-1086 (the file's, such
 * as High) onto a row saved since, whose baseline side is Low.
 *
 * @param {object} feature post-intervention feature, mutated
 * @param {object} source matching baseline feature
 * @param {string} field
 * @param {boolean} proposedTracksBaseline
 * @returns {boolean} whether anything changed
 */
function syncIdentityField(feature, source, field, proposedTracksBaseline) {
  if (field === STRATEGIC_SIGNIFICANCE_FIELD || !Object.hasOwn(source, field)) {
    return false
  }
  const previous = feature.baseline[field]
  const next = source[field]
  if (previous === next) {
    return false
  }
  feature.baseline[field] = next
  if (proposedTracksBaseline && feature.proposed?.[field] === previous) {
    feature.proposed[field] = next
  }
  return true
}

/**
 * @param {object} feature post-intervention feature, mutated
 * @param {object} source matching baseline feature
 * @param {readonly string[]} fields
 * @param {string} layer the document layer the feature is in
 * @returns {boolean} whether anything changed
 */
function syncFeatureIdentity(feature, source, fields, layer) {
  if (!feature.baseline) {
    return false
  }
  const tracks = proposedTracksBaselineField(feature, layer)
  let changed = false
  for (const field of fields) {
    changed =
      syncIdentityField(feature, source, field, tracks(field)) || changed
  }
  return changed
}

/**
 * Which of a feature's proposed identity fields move with its baseline side:
 * all of a Retained feature's, and an Enhanced tree's setting.
 *
 * @param {object} feature
 * @param {string} layer
 * @returns {(field: string) => boolean}
 */
function proposedTracksBaselineField(feature, layer) {
  const retention = resolveRetentionCategory(feature)
  if (retention === RETENTION_RETAINED) {
    return () => true
  }
  if (retention === RETENTION_ENHANCED && layer === 'trees') {
    return (field) => ENHANCED_TREE_TRACKED_FIELDS.has(field)
  }
  return () => false
}

/**
 * Say that a row's parent could not be found.
 *
 * A Created feature is new habitat: having no baseline counterpart is its
 * normal state, so it is not worth a log line. A Retained or Enhanced one
 * describes a baseline feature that should be findable.
 *
 * @param {object} feature
 * @param {{ layer: string, logger: { warn: (msg: string) => void } }} context
 */
function warnUnresolved(feature, { layer, logger }) {
  if (resolveRetentionCategory(feature) === RETENTION_CREATED) {
    return
  }
  logger.warn(
    `${LOG_PREFIX}${layer} featureId ${feature?.featureId ?? 'unknown'}: the baseline holds no parent for row "${normaliseRef(feature?.ref) ?? ''}", baseline values left as imported`
  )
}

// The Enhanced features whose own page can rename them: a tree (BMD-1172), an
// area habitat (BMD-1045) and a hedgerow (BMD-1046).
const ENHANCED_OWN_PAGE_LAYERS = new Set(['trees', 'habitats', 'hedgerows'])

/**
 * Whether a post-intervention row's own edit page renames it: a Created
 * feature's, and an Enhanced individual tree's, area habitat's or hedgerow's. A Retained row is renamed
 * through its baseline parcel instead (apply-retained-ref-edit.js).
 *
 * @param {object} feature
 * @param {string} layer its post-intervention document key
 * @returns {boolean}
 */
function isRenamedOnItsOwnPage(feature, layer) {
  const retention = resolveRetentionCategory(feature)
  return (
    retention === RETENTION_CREATED ||
    (retention === RETENTION_ENHANCED && ENHANCED_OWN_PAGE_LAYERS.has(layer))
  )
}

/**
 * Record that a Created row, or an Enhanced tree, area habitat or hedgerow,
 * was renamed on its own page. Its parent is the one its file named, kept as
 * `parentFeatureId` whatever its ref (BMD-1083), so only the rename is
 * recorded.
 */
export function markReferenceEdited(existing, updated, { documentKey, layer }) {
  const ownPageEdit =
    documentKey === 'postIntervention' &&
    ['habitats', 'trees', 'hedgerows', 'watercourses'].includes(layer)
  if (
    !ownPageEdit ||
    !isRenamedOnItsOwnPage(existing, layer) ||
    updated.ref === existing.ref
  ) {
    return
  }
  updated.referenceEdited = true
}

/**
 * The baseline feature a row names by `parentFeatureId`, or null.
 *
 * @param {object} feature
 * @param {Map<string, object>} byId
 * @returns {object | null}
 */
function parentOf(feature, byId) {
  return byId.get(feature.parentFeatureId) ?? null
}

/**
 * The baseline feature a post-intervention row is linked to by the parent
 * its file named (BMD-1083), as the re-derive links it — used to read a
 * Retained habitat's baseline comment (BMD-1187).
 *
 * @param {object} feature post-intervention feature
 * @param {string} layer document layer: habitats, verticalHabitats, trees, hedgerows or watercourses
 * @param {object | undefined} baseline the project's baseline document, or at
 *   least its `layer`
 * @returns {object | null}
 */
export function linkedBaselineFeature(feature, layer, baseline) {
  return parentOf(feature, buildFeatureById(baseline?.[layer]))
}

/**
 * @param {object[]} features post-intervention features for one layer, mutated
 * @param {{ byId: Map<string, object>, fields: readonly string[] }} index
 * @param {{ layer: string, logger: object }} context
 * @returns {number} how many features changed
 */
function resyncLayer(features, { byId, fields }, { layer, logger }) {
  let changed = 0
  for (const feature of features) {
    const source = parentOf(feature, byId)
    if (!source) {
      warnUnresolved(feature, { layer, logger })
      continue
    }
    if (syncFeatureIdentity(feature, source, fields, layer)) {
      changed += 1
    }
  }
  return changed
}

/**
 * Bring every post-intervention feature's `baseline` sub-object back into step
 * with the project's baseline document. Mutates `postInterventionDocument`.
 *
 * Walks every feature rather than only the one just edited, so a row left
 * behind by an earlier edit is brought back into step by the next one.
 *
 * @param {object} postInterventionDocument
 * @param {object} documents
 * @param {object} [documents.baseline] the baseline as it now stands
 * @param {{ warn: (msg: string) => void }} [logger]
 * @returns {number} how many features changed
 */
export function resyncPostInterventionBaselineSide(
  postInterventionDocument,
  { baseline },
  logger = NO_OP_LOGGER
) {
  let changed = 0
  for (const [layer, fields] of Object.entries(IDENTITY_FIELDS_BY_LAYER)) {
    const features = postInterventionDocument?.[layer]
    if (!Array.isArray(features) || features.length === 0) {
      continue
    }
    changed += resyncLayer(
      features,
      { byId: buildFeatureById(baseline?.[layer]), fields },
      { layer, logger }
    )
  }
  return changed
}

/**
 * Produce the post-intervention document this project would have if its
 * post-intervention GeoPackage were uploaded again against the supplied
 * baseline: the baseline sub-objects re-synced, its lineage outcomes worked
 * out again against it, then every derived figure recomputed through the same
 * enrichment the upload runs.
 *
 * Returns a new document — the caller's stored one is not mutated — or null
 * when the project has no post-intervention document to re-derive.
 *
 * The enrichment loops every feature through the engine, the same inline pass
 * an upload performs (see the perf evidence in save-upload-for-project.js). An
 * edit already holds the project row lock while it runs, and the whole document
 * is rewritten rather than patched, so this is proportionate to an edit, not to
 * a page render.
 *
 * @param {object | null | undefined} postInterventionDocument as stored
 * @param {object} documents
 * @param {object} documents.baseline the baseline as it now stands
 * @param {{ warn: (msg: string) => void }} [logger]
 * @returns {object | null}
 */
export function rederivePostInterventionFromBaseline(
  postInterventionDocument,
  { baseline },
  logger = NO_OP_LOGGER
) {
  if (!postInterventionDocument) {
    return null
  }
  const rederived = structuredClone(postInterventionDocument)
  resyncPostInterventionBaselineSide(rederived, { baseline }, logger)
  // What each parent loses depends on its type and size, and whether a
  // watercourse is an encroachment-only change on its condition and
  // encroachment, so both are worked out again before the re-pricing reads
  // the advance (BMD-1083). The check starts from the advance the user
  // uploaded, so an advance an earlier edit nulled comes back once the
  // baseline allows it again.
  restoreUploadedWatercourseAdvance(rederived)
  applyLineageOutcomes(rederived, baseline, logger)
  enrichPostInterventionDocumentWithUnits(
    rederived,
    logger,
    postInterventionEnrichOptions(baseline)
  )
  enforceRequiredAttributeCompleteness(rederived, true)
  return rederived
}
