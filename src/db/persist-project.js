// The single sanctioned path for writing the bng.projects.project JSONB column.
//
// Every write validates the fragment it touches against the matching slice of
// the Joi schema (src/validation/project.js) BEFORE it reaches the database, so
// the persisted document can never drift from the schema — and therefore from
// the generated data dictionary.
//
// Partial updates use jsonb_set so we never re-serialise the whole document
// (a single habitat edit must not rewrite a baseline that can hold ~1000
// parcels). Each helper validates only the subtree it writes.
//
// A schema failure here means the SERVER assembled an invalid fragment — a bug,
// not bad client input (routes validate inbound payloads at the Hapi layer and
// return 400 before we get here). It surfaces as a 500 so it is caught and
// logged rather than silently written.
//
// Direct `.insert(projects)` / `.update(projects)` outside this module is banned
// by a no-restricted-syntax ESLint rule, so every new route that persists
// project data must come through here.
import Boom from '@hapi/boom'
import { isDeepStrictEqual } from 'node:util'
import { eq, sql } from 'drizzle-orm'

import {
  documentWithoutRetiredKeys,
  featureWithoutRetiredKeys
} from './retired-keys.js'
import { projects } from './schema/index.js'
import { ERROR_CODES } from '../validation/geopackage/errors.js'
import { projectDetailsReturning } from './project-details-columns.js'
import {
  postInterventionDataSchema,
  postInterventionHabitatSchema,
  postInterventionLinearHabitatSchema,
  postInterventionWatercourseSchema,
  baselineOutcomesSchema,
  lostHabitatsSchema,
  tradingRulesSchema
} from '../validation/post-intervention/project-post-intervention-schema.js'
import { postInterventionTreeSchema } from '../validation/post-intervention/project-post-intervention-tree-schema.js'
import { habitatSizesSummarySchema } from '../validation/project-shared-schemas.js'
import {
  projectSchema,
  projectDetailsSchema,
  habitatDataSchema,
  baselineUnitsTotalsSchema,
  habitatSchema,
  linearHabitatSchema,
  treeSchema,
  verticalHabitatSchema,
  watercourseHabitatSchema
} from '../validation/project.js'

const HABITAT_DATA_SCHEMA_BY_DOCUMENT_KEY = {
  baseline: habitatDataSchema,
  postIntervention: postInterventionDataSchema
}

const FEATURE_SCHEMA_BY_LAYER = {
  habitats: habitatSchema,
  verticalHabitats: verticalHabitatSchema,
  // A baseline individual tree is editable — its condition, reference and
  // comment (BMD-1112), and its urban/rural setting (BMD-1172) — so it needs
  // its own item schema here.
  trees: treeSchema,
  hedgerows: linearHabitatSchema,
  watercourses: watercourseHabitatSchema
}

const POST_INTERVENTION_FEATURE_SCHEMA_BY_LAYER = {
  habitats: postInterventionHabitatSchema,
  // A Created tree is editable, and a Retained tree's reference.
  trees: postInterventionTreeSchema,
  hedgerows: postInterventionLinearHabitatSchema,
  watercourses: postInterventionWatercourseSchema
}

const BASELINE_DOCUMENT_KEY = 'baseline'
const POST_INTERVENTION_DOCUMENT_KEY = 'postIntervention'

function habitatDataSchemaFor(documentKey) {
  const schema = HABITAT_DATA_SCHEMA_BY_DOCUMENT_KEY[documentKey]
  if (!schema) {
    throw Boom.badImplementation(
      `persist: unknown habitat document key "${documentKey}"`
    )
  }
  return schema
}

function featureSchemaFor(documentKey, layer) {
  const schemas =
    documentKey === POST_INTERVENTION_DOCUMENT_KEY
      ? POST_INTERVENTION_FEATURE_SCHEMA_BY_LAYER
      : FEATURE_SCHEMA_BY_LAYER
  const featureSchema = schemas[layer]
  if (!featureSchema) {
    throw Boom.badImplementation(`persist: unknown feature layer "${layer}"`)
  }
  return featureSchema
}

function assertFragmentValid(schema, value, label) {
  const { error } = schema.validate(value)
  if (error) {
    throw Boom.badImplementation(
      `${label} failed schema validation before persist: ${error.message}`
    )
  }
}

/**
 * The schema check a baseline or post-intervention document passes before it
 * is written. Stricter than the upload pipeline's own check, which allows
 * unknown keys. Exported so importUploadFile, which builds documents without
 * writing them, refuses exactly what a write would.
 *
 * @param {string} documentKey 'baseline' or 'postIntervention'
 * @param {object} habitatData
 */
function assertHabitatDataValid(documentKey, habitatData) {
  assertFragmentValid(
    habitatDataSchemaFor(documentKey),
    habitatData,
    `project.${documentKey}`
  )
}

function assertActorId(actorId) {
  if (typeof actorId !== 'string' || actorId.trim().length === 0) {
    throw Boom.badImplementation(
      'persist: verified actor identity is required for every project write'
    )
  }
}

/**
 * Build a `jsonb_set(target, path, value)` expression. `target` may be the
 * column or another jsonb_set expression (so calls compose for multi-path
 * writes). The path is bound as a parameter and cast to text[]; the value is a
 * bound jsonb parameter — neither is string-interpolated into SQL.
 */
function jsonbSet(target, path, value) {
  const pathLiteral = `{${path.join(',')}}`
  return sql`jsonb_set(${target}, ${pathLiteral}::text[], ${JSON.stringify(value)}::jsonb, true)`
}

/**
 * Insert a new project document (POST /projects/new). Validates the whole
 * document against projectSchema. The org context (orgId/relationshipId) is
 * stamped from the creator's verified token by the route — they default to null
 * for callers/tests that don't supply them. Returns the inserted row.
 */
async function insertProject(
  db,
  { project, userId, orgId = null, relationshipId = null }
) {
  assertActorId(userId)
  assertFragmentValid(projectSchema, project, 'project')
  const [row] = await db
    .insert(projects)
    .values({ project, userId, lastModifiedBy: userId, orgId, relationshipId })
    .returning()
  return row
}

/**
 * Patch project.name only (PATCH /projects/{id}). Returns the updated row, or
 * null when no project matches `where`.
 *
 * `where` defaults to matching the id alone; routes pass a stricter condition
 * (id AND RBAC visibility) so a non-visible project updates nothing and the
 * route returns 404 — without leaking existence.
 */
async function setProjectName(
  exec,
  id,
  name,
  actorId,
  where = eq(projects.id, id)
) {
  assertActorId(actorId)
  assertFragmentValid(projectSchema.extract('name'), name, 'project.name')
  const [row] = await exec
    .update(projects)
    .set({
      project: jsonbSet(projects.project, ['name'], name),
      lastModifiedBy: actorId
    })
    .where(where)
    .returning()
  return row ?? null
}

/**
 * Replace one habitat document only. Used for post-intervention persistence;
 * baseline replacement has additional cleanup in setProjectBaseline.
 */
async function setProjectHabitatData(
  exec,
  id,
  storedHabitatData,
  actorId,
  documentKey
) {
  assertActorId(actorId)
  const habitatData = documentWithoutRetiredKeys(documentKey, storedHabitatData)
  assertHabitatDataValid(documentKey, habitatData)
  await exec
    .update(projects)
    .set({
      project: jsonbSet(projects.project, [documentKey], habitatData),
      lastModifiedBy: actorId
    })
    .where(eq(projects.id, id))
}

/**
 * Replace the baseline and remove post-intervention data in one JSONB update.
 * This keeps the project document consistent with the geometry cleanup in the
 * surrounding upload transaction.
 */
async function setProjectBaseline(exec, id, storedBaseline, actorId) {
  assertActorId(actorId)
  const baseline = documentWithoutRetiredKeys(
    BASELINE_DOCUMENT_KEY,
    storedBaseline
  )
  assertHabitatDataValid(BASELINE_DOCUMENT_KEY, baseline)
  const withBaseline = jsonbSet(
    projects.project,
    [BASELINE_DOCUMENT_KEY],
    baseline
  )
  await exec
    .update(projects)
    .set({
      project: sql`${withBaseline} - 'postIntervention'`,
      lastModifiedBy: actorId
    })
    .where(eq(projects.id, id))
}

/**
 * Replace the baseline and post-intervention documents together, as one JSONB
 * update. Used by a post-intervention upload, which derives its baseline from
 * the same file: writing the two separately would leave a window in which the
 * post-intervention document describes a baseline that is not stored.
 */
async function setProjectBaselineAndPostIntervention(
  exec,
  id,
  documents,
  actorId
) {
  assertActorId(actorId)
  const baseline = documentWithoutRetiredKeys(
    BASELINE_DOCUMENT_KEY,
    documents.baseline
  )
  const postIntervention = documentWithoutRetiredKeys(
    POST_INTERVENTION_DOCUMENT_KEY,
    documents.postIntervention
  )
  assertHabitatDataValid(BASELINE_DOCUMENT_KEY, baseline)
  assertHabitatDataValid(POST_INTERVENTION_DOCUMENT_KEY, postIntervention)
  const withBaseline = jsonbSet(
    projects.project,
    [BASELINE_DOCUMENT_KEY],
    baseline
  )
  await exec
    .update(projects)
    .set({
      project: jsonbSet(
        withBaseline,
        [POST_INTERVENTION_DOCUMENT_KEY],
        postIntervention
      ),
      lastModifiedBy: actorId
    })
    .where(eq(projects.id, id))
}

function hasConsistentTemplateFragments({
  postIntervention,
  layer,
  index,
  feature,
  unitsTotals,
  tradingRules,
  lostHabitats,
  baselineOutcomes
}) {
  return (
    postIntervention?.template &&
    isDeepStrictEqual(postIntervention[layer]?.[index], feature) &&
    isDeepStrictEqual(postIntervention.units, unitsTotals) &&
    isDeepStrictEqual(postIntervention.tradingRules, tradingRules) &&
    isDeepStrictEqual(postIntervention.lostHabitats, lostHabitats) &&
    isDeepStrictEqual(postIntervention.baselineOutcomes, baselineOutcomes)
  )
}

const STORED_VALUE_RULES = new Set(['string.maxCharacters', 'string.inList'])

/**
 * Whether a Joi failure is one a stored value can have when it was saved
 * before the service checked it against today's limits and lists (BMD-1175):
 * a text over its limit, or a listed field's value outside its list.
 */
const isStoredValueFailure = (detail) => STORED_VALUE_RULES.has(detail.type)

/**
 * The failures of a fragment an edit writes that a stored value can have
 * (isStoredValueFailure). A fragment with any other failure is broken, and
 * is answered with a 500 as assertFragmentValid answers it.
 *
 * @param {import('joi').Schema} schema
 * @param {unknown} value
 * @param {string} label
 * @returns {import('joi').ValidationErrorItem[]} the stored-value failures
 */
function storedValueFailures(schema, value, label) {
  const { error } = schema.validate(value, { abortEarly: false })
  if (!error) {
    return []
  }
  if (!error.details.every(isStoredValueFailure)) {
    throw Boom.badImplementation(
      `${label} failed schema validation before persist: ${error.message}`
    )
  }
  return error.details
}

/**
 * The value at a Joi failure's path within a feature.
 *
 * @param {object | null | undefined} feature
 * @param {Array<string | number>} path
 * @returns {unknown}
 */
function valueAt(feature, path) {
  return path.reduce((value, key) => value?.[key], feature)
}

/**
 * The stored-value failures an edit brings in itself: those on a field whose
 * value differs from the one already stored. A field the edit leaves as it
 * was is not the edit's to refuse, so a value the lists no longer offer, or
 * one longer than its limit, never blocks a change to another field.
 *
 * @param {import('joi').ValidationErrorItem[]} failures
 * @param {object | null | undefined} stored the feature before the edit
 * @param {object} edited the feature the edit writes
 * @returns {import('joi').ValidationErrorItem[]}
 */
function changedValueFailures(failures, stored, edited) {
  return failures.filter(
    (detail) =>
      !isDeepStrictEqual(
        valueAt(stored, detail.path),
        valueAt(edited, detail.path)
      )
  )
}

/**
 * Refuse an edit that sets a field to a value longer than its limit or
 * outside its list, with a 422, not a 500: the page offers no such value, so
 * only a stale page or a crafted request sends one. The payload names the
 * fields in `fields`, as paths within the feature.
 *
 * @param {import('joi').ValidationErrorItem[]} failures
 */
function refuseChangedValues(failures) {
  if (failures.length === 0) {
    return
  }
  const fields = [...new Set(failures.map((detail) => detail.path.join('.')))]
  const refused = Boom.badData(
    `This edit sets a value the service does not accept (${fields.join(', ')}).`
  )
  refused.output.payload.code = ERROR_CODES.STORED_VALUE_NOT_ALLOWED
  refused.output.payload.fields = fields
  throw refused
}

/**
 * A feature as it is stored, before an edit writes over it.
 *
 * @param {object} exec drizzle handle or transaction
 * @param {string} id project id
 * @param {Array<string | number>} path the feature's path in the project
 * @returns {Promise<object | null>}
 */
async function storedFeatureAt(exec, id, path) {
  const pgPath = `{${path.join(',')}}`
  const [row] = await exec
    .select({
      feature: sql`${projects.project} #> ${pgPath}::text[]`
    })
    .from(projects)
    .where(eq(projects.id, id))
  return row?.feature ?? null
}

/**
 * Refuse a post-intervention summary a feature edit refreshes when it fails
 * its schema or belongs to the other document: only a post-intervention edit
 * records lost habitats (BMD-1083) and baseline outcomes (BMD-1206).
 *
 * @param {string} documentKey
 * @param {string} name the summary's key in the document
 * @param {import('joi').Schema} schema
 * @param {object[] | undefined} value
 */
function assertPostInterventionSummaryValid(documentKey, name, schema, value) {
  if (!value) {
    return
  }
  if (documentKey !== POST_INTERVENTION_DOCUMENT_KEY) {
    throw Boom.badImplementation(
      `persist: only the post-intervention document records ${name}`
    )
  }
  assertFragmentValid(schema, value, `${documentKey}.${name}`)
}

/**
 * Refuse a feature edit's refreshed lost habitats, baseline outcomes or
 * habitat sizes when they fail their schema or belong to the other document.
 * A tree edit, on either document, refreshes the habitat sizes (BMD-1172).
 *
 * @param {{ documentKey: string, lostHabitats?: object[], baselineOutcomes?: object[], habitatSizes?: object }} fragments
 */
function assertDerivedSummariesValid({
  documentKey,
  lostHabitats,
  baselineOutcomes,
  habitatSizes
}) {
  assertPostInterventionSummaryValid(
    documentKey,
    'lostHabitats',
    lostHabitatsSchema,
    lostHabitats
  )
  assertPostInterventionSummaryValid(
    documentKey,
    'baselineOutcomes',
    baselineOutcomesSchema,
    baselineOutcomes
  )
  if (habitatSizes) {
    assertFragmentValid(
      habitatSizesSummarySchema,
      habitatSizes,
      `${documentKey}.habitatSizes`
    )
  }
}

/**
 * Refuse, before anything is written, a feature edit whose fragments do not
 * each pass their own schema, or that writes a subtree its document does not
 * carry. The feature's own failures on a value longer than its limit or
 * outside its list are returned, not thrown: whether they are the edit's
 * depends on the feature as stored (changedValueFailures).
 *
 * @param {object} fragments setProjectFeature's params, less exec, id and actor
 * @returns {import('joi').ValidationErrorItem[]}
 */
function assertFeatureEditValid({
  documentKey,
  layer,
  index,
  feature,
  unitsTotals,
  tradingRules,
  lostHabitats,
  baselineOutcomes,
  habitatSizes,
  postIntervention
}) {
  if (
    postIntervention &&
    documentKey === POST_INTERVENTION_DOCUMENT_KEY &&
    !hasConsistentTemplateFragments({
      postIntervention,
      layer,
      index,
      feature,
      unitsTotals,
      tradingRules,
      lostHabitats,
      baselineOutcomes
    })
  ) {
    throw Boom.badImplementation(
      'persist: a post-intervention feature edit must not also replace the post-intervention document without consistent template fragments'
    )
  }
  const featureFailures = storedValueFailures(
    featureSchemaFor(documentKey, layer),
    feature,
    `${documentKey}.${layer}[${index}]`
  )
  assertFragmentValid(
    baselineUnitsTotalsSchema,
    unitsTotals,
    `${documentKey}.units`
  )
  if (tradingRules) {
    assertFragmentValid(
      tradingRulesSchema,
      tradingRules,
      `${documentKey}.tradingRules`
    )
  }
  assertDerivedSummariesValid({
    documentKey,
    lostHabitats,
    baselineOutcomes,
    habitatSizes
  })
  if (postIntervention) {
    // The document re-derived after a baseline edit carries every other
    // feature as it was stored. A stored value outside today's limits and
    // lists is not this edit's to refuse: the edited feature is checked
    // above, and a value the edit brings into the document comes from it.
    storedValueFailures(
      habitatDataSchemaFor(POST_INTERVENTION_DOCUMENT_KEY),
      postIntervention,
      'project.postIntervention'
    )
  }
  return featureFailures
}

/**
 * The project JSONB a feature edit writes: the feature and its document's
 * unit totals, then each refreshed subtree the edit carries, as nested
 * jsonb_set calls so the whole edit is one UPDATE.
 *
 * @param {object} edit the validated fragments of setProjectFeature
 * @returns {import('drizzle-orm').SQL}
 */
function featureEditProject({
  documentKey,
  layer,
  index,
  feature,
  unitsTotals,
  tradingRules,
  lostHabitats,
  baselineOutcomes,
  habitatSizes,
  postIntervention
}) {
  const withFeature = jsonbSet(
    projects.project,
    [documentKey, layer, index],
    feature
  )
  const withTotals = jsonbSet(withFeature, [documentKey, 'units'], unitsTotals)
  const refreshedSubtrees = [
    [[documentKey, 'tradingRules'], tradingRules],
    [[documentKey, 'lostHabitats'], lostHabitats],
    [[documentKey, 'baselineOutcomes'], baselineOutcomes],
    [[documentKey, 'habitatSizes'], habitatSizes],
    [[POST_INTERVENTION_DOCUMENT_KEY], postIntervention]
  ]
  return refreshedSubtrees.reduce(
    (target, [path, value]) => (value ? jsonbSet(target, path, value) : target),
    withTotals
  )
}

/**
 * Patch a single baseline feature and the refreshed unit totals — two small
 * jsonb_set writes instead of rewriting the whole features array. The feature
 * is validated against its layer's item schema and the totals against
 * baselineUnitsTotalsSchema.
 *
 * @param {object} exec drizzle handle or transaction
 * @param {string} id project id
 * @param {object} params
 * @param {'habitats'|'verticalHabitats'|'trees'|'hedgerows'|'watercourses'} params.layer
 * @param {number} params.index position of the feature within its layer array
 * @param {object} params.feature the updated feature document
 * @param {object} params.unitsTotals refreshed baseline.units totals
 * @param {object} [params.tradingRules] refreshed postIntervention.tradingRules,
 *   omitted on the baseline document, which carries no trading-rules figures
 * @param {Array<object>} [params.lostHabitats] refreshed
 *   postIntervention.lostHabitats, from a post-intervention edit to a BNG
 *   Service template upload; omitted otherwise (BMD-1083)
 * @param {Array<object>} [params.baselineOutcomes] refreshed
 *   postIntervention.baselineOutcomes, sent with `lostHabitats` (BMD-1206)
 * @param {object} [params.habitatSizes] the edited document's refreshed
 *   habitatSizes, from a tree edit, which can move a tree between the urban
 *   and rural sizes; omitted otherwise
 * @param {object} [params.postIntervention] the whole re-derived
 *   postIntervention document, written alongside a baseline feature edit or a
 *   template post-intervention edit. Baseline changes and template lineage
 *   rules can move sibling figures, so this subtree is saved together.
 *   Joins the same UPDATE so the two documents can never be persisted apart.
 */
async function setProjectFeature(
  exec,
  id,
  {
    documentKey = BASELINE_DOCUMENT_KEY,
    layer,
    index,
    feature: storedFeature,
    unitsTotals,
    tradingRules,
    lostHabitats,
    baselineOutcomes,
    habitatSizes,
    postIntervention: storedPostIntervention,
    actorId
  }
) {
  assertActorId(actorId)
  // A feature or document stored before the legacy template was retired can
  // carry keys the schema no longer has: they are dropped as it is written.
  const feature = featureWithoutRetiredKeys(documentKey, storedFeature)
  const postIntervention = documentWithoutRetiredKeys(
    POST_INTERVENTION_DOCUMENT_KEY,
    storedPostIntervention
  )
  const featureFailures = assertFeatureEditValid({
    documentKey,
    layer,
    index,
    feature,
    unitsTotals,
    tradingRules,
    lostHabitats,
    baselineOutcomes,
    habitatSizes,
    postIntervention
  })
  if (featureFailures.length > 0) {
    const stored = await storedFeatureAt(exec, id, [documentKey, layer, index])
    refuseChangedValues(changedValueFailures(featureFailures, stored, feature))
  }

  const project = featureEditProject({
    documentKey,
    layer,
    index,
    feature,
    unitsTotals,
    tradingRules,
    lostHabitats,
    baselineOutcomes,
    habitatSizes,
    postIntervention
  })
  await exec
    .update(projects)
    .set({ project, lastModifiedBy: actorId })
    .where(eq(projects.id, id))
}

async function setBaselineFeature(exec, id, params) {
  await setProjectFeature(exec, id, {
    ...params,
    documentKey: BASELINE_DOCUMENT_KEY
  })
}

/**
 * Merge patch into project.details atomically (PATCH /projects/{id}/details).
 * Uses a single UPDATE with a COALESCE || jsonb expression so concurrent
 * writes cannot silently overwrite each other. Returns `{ details }` — only
 * the merged sub-document is returned, not the whole project JSONB — or null
 * when no project matches `where`.
 *
 * `where` defaults to matching the id alone; routes pass a stricter condition
 * (id AND RBAC visibility) so a non-visible project updates nothing and the
 * route returns 404 — without leaking existence.
 *
 * `name`, when given, sets project.name in the same UPDATE: the project
 * details page saves the name with the other details, and all or none of
 * them must be saved (BMD-849).
 */
async function setProjectDetails(
  exec,
  id,
  patch,
  actorId,
  where = eq(projects.id, id),
  { name } = {}
) {
  assertActorId(actorId)
  assertFragmentValid(projectDetailsSchema, patch, 'project.details')
  let target = projects.project
  if (name !== undefined) {
    assertFragmentValid(projectSchema.extract('name'), name, 'project.name')
    target = jsonbSet(projects.project, ['name'], name)
  }
  const [row] = await exec
    .update(projects)
    .set({
      project: sql`jsonb_set(${target}, '{details}', COALESCE(${projects.project}->'details', '{}'::jsonb) || ${JSON.stringify(patch)}::jsonb)`,
      lastModifiedBy: actorId
    })
    .where(where)
    .returning(projectDetailsReturning)
  return row ?? null
}

export {
  assertHabitatDataValid,
  insertProject,
  setProjectName,
  setProjectHabitatData,
  setProjectBaseline,
  setProjectBaselineAndPostIntervention,
  setProjectFeature,
  setBaselineFeature,
  setProjectDetails
}
