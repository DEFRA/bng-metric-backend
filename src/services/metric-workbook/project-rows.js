import { MAX_YEARS, MAX_YEARS_PLUS, OVER_MAX_YEARS } from 'bng-library/metric'
import { WORKBOOK_SPELLINGS } from 'bng-library/workbook-writer'

import {
  RETENTION_CREATED,
  RETENTION_ENHANCED,
  RETENTION_RETAINED,
  isLegacyLostLinear,
  resolveRetentionCategory
} from '../../utilities/enrichment/post-intervention/retention-category.js'
import {
  baselineHabitatOutcomes,
  isTemplateUpload
} from '../../utilities/enrichment/post-intervention/lineage-outcomes.js'
import { isPresentEngineString } from '../../utilities/enrichment/shared/is-present-engine-string.js'

/**
 * A project's on-site features as the Statutory Biodiversity Metric's input
 * rows (BMD-1141), keyed as bng-library's METRIC_SHEETS, for
 * writeMetricWorkbook to fill a copy of the metric with.
 *
 * Each baseline feature is one row on its baseline sheet, placed by the
 * post-intervention features that carry it forward:
 *
 * - A template upload links each to its parent by `parentFeatureId`; a legacy
 *   upload, whose file holds both stages on one row, by its ref.
 * - Retained or Enhanced, whole, it is retained or enhanced by its own size.
 *   A template feature Retained by one drawn smaller than it is retained by
 *   the size drawn, and the metric loses the rest, as the file records it:
 *   all of it, if it falls short by only a digitising sliver
 *   (baselineHabitatOutcomes).
 *   A template watercourse Enhanced whole is enhanced by its length as drawn,
 *   and a template hedgerow, or a feature kept in several parts, by its
 *   parts' sizes, as bng-library's own BNG Service reader places them; a
 *   template upload's Retained parts keep what the service says they keep,
 *   so parts drawn a hair larger than their parent keep exactly its size.
 * - A template watercourse kept by a Retained part and an Enhanced one, or
 *   by several Enhanced parts, is split into sections, one baseline row
 *   each, as the metric asks ("Split retained and enhanced into separate
 *   entries") and as bng-library's BNG Service reader writes it (BMD-1212):
 *   see sectionedWatercourse.
 * - What nothing carries forward is lost.
 * - Every Created feature is a creation row, a legacy area habitat's Lost
 *   included, as the service stores it Created. A legacy hedgerow or
 *   watercourse marked Lost is not: it reads as Created, but the service
 *   counts it as lost, with no units, and so does the workbook.
 *
 * Each row carries its habitat's comment, as the user saw and edited it, in
 * the metric's User comments column: a baseline row its baseline habitat's,
 * which a Retained habitat shares (retained-baseline-comment.js), and a
 * creation or enhancement row its post-intervention habitat's.
 *
 * The service prices every baseline habitat, and every retained one, at Low
 * strategic significance (Defra's guidance, BMD-315), so baseline rows carry
 * the metric's Low wording whatever the file said, and the metric's answers
 * agree with the service's. The service treats every feature as on-site, so
 * the off-site sheets are left empty.
 */

const SQUARE_METRES_PER_HECTARE = 10_000
const METRES_PER_KM = 1000
const INDIVIDUAL_TREES = 'Individual trees'

// The metric's drop-down wording for each strategic significance category.
const SIGNIFICANCE_WORDING = Object.freeze({
  Low: 'Area/compensation not in local strategy/ no local strategy',
  Medium: 'Location ecologically desirable but not in local strategy',
  High: 'Formally identified in local strategy'
})
const BASELINE_SIGNIFICANCE = SIGNIFICANCE_WORDING.Low

const KEPT = new Set([RETENTION_RETAINED, RETENTION_ENHANCED])

const hectares = (feature) =>
  feature?.sizeSquareMetres == null
    ? null
    : feature.sizeSquareMetres / SQUARE_METRES_PER_HECTARE
const kilometres = (feature) =>
  feature?.sizeMetres == null ? null : feature.sizeMetres / METRES_PER_KM

const significance = (value) => SIGNIFICANCE_WORDING[value] ?? value ?? null

/**
 * Years in advance or delay as the metric's list holds them. The service
 * stores "30+" as 30, flagged `<field>Is30Plus`, and none as null, which the
 * metric reads as 0.
 */
function years(proposed, field) {
  const value = proposed[field]
  if (value === MAX_YEARS && proposed[`${field}Is30Plus`]) {
    return MAX_YEARS_PLUS
  }
  if (value === OVER_MAX_YEARS) {
    return MAX_YEARS_PLUS
  }
  return value ?? 0
}

const riparian = (value) =>
  WORKBOOK_SPELLINGS.riparianEncroachment[value] ?? value ?? null

/**
 * A side's size in hectares for the metric to price. A tree side with no
 * size class keeps the area it was saved with but has no units (BMD-1117,
 * BMD-1129), so it goes to the metric with no size, and the metric leaves it
 * unpriced as the service does.
 *
 * @param {object} feature
 * @param {object | undefined} side the side whose size class counts: the
 *   feature itself, or its proposed side
 * @param {boolean} tree
 * @returns {number | null}
 */
function pricedHectares(feature, side, tree) {
  if (tree && !isPresentEngineString(side?.treeSize)) {
    return null
  }
  return hectares(feature)
}

/** Each side's habitat columns for an area habitat, tree or vertical one. */
function areaColumns({ tree = false } = {}) {
  return {
    baseline: (feature) => ({
      broadHabitat: tree ? INDIVIDUAL_TREES : (feature.broadType ?? null),
      habitatType: feature.type ?? null,
      irreplaceable: feature.irreplaceable ? 'Yes' : 'No',
      size: pricedHectares(feature, feature, tree)
    }),
    proposed: (feature) => ({
      broadHabitat: tree
        ? INDIVIDUAL_TREES
        : (feature.proposed?.broadType ?? null),
      habitatType: feature.proposed?.type ?? null,
      size: pricedHectares(feature, feature.proposed, tree)
    })
  }
}

function linearColumns({ encroachment = false } = {}) {
  const encroachments = (side) =>
    encroachment
      ? {
          watercourseEncroachment: side?.watercourseEncroachment ?? null,
          riparianEncroachment: riparian(side?.riparianEncroachment)
        }
      : {}
  return {
    baseline: (feature) => ({
      habitatType: feature.type ?? null,
      size: kilometres(feature),
      ...encroachments(feature)
    }),
    proposed: (feature) => ({
      habitatType: feature.proposed?.type ?? null,
      size: kilometres(feature),
      ...encroachments(feature.proposed)
    })
  }
}

const AREA_LAYERS = Object.freeze({
  habitats: areaColumns(),
  verticalHabitats: areaColumns(),
  trees: areaColumns({ tree: true })
})
const HEDGEROWS = {
  ...linearColumns(),
  templateByParts: true,
  legacyLostIsLost: true
}
const WATERCOURSES = {
  ...linearColumns({ encroachment: true }),
  templateEnhancedAsDrawn: true,
  legacyLostIsLost: true
}

function baselineRow(layer, feature) {
  return {
    reference: feature.ref ?? null,
    ...layer.baseline(feature),
    condition: feature.condition ?? null,
    strategicSignificance: BASELINE_SIGNIFICANCE,
    userComments: feature.comment ?? null
  }
}

function proposedRow(layer, feature) {
  const proposed = feature.proposed ?? {}
  return {
    reference: feature.ref ?? null,
    ...layer.proposed(feature),
    condition: proposed.condition ?? null,
    strategicSignificance: significance(
      proposed.strategicSignificanceCategory ?? proposed.strategicSignificance
    ),
    advanceYears: years(proposed, 'advanceYears'),
    delayYears: years(proposed, 'delayYears'),
    userComments: feature.comment ?? null
  }
}

/**
 * The comments of several parts written as one row: each different one, in
 * order, a line each, or none when no part has one.
 */
function joinedComments(rows) {
  const comments = [
    ...new Set(rows.map((row) => row.userComments).filter(Boolean))
  ]
  return comments.length > 0 ? comments.join('\n') : null
}

/**
 * A part of a baseline feature, as baselineHabitatOutcomes measures it, in
 * the metric's unit: hectares for an area, kilometres for a length.
 */
const metricSize = (part) =>
  part.sizeSquareMetres === undefined ? kilometres(part) : hectares(part)

/**
 * The size a template upload keeps of a baseline row by its Retained
 * features, as drawn: all of it, when they keep it whole but for a sliver,
 * or else their own size. A row with no size, as a tree with
 * no size class, keeps none.
 */
function retainedSize(row, outcome) {
  if (row.size == null || outcome == null) {
    return row.size
  }
  return metricSize(outcome.retained)
}

const sizeOf = (rows) => rows.reduce((sum, row) => sum + (row.size ?? 0), 0)

/**
 * The reference of one section of a baseline watercourse split for the
 * metric, numbered from 1, in bng-library's own form (its workbook-writer's
 * sectionReference), so that its comparison reads it back as the parent's.
 */
const sectionReference = (reference, number) =>
  reference == null ? null : `${reference} (section ${number})`

/**
 * Whether a template watercourse's kept parts need it split into sections
 * for the metric: a Retained part beside an Enhanced one, or several
 * Enhanced parts, each drawn. One baseline row cannot be both retained and
 * enhanced, and an enhanced row pairs with one enhancement row. A part with
 * no length keeps or enhances nothing, so it does not count, and a parent
 * with no length has nothing to share.
 */
function needsSections(layer, row, retained, enhanced) {
  return (
    layer.templateEnhancedAsDrawn === true &&
    row.size > 0 &&
    enhanced.length > 0 &&
    (retained.length > 0 || enhanced.length > 1)
  )
}

/**
 * A template watercourse split into sections, one baseline row each, as
 * bng-library's BNG Service reader writes it (BMD-1212). Its Retained parts'
 * section is their length, up to the parent's; its Enhanced parts share the
 * rest of the parent in proportion to their lengths, each enhanced by its
 * whole length as drawn, with its own enhancement row. So the sections cover
 * the whole parent, and a re-meandered part longer than its share loses
 * nothing.
 *
 * Where its Retained parts take its whole length, its Enhanced parts have
 * none of it to enhance, and the service gives them no units
 * (linear-baseline-length-by-ref.js): so the watercourse is written
 * retained whole, as one row, and they have no enhancement row, where the
 * library writes a section of no length enhanced by them.
 */
function sectionedWatercourse(row, retained, enhanced) {
  const retainedLength = Math.min(sizeOf(retained), row.size)
  const remainder = row.size - retainedLength
  if (remainder <= 0) {
    return [{ ...row, retained: retainedLength }]
  }
  const drawnLength = sizeOf(enhanced)
  const sections = []
  const section = (fields) => ({
    ...row,
    reference: sectionReference(row.reference, sections.length + 1),
    ...fields
  })
  if (retained.length > 0) {
    sections.push(section({ size: retainedLength, retained: retainedLength }))
  }
  for (const part of enhanced) {
    sections.push(
      section({
        size: (remainder * part.size) / drawnLength,
        enhanced: part.size,
        enhancement: part
      })
    )
  }
  return sections
}

/** A baseline row kept by one Retained or Enhanced feature. */
function keptWhole(layer, row, child, template, outcome) {
  if (resolveRetentionCategory(child) === RETENTION_RETAINED) {
    return {
      ...row,
      retained: template ? retainedSize(row, outcome) : row.size
    }
  }
  const enhancement = proposedRow(layer, child)
  const asDrawn =
    template && layer.templateEnhancedAsDrawn && enhancement.size > 0
  return {
    ...row,
    enhanced: asDrawn ? enhancement.size : row.size,
    enhancement
  }
}

/**
 * A baseline row kept in parts: retained and enhanced by its parts' sizes,
 * with one enhancement row, the first Enhanced part's, for them all, as the
 * metric pairs one enhancement row with each enhanced baseline row. It
 * carries every part's comment, so none is lost.
 *
 * A template upload's row kept only by Retained parts is retained by what
 * the service says they keep (baselineHabitatOutcomes), as its Retained
 * column shows: one kept whole but for a digitising sliver, or by parts
 * drawn a hair larger than it, keeps exactly its own size, not its parts'
 * sum, which can exceed it in the last digits and leave the metric a
 * negative loss. A row with Enhanced parts too keeps both by their sizes as
 * drawn, so the two come from one rule; a row with no size, as a tree with
 * no size class, keeps its parts' sizes as before.
 *
 * A template watercourse the metric needs in sections is split into them
 * (sectionedWatercourse), so it is placed as several rows.
 *
 * @returns {object[]} the baseline row, or its sections
 */
function keptInParts(layer, row, children, template, outcome) {
  const byCategory = (category) =>
    children
      .filter((child) => resolveRetentionCategory(child) === category)
      .map((child) => proposedRow(layer, child))
  const retained = byCategory(RETENTION_RETAINED)
  const enhanced = byCategory(RETENTION_ENHANCED)
  const drawnRetained = retained.filter((part) => part.size > 0)
  const drawnEnhanced = enhanced.filter((part) => part.size > 0)
  if (template && needsSections(layer, row, drawnRetained, drawnEnhanced)) {
    return sectionedWatercourse(row, drawnRetained, drawnEnhanced)
  }
  const placed = { ...row }
  const byOutcome = outcome != null && row.size != null && enhanced.length === 0
  if (retained.length > 0) {
    placed.retained = byOutcome
      ? metricSize(outcome.retained)
      : sizeOf(retained)
  }
  if (enhanced.length > 0) {
    placed.enhanced = sizeOf(enhanced)
    placed.enhancement = {
      ...enhanced[0],
      size: placed.enhanced,
      userComments: joinedComments(enhanced)
    }
  }
  return [placed]
}

/**
 * A baseline row, placed by the features it becomes. One that becomes more
 * than one, as a habitat that gets worse in part does (a Retained part and a
 * Created one), is placed by its parts' sizes, as is a template hedgerow.
 *
 * @returns {object[]} its baseline row, or a watercourse's sections
 */
function placeBaseline(layer, feature, children, template, outcome) {
  const row = baselineRow(layer, feature)
  const kept = children.filter((child) =>
    KEPT.has(resolveRetentionCategory(child))
  )
  if (kept.length === 0) {
    return [row]
  }
  const inParts =
    children.length > 1 || (template && layer.templateByParts === true)
  return inParts
    ? keptInParts(layer, row, kept, template, outcome)
    : [keptWhole(layer, row, kept[0], template, outcome)]
}

/**
 * The post-intervention features each baseline feature becomes: a template
 * upload's every child that names it as its parent, and a legacy upload's
 * Retained or Enhanced row of its ref, as a legacy Created row of the same
 * ref is its replacement, not a part of it.
 */
function childrenByBaseline(postFeatures, template) {
  const linked = template
    ? postFeatures
    : postFeatures.filter((feature) =>
        KEPT.has(resolveRetentionCategory(feature))
      )
  const keyOf = template
    ? (feature) => feature.parentFeatureId
    : (feature) => feature.ref
  const baselineKeyOf = template
    ? (feature) => feature.featureId
    : (feature) => feature.ref
  const byKey = Map.groupBy(
    linked.filter((feature) => keyOf(feature) != null),
    keyOf
  )
  return (feature) => byKey.get(baselineKeyOf(feature)) ?? []
}

/**
 * Whether a baseline row's enhancement goes on the sheet. The metric pairs
 * its enhancement rows by position with the baseline rows enhanced by more
 * than nothing, and bng-library's writer refuses a workbook whose counts
 * differ, so an Enhanced feature with no size yet (an incomplete one) has no
 * enhancement row until it has one.
 */
const pairedEnhancement = (row) => row.enhancement && row.enhanced > 0

/**
 * Whether a post-intervention feature is a creation row. A legacy linear
 * feature marked Lost has no category of its own and reads as Created from
 * its baseline's, but the service's enrichment and trading rules treat it as
 * lost (`isLegacyLostLinear`), so it is not one.
 */
function isCreation(layer, feature) {
  if (layer.legacyLostIsLost && isLegacyLostLinear(feature)) {
    return false
  }
  return resolveRetentionCategory(feature) === RETENTION_CREATED
}

/**
 * What a template upload does to each of its baseline features, by their
 * featureId; none for a legacy upload, which is not linked by parent.
 */
function outcomesByFeatureId(project, template) {
  if (!template) {
    return new Map()
  }
  return new Map(
    baselineHabitatOutcomes(project.postIntervention, project.baseline).map(
      (outcome) => [outcome.featureId, outcome]
    )
  )
}

/** One habitat kind's baseline, creation and enhancement rows. */
function layerRows(layers, project, template) {
  const outcomes = outcomesByFeatureId(project, template)
  const baselineRows = []
  const creationRows = []
  for (const [key, layer] of layers) {
    const baselineFeatures = project.baseline?.[key] ?? []
    const postFeatures = project.postIntervention?.[key] ?? []
    const childrenOf = childrenByBaseline(postFeatures, template)
    for (const feature of baselineFeatures) {
      baselineRows.push(
        ...placeBaseline(
          layer,
          feature,
          childrenOf(feature),
          template,
          outcomes.get(feature.featureId)
        )
      )
    }
    creationRows.push(
      ...postFeatures
        .filter((feature) => isCreation(layer, feature))
        .map((feature) => proposedRow(layer, feature))
    )
  }
  return {
    baseline: baselineRows.map(({ enhancement: _enhancement, ...row }) => row),
    creation: creationRows,
    enhancement: baselineRows
      .filter(pairedEnhancement)
      .map((row) => row.enhancement)
  }
}

/**
 * @param {{ baseline?: object, postIntervention?: object }} project the
 *   project document, as `GET /projects/{id}` holds it under `project`
 * @returns {Record<string, object[]>} rows keyed as METRIC_SHEETS
 */
export function metricRowsFromProject(project) {
  const template = isTemplateUpload(project.postIntervention)
  const areas = layerRows(Object.entries(AREA_LAYERS), project, template)
  const hedgerows = layerRows([['hedgerows', HEDGEROWS]], project, template)
  const watercourses = layerRows(
    [['watercourses', WATERCOURSES]],
    project,
    template
  )
  return {
    habitatBaseline: areas.baseline,
    habitatCreation: areas.creation,
    habitatEnhancement: areas.enhancement,
    hedgerowBaseline: hedgerows.baseline,
    hedgerowCreation: hedgerows.creation,
    hedgerowEnhancement: hedgerows.enhancement,
    watercourseBaseline: watercourses.baseline,
    watercourseCreation: watercourses.creation,
    watercourseEnhancement: watercourses.enhancement
  }
}
