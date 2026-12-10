import {
  RETENTION_CREATED,
  RETENTION_ENHANCED,
  RETENTION_RETAINED,
  resolveRetentionCategory
} from './retention-category.js'
import {
  LENGTH_TOLERANCE_METRES,
  createdInOwnTypeMetres,
  isSameHabitatType,
  watercourseChange
} from '../../../validation/geopackage/service-template/lineage/habitat-change.js'
import { MIN_PARCEL_AREA_SQ_M } from '../../../validation/geopackage/geometry-constants.js'
import {
  buildAdvanceDelayFields,
  isBlankTiming
} from '../../../validation/geopackage/post-intervention/extract-post-intervention-sub-objects.js'
import {
  PROPOSED_PROP_KEYS,
  pickProp
} from '../../../validation/geopackage/properties.js'
import {
  alignTreesWithParents,
  refreshTreeHabitatSizes
} from './tree-lineage.js'

/**
 * What a BNG Service template upload's post-intervention habitats do to their
 * baseline parents, worked out on the saved documents once each feature has
 * its parent's `featureId` (service-template/lineage/link-parents.js) and before it is priced
 * (BMD-1083). The file's checks (service-template/lineage/lineage-rules.js) have already refused one
 * that breaks the Metric's lineage rules. They are worked out again when an
 * edit changes what they depend on: a baseline edit re-derives the
 * post-intervention document (resync-post-intervention-baseline.js), and a
 * post-intervention edit, which can change a habitat's type but not a
 * watercourse, refreshes `lostHabitats` (apply-feature-update.js).
 *
 * - Only a Retained or Enhanced child carries its parent forward, so a parent
 *   is lost by its size less theirs. A Created child, linked or not, is a
 *   creation at its own size and condition: its copied Baseline Length is not
 *   retained length.
 * - A Retained or Enhanced tree keeps its parent's size class, type and
 *   setting (tree-lineage.js), priced for its own Count, so a baseline tree
 *   is lost by its Count less theirs: one with no child at all is lost in
 *   full.
 * - A Created row of its parent's own habitat type, a tree's in its Urban or
 *   Rural setting, means its parent is lost and re-created, not removed: a
 *   habitat that gets worse is recorded so (guide, "Habitat retention"), and
 *   so is one replaced in kind, as a tree planted in a felled tree's place.
 * - A watercourse created 10 or more years in advance is what the guide
 *   allows only for an encroachment-only change. On any other Created
 *   watercourse linked to a parent the advance is set to null, so the row is
 *   saved Incomplete for the user to correct. Its length is that of the
 *   parent's same-type Created children together, as the file's check
 *   measures it, so a watercourse drawn in pieces is not shorter for that
 *   alone.
 */

/** The layers whose parents are tracked, with the size each is measured by. */
const LAYERS = Object.freeze({
  habitats: 'sizeSquareMetres',
  verticalHabitats: 'sizeSquareMetres',
  trees: 'sizeSquareMetres',
  hedgerows: 'sizeMetres',
  watercourses: 'sizeMetres'
})

/**
 * Below this an area's loss is a sliver, not a habitat lost: the area the
 * service refuses as too small to be a parcel at all, a digitising artefact
 * rather than a habitat anyone intended to record. Retained and Enhanced
 * children drawn by hand rather than cut from their parent fall short of it
 * by slivers like this.
 */
const AREA_TOLERANCE_SQUARE_METRES = MIN_PARCEL_AREA_SQ_M

const TOLERANCE = Object.freeze({
  sizeSquareMetres: AREA_TOLERANCE_SQUARE_METRES,
  sizeMetres: LENGTH_TOLERANCE_METRES
})

/** The advance, in years, that the guide allows only for more encroachment. */
export const ENCROACHMENT_ONLY_ADVANCE_YEARS = 10

export const LOST_OUTCOME = Object.freeze({
  /** No post-intervention habitat names the parent. */
  removed: 'removed',
  /** A Created child of the parent's own type: it is lost and re-created. */
  lostAndRecreated: 'lostAndRecreated',
  /** Lost, in full or in part, to creations of another type or to nothing. */
  lost: 'lost'
})

const CONTINUING = new Set([RETENTION_RETAINED, RETENTION_ENHANCED])

const sizeOf = (feature, field) =>
  Number.isFinite(feature?.[field]) ? feature[field] : 0

/** Each layer's post-intervention features, by the parent they are linked to. */
function childrenByParent(features) {
  const children = new Map()
  for (const feature of features ?? []) {
    const parentId = feature.parentFeatureId
    if (parentId) {
      if (!children.has(parentId)) {
        children.set(parentId, [])
      }
      children.get(parentId).push(feature)
    }
  }
  return children
}

/**
 * A Created child of its parent's own habitat type, which re-creates it: on
 * every layer alike, a tree's type being its Urban or Rural setting. It
 * records what the file does, not whether the habitat got worse.
 */
const isRecreation = (parent, child) =>
  resolveRetentionCategory(child) === RETENTION_CREATED &&
  isSameHabitatType(parent, child.proposed ?? {})

/** How a parent with these children is lost, if it is. */
function lostOutcome(children, recreated) {
  if (children.length === 0) {
    return LOST_OUTCOME.removed
  }
  return recreated.length > 0
    ? LOST_OUTCOME.lostAndRecreated
    : LOST_OUTCOME.lost
}

/** A tree point is one tree, lost whole or kept whole. */
const TREES_PER_POINT = 1

/**
 * Whether a parent with children keeps all of itself. A tree is one tree, so
 * it is kept by a Retained or Enhanced child, not by its area: a tree with no
 * recognised size class has none, and is lost all the same when felled.
 */
function keptWhole(layer, continuing, lostSize, sizeField) {
  return layer === 'trees'
    ? continuing.length > 0
    : lostSize <= TOLERANCE[sizeField]
}

/** The field of a lost habitat entry that holds its lost size. */
const lostSizeField = (sizeField) =>
  sizeField === 'sizeMetres' ? 'lostSizeMetres' : 'lostSizeSquareMetres'

/** A parent's loss, or null when its Retained and Enhanced children keep it. */
function lostParent(layer, parent, children, sizeField) {
  const continuing = children.filter((child) =>
    CONTINUING.has(resolveRetentionCategory(child))
  )
  const kept = continuing.reduce(
    (sum, child) => sum + sizeOf(child, sizeField),
    0
  )
  const lostSize = Math.max(0, sizeOf(parent, sizeField) - kept)
  const recreated = children.filter((child) => isRecreation(parent, child))
  if (
    children.length > 0 &&
    keptWhole(layer, continuing, lostSize, sizeField)
  ) {
    return null
  }
  return {
    layer,
    featureId: parent.featureId,
    ref: parent.ref ?? null,
    type: parent.type ?? null,
    outcome: lostOutcome(children, recreated),
    [lostSizeField(sizeField)]: lostSize,
    ...(layer === 'trees' && { lostTreeCount: TREES_PER_POINT }),
    recreatedAs: recreated.map((child) => child.featureId)
  }
}

/**
 * The baseline habitats a template upload loses, in full or in part, each
 * with how it is lost. Hedgerows and watercourses give their lost length in
 * metres, area and vertical area habitats their lost area in square metres.
 * Trees give their lost area in square metres and the number of trees lost.
 *
 * @param {object} postIntervention the post-intervention document, linked
 * @param {object} baseline the baseline document saved with it
 * @returns {Array<object>}
 */
export function lostBaselineHabitats(postIntervention, baseline) {
  const lost = []
  for (const [layer, sizeField] of Object.entries(LAYERS)) {
    const children = childrenByParent(postIntervention[layer])
    for (const parent of baseline?.[layer] ?? []) {
      const entry = lostParent(
        layer,
        parent,
        children.get(parent.featureId) ?? [],
        sizeField
      )
      if (entry) {
        lost.push(entry)
      }
    }
  }
  return lost
}

/**
 * A part of a baseline parent: its size, and the parent's baseline units in
 * proportion to it, as the Metric works out a baseline habitat's units
 * retained, enhanced and lost. The units are null when the parent has no
 * units, or no size to share them by.
 */
function shareOf(parent, size, sizeField) {
  const parentSize = sizeOf(parent, sizeField)
  const units =
    Number.isFinite(parent.units) && parentSize > 0
      ? parent.units * (size / parentSize)
      : null
  return { [sizeField]: size, units }
}

const totalSize = (features, sizeField) =>
  features.reduce((sum, feature) => sum + sizeOf(feature, sizeField), 0)

/**
 * The share of a parent kept whole that is Retained rather than Enhanced: by
 * its children's sizes, or by their number when none has a size, as a tree
 * kept by a point with no recognised size class.
 */
function retainedShareOf(retained, continuing, sizeField) {
  const kept = totalSize(continuing, sizeField)
  return kept > 0
    ? totalSize(retained, sizeField) / kept
    : retained.length / continuing.length
}

/**
 * What one baseline parent keeps, has enhanced and loses. The three always
 * add up to the parent's size and units, as on the Metric's baseline sheet.
 */
function parentOutcome(layer, parent, children, sizeField) {
  const continuing = children.filter((child) =>
    CONTINUING.has(resolveRetentionCategory(child))
  )
  const retained = continuing.filter(
    (child) => resolveRetentionCategory(child) === RETENTION_RETAINED
  )
  const outcome = (retainedSize, enhancedSize, lostSize) => ({
    layer,
    featureId: parent.featureId,
    retained: shareOf(parent, retainedSize, sizeField),
    enhanced: shareOf(parent, enhancedSize, sizeField),
    lost: shareOf(parent, lostSize, sizeField)
  })
  // Lost as lostBaselineHabitats records it, so the two always agree. A
  // parent it records as lost is kept by less than its size.
  const lost = lostParent(layer, parent, children, sizeField)
  if (lost || continuing.length === 0) {
    const retainedSize = totalSize(retained, sizeField)
    const keptSize = totalSize(continuing, sizeField)
    return outcome(
      retainedSize,
      keptSize - retainedSize,
      lost?.[lostSizeField(sizeField)] ?? sizeOf(parent, sizeField) - keptSize
    )
  }
  // Kept whole: but for a sliver, or by children drawn larger than it, as an
  // Enhanced watercourse re-meandered. Its Retained and Enhanced children
  // share all of it, in proportion, and it loses nothing.
  const parentSize = sizeOf(parent, sizeField)
  const retainedShare = retainedShareOf(retained, continuing, sizeField)
  return outcome(
    parentSize * retainedShare,
    parentSize * (1 - retainedShare),
    0
  )
}

/**
 * What a template upload does to each of its baseline habitats (BMD-1206):
 * the size and baseline units it keeps through its Retained post-intervention
 * habitats, the size and units they Enhance, and the size and units it loses,
 * which is its size less the other two. A habitat kept whole, but for a
 * sliver or by children drawn larger than it, loses nothing, and its Retained
 * and Enhanced children share all of it in proportion: the three always add
 * up to its size and units. Hedgerows and watercourses are
 * measured in metres; area habitats, vertical area habitats and trees in
 * square metres.
 *
 * @param {object} postIntervention the post-intervention document, linked
 * @param {object} baseline the baseline document saved with it, priced
 * @returns {Array<object>} one entry for each baseline habitat
 */
export function baselineHabitatOutcomes(postIntervention, baseline) {
  const outcomes = []
  for (const [layer, sizeField] of Object.entries(LAYERS)) {
    const children = childrenByParent(postIntervention[layer])
    for (const parent of baseline?.[layer] ?? []) {
      outcomes.push(
        parentOutcome(
          layer,
          parent,
          children.get(parent.featureId) ?? [],
          sizeField
        )
      )
    }
  }
  return outcomes
}

/**
 * Null the advance of each Created watercourse linked to a parent that is
 * created 10 or more years in advance without being an encroachment-only
 * change, so it is saved Incomplete. Returns the features changed.
 *
 * Only a linked creation, by design. A Created watercourse linked to a parent
 * is an intervention on that watercourse, recorded as its loss and a
 * creation, and the guide allows 10 or more years in advance there only "if
 * there are increases in encroachment with no other impacts" (watercourse
 * interventions). A change of River Type is another impact, so a linked
 * creation of another type loses its advance too. An unlinked creation, a
 * new length with no associated loss, is no intervention on a baseline
 * watercourse, so this rule does not reach it.
 *
 * @param {object} postIntervention the post-intervention document, linked
 * @param {object} baseline the baseline document saved with it
 * @returns {object[]}
 */
export function nullDisallowedWatercourseAdvance(postIntervention, baseline) {
  const parents = new Map(
    (baseline?.watercourses ?? []).map((parent) => [parent.featureId, parent])
  )
  const created = (postIntervention.watercourses ?? []).filter(
    (feature) =>
      parents.has(feature.parentFeatureId) &&
      resolveRetentionCategory(feature) === RETENTION_CREATED
  )
  // Each parent's same-type Created length, worked out once and shared by
  // its pieces: a parent may have thousands of them.
  const createdMetresByParent = new Map(
    [...Map.groupBy(created, (feature) => feature.parentFeatureId)].map(
      ([parentId, pieces]) => [
        parentId,
        createdInOwnTypeMetres(
          parents.get(parentId),
          pieces.map((piece) => ({
            side: piece.proposed,
            lengthMetres: piece.sizeMetres
          }))
        )
      ]
    )
  )
  const changed = []
  for (const feature of created) {
    const advance = feature.proposed?.advanceYears
    // No advance, or one the guide allows for any change.
    if (
      !Number.isFinite(advance) ||
      advance < ENCROACHMENT_ONLY_ADVANCE_YEARS
    ) {
      continue
    }
    const parent = parents.get(feature.parentFeatureId)
    const change = watercourseChange(
      { side: parent, lengthMetres: parent.sizeMetres },
      {
        side: feature.proposed,
        lengthMetres: createdMetresByParent.get(parent.featureId)
      }
    )
    if (!change.encroachmentOnly) {
      feature.proposed.advanceYears = null
      // The label restates the advance (see clearEngineDerivedProposedFields),
      // so it goes with it, or the feature and the report would still show
      // the advance the guide does not allow.
      feature.proposed.advanceOrDelay = null
      changed.push(feature)
    }
  }
  return changed
}

/**
 * The advance a Created watercourse was uploaded with, read from
 * `properties`, the record of what was imported, as the import reads it: an
 * advance with a delay above 0 as well is no advance
 * (normalise-proposed-combinations.js). Undefined when the row has no such
 * record, or was uploaded with a blank advance: no rule nulls that, so there
 * is nothing to put back, and the row keeps the advance it is stored with,
 * 0 from an upload since BMD-1207 and null from one before it. A saved
 * Created watercourse edit takes precedence over the upload, including an
 * explicit null, so a baseline edit cannot undo the user's edit.
 *
 * @param {object} feature
 * @returns {number | null | undefined}
 */
function uploadedAdvanceYears(feature) {
  if (Object.hasOwn(feature, 'editedAdvanceYears')) {
    return feature.editedAdvanceYears
  }
  const properties = feature.properties ?? {}
  if (isBlankTiming(pickProp(properties, PROPOSED_PROP_KEYS.advanceYears))) {
    return undefined
  }
  const { advanceYears, delayYears } = buildAdvanceDelayFields(properties)
  return advanceYears > 0 && delayYears > 0 ? null : advanceYears
}

/**
 * Put back the uploaded advance of each Created watercourse linked to a
 * parent, before nullDisallowedWatercourseAdvance checks it again against the
 * baseline as it now stands. Not on a row with no recognised River Type: the
 * import clears its timing (clearDependentAttributes in
 * normalise-imported-attributes.js), so a fresh upload would give it none. Without this, an advance nulled by a baseline
 * edit would stay nulled when the edit is undone, and the row Incomplete,
 * with no way for the user to restore it short of uploading again.
 *
 * @param {object} postIntervention
 */
export function restoreUploadedWatercourseAdvance(postIntervention) {
  for (const feature of postIntervention.watercourses ?? []) {
    const advance = uploadedAdvanceYears(feature)
    if (
      feature.parentFeatureId &&
      feature.proposed?.type &&
      resolveRetentionCategory(feature) === RETENTION_CREATED &&
      advance !== undefined
    ) {
      feature.proposed.advanceYears = advance
    }
  }
}

/**
 * Whether a post-intervention document came from a BNG Service template
 * upload, so its features name their parents and its lineage outcomes apply:
 * it records the template it was read as (`template`), which a legacy upload
 * does not. Not `lostHabitats`, which a template upload saved before it was
 * recorded lacks; such a document gains it on its next edit.
 *
 * @param {object} postIntervention
 * @returns {boolean}
 */
export const isTemplateUpload = (postIntervention) =>
  Boolean(postIntervention?.template)

/**
 * Apply them to a template upload's post-intervention document: give each
 * kept tree its parent's identity, and work its tree sizes out again, null
 * the advance the guide does not allow,
 * and record what each baseline parent loses as `lostHabitats`.
 *
 * @param {object} postIntervention
 * @param {object} baseline
 * @param {{ warn: (msg: string) => void }} logger
 * @returns {object} `postIntervention`
 */
export function applyLineageOutcomes(postIntervention, baseline, logger) {
  alignTreesWithParents(postIntervention, baseline)
  refreshTreeHabitatSizes(postIntervention)
  for (const feature of nullDisallowedWatercourseAdvance(
    postIntervention,
    baseline
  )) {
    logger.warn(
      `applyLineageOutcomes: watercourse featureId ${feature.featureId} is created 10 or more years in advance without being an encroachment-only change — advance nulled, saved Incomplete`
    )
  }
  postIntervention.lostHabitats = lostBaselineHabitats(
    postIntervention,
    baseline
  )
  postIntervention.baselineOutcomes = baselineHabitatOutcomes(
    postIntervention,
    baseline
  )
  return postIntervention
}
