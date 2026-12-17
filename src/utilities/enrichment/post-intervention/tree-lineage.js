import {
  summarizeTreeSizes,
  treeAreaFields
} from '../../../validation/geopackage/tree-sizes.js'
import {
  RURAL_TREE_TYPE,
  URBAN_TREE_TYPE
} from '../../../validation/geopackage/tree-constants.js'
import {
  RETENTION_ENHANCED,
  RETENTION_RETAINED,
  resolveRetentionCategory
} from './retention-category.js'

/**
 * What a BNG Service template upload's Retained and Enhanced trees take from
 * the baseline tree they are linked to (`parentFeatureId`), worked out on the
 * saved documents before they are priced, and again when a baseline edit
 * re-derives the post-intervention document.
 *
 * The Metric does not record the growth of a kept tree (guide, "Recording
 * planted individual trees at post-development"), so a Retained or Enhanced
 * tree keeps its parent's size class and Native or Non-native type, whatever
 * its Proposed columns say. A Retained tree keeps its parent's Urban or Rural
 * setting, condition and strategic significance too. An Enhanced one keeps
 * the condition and strategic significance it proposes. The Metric lets an
 * enhanced tree switch between Urban tree and Rural tree (BMD-1243), so one
 * switched to the other setting from its baseline side keeps it. One in the
 * same setting as its baseline side has not switched, so it follows its
 * parent, as does one whose file gives no setting, or one the import could
 * not read. A baseline edit to the parent's setting therefore moves an
 * unswitched child with it, and leaves a switched one alone. Each point is
 * one tree, so either is priced as one tree of its parent's size class.
 *
 * The row's own Baseline columns are a copy of its parent's that may have
 * been edited since, so its baseline side is set from the parent as well: the
 * enhancement it records is checked against the true baseline.
 *
 * A Created tree, linked to a parent or not, is new planting at its own size,
 * and is left as it is.
 */

/** What a kept tree, Retained or Enhanced, always takes from its parent. */
const TREE_IDENTITY_FIELDS = Object.freeze([
  'broadType',
  'treeSize',
  'treeSpecies'
])

/**
 * A tree's Urban or Rural setting: its habitat type, and the file's value it
 * was read from. A Retained tree takes its parent's; an Enhanced tree keeps
 * its own (BMD-1243).
 */
const TREE_SETTING_FIELDS = Object.freeze(['type', 'ruralOrUrban'])

/** What a Retained tree takes from its parent besides. */
const RETAINED_TREE_FIELDS = Object.freeze(['condition'])

/** Everything a tree's baseline side takes from its parent. */
const BASELINE_SIDE_FIELDS = Object.freeze([
  ...TREE_IDENTITY_FIELDS,
  ...TREE_SETTING_FIELDS,
  ...RETAINED_TREE_FIELDS
])

/**
 * Whether an Enhanced tree has switched setting: its proposed setting is an
 * Urban tree or a Rural tree, and not the one on its baseline side. Read
 * before the baseline side is set from the parent again, so the baseline side
 * is the setting the tree was last aligned with (or, on import, its row's
 * copy of its parent's).
 *
 * @param {object} tree
 * @returns {boolean}
 */
function hasSwitchedSetting(tree) {
  const own = tree.proposed?.type
  return TREE_HABITAT_TYPES.has(own) && own !== tree.baseline?.type
}

/**
 * The fields a kept tree's proposed side takes from its parent: a Retained
 * tree everything its baseline side does, and an Enhanced tree all but a
 * setting it has switched to.
 *
 * @param {string} retention
 * @param {object} tree the tree, before it is aligned
 * @returns {readonly string[]}
 */
function proposedFieldsFromParent(retention, tree) {
  if (retention === RETENTION_RETAINED) {
    return BASELINE_SIDE_FIELDS
  }
  return hasSwitchedSetting(tree)
    ? TREE_IDENTITY_FIELDS
    : [...TREE_IDENTITY_FIELDS, ...TREE_SETTING_FIELDS]
}

const CONTINUING = new Set([RETENTION_RETAINED, RETENTION_ENHANCED])

const TREE_HABITAT_TYPES = new Set([URBAN_TREE_TYPE, RURAL_TREE_TYPE])

/**
 * @param {object} side a tree's baseline or proposed side, mutated
 * @param {object} parent the baseline tree
 * @param {readonly string[]} fields
 * @param {{ sizeSquareMetres: number | null, area: number | null }} size
 */
function takeFromParent(side, parent, fields, size) {
  for (const field of fields) {
    side[field] = parent[field] ?? null
  }
  side.sizeSquareMetres = size.sizeSquareMetres
  side.area = size.area
}

/**
 * The area a kept tree takes from its parent: one tree of the parent's size
 * class. A parent whose size class was cleared keeps the area it was saved
 * with (BMD-1117), so its kept tree does too, and the tree still counts
 * towards the post-intervention area totals as it does towards the baseline's.
 *
 * @param {object} parent the baseline tree
 * @returns {{ sizeSquareMetres: number | null, area: number | null }}
 */
function parentTreeArea(parent) {
  const size = treeAreaFields(parent.treeSize)
  if (size.sizeSquareMetres !== null) {
    return size
  }
  return {
    sizeSquareMetres: parent.sizeSquareMetres ?? null,
    area: parent.area ?? null
  }
}

/**
 * Give each linked Retained and Enhanced tree its parent's size class and
 * Native or Non-native type, and its parent's setting unless it is an
 * Enhanced tree that has switched it (BMD-1243), priced as one tree. Mutates
 * `postIntervention`.
 *
 * @param {object} postIntervention the post-intervention document, linked
 * @param {object} baseline the baseline document saved with it
 * @returns {object[]} the trees aligned
 */
export function alignTreesWithParents(postIntervention, baseline) {
  const parents = new Map(
    (baseline?.trees ?? []).map((parent) => [parent.featureId, parent])
  )
  const aligned = []
  for (const tree of postIntervention?.trees ?? []) {
    const parent = parents.get(tree.parentFeatureId)
    const retention = resolveRetentionCategory(tree)
    if (!parent || !CONTINUING.has(retention)) {
      continue
    }
    const size = parentTreeArea(parent)
    tree.baseline ??= {}
    tree.proposed ??= {}
    const fields = proposedFieldsFromParent(retention, tree)
    takeFromParent(tree.baseline, parent, BASELINE_SIDE_FIELDS, size)
    takeFromParent(tree.proposed, parent, fields, size)
    if (retention === RETENTION_RETAINED) {
      tree.proposed.strategicSignificance = tree.baseline.strategicSignificance
    }
    tree.sizeSquareMetres = size.sizeSquareMetres
    tree.area = size.area
    aligned.push(tree)
  }
  return aligned
}

const finiteOrZero = (value) => (Number.isFinite(value) ? value : 0)

/**
 * Work the document's tree sizes out again, after alignTreesWithParents has
 * given its kept trees their parents' size class, and their parents' setting
 * unless an Enhanced tree has switched it: the extract summed them as the
 * file proposed them. The area habitats' total includes
 * the trees, so it is worked out again from its parts, the site, the trees
 * and the vertical area habitats, as the extract builds it. A document with
 * no habitatSizes is left without one. Mutates `postIntervention`.
 *
 * @param {object} postIntervention
 */
export function refreshTreeHabitatSizes(postIntervention) {
  const sizes = postIntervention?.habitatSizes
  if (!sizes) {
    return
  }
  sizes.trees = summarizeTreeSizes(
    postIntervention.trees ?? [],
    (tree) => tree.proposed?.type
  )
  sizes.areaHabitats = {
    ...sizes.areaHabitats,
    totalSquareMetres:
      finiteOrZero(sizes.site?.totalSquareMetres) +
      sizes.trees.totalSquareMetres +
      finiteOrZero(sizes.verticalHabitats?.totalSquareMetres)
  }
}
