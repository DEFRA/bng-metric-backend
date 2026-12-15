import {
  postInterventionWatercourseEditPayload,
  validateCreatedWatercourseEdit
} from './created-watercourse-edit.js'
import Boom from '@hapi/boom'
import {
  postInterventionHedgerowEditPayload,
  validateCreatedHedgerowEdit
} from './created-hedgerow-edit.js'
import {
  postInterventionAreaEditPayload,
  validatePostInterventionAreaEdit
} from './post-intervention-area-edit.js'
import {
  postInterventionTreeEditPayload,
  validatePostInterventionTreeEdit
} from './post-intervention-tree-edit.js'
import { and, eq, sql } from 'drizzle-orm'

import { projects } from '../db/schema/index.js'
import { projectWithoutRetiredKeys } from '../db/retired-keys.js'
import { setProjectFeature } from '../db/persist-project.js'
import { setGeometryRefs } from '../db/feature-geometry-refs.js'
import { listRenamedRefs } from '../utilities/features/renamed-refs.js'
import { visibleToUser } from '../db/project-visibility.js'
import { PG_LOCK_NOT_AVAILABLE } from '../db/postgres-error-codes.js'
import { findPostgresError } from '../db/describe-database-error.js'
import {
  APPLY_RESULT,
  applyFeatureUpdate
} from '../utilities/features/apply-feature-update.js'
import { featureNotEditableError } from './feature-not-editable-error.js'
import { outOfScopeDistinctivenessError } from './out-of-scope-error.js'
import { invalidEnhancementError } from './invalid-enhancement-error.js'
import { invalidDegradeError } from './invalid-degrade-error.js'
import { featureEditPayload, projectFeatureIdParams } from './shared-params.js'

// The baseline typed route saves dropdowns only; reference renaming and the
// habitat comment (BMD-1112) belong to its unified feature route, which is
// what the details page calls, and so does a tree's size class (BMD-1172).
// None reaches `createdFeatureEdits`, so accepting one here would answer 200
// having saved nothing. Created PI edits use their own complete payload.
const areaHabitatEditPayload = featureEditPayload.fork(
  ['ref', 'comment', 'treeSize'],
  (schema) => schema.forbidden()
)

/**
 * @openapi
 * /projects/{projectId}/habitats/{featureId}:
 *   put:
 *     tags:
 *       - Habitats
 *     summary: Save dropdown edits to one area habitat
 *     description: |
 *       Persists the user's broad-habitat / habitat-type / condition selections
 *       for a single area habitat, then recomputes the derived distinctiveness,
 *       condition score, habitat-unit total and Complete/Incomplete status
 *       before saving. Returns the updated habitat document.
 *
 *       Thin wrapper around the shared feature-update helper used by the
 *       unified `PUT /projects/{projectId}/features/{featureId}` endpoint -
 *       kept live so callers that still hit the typed URL keep working.
 *     parameters:
 *       - in: path
 *         name: projectId
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *       - in: path
 *         name: featureId
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               broadType:
 *                 type: string
 *                 nullable: true
 *               habitatType:
 *                 type: string
 *                 nullable: true
 *               condition:
 *                 type: string
 *                 nullable: true
 *     responses:
 *       200:
 *         description: Returns the updated habitat document
 *       404:
 *         description: Project or habitat not found
 *       422:
 *         description: Habitat distinctiveness is out of scope for the BNG Beta service (High / V.High)
 *       409:
 *         description: Another edit for this project is in progress
 */
/**
 * @openapi
 * /projects/{projectId}/post-intervention/habitats/{featureId}:
 *   put:
 *     tags:
 *       - Habitats
 *     summary: Save dropdown edits to one post-intervention area habitat
 *     description: |
 *       Persists the user's broad-habitat / habitat-type / condition selections
 *       for a single post-intervention area habitat, then recomputes the
 *       derived distinctiveness, condition score, habitat-unit total and
 *       Complete/Incomplete status before saving. Returns the updated habitat
 *       document. Supplying ref requires broadType, habitatType
 *       and condition. Timing is optional: omit it to retain the stored value,
 *       or supply null to clear it.
 *       These extended edits are supported only for Created area habitats
 *       and, choosing from the valid enhancements of the baseline (BMD-1045),
 *       Enhanced ones.
 *       The 30+ timing input is stored as numeric 30 with an optional selection
 *       flag; response timing fields remain numeric or null.
 *     parameters:
 *       - in: path
 *         name: projectId
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *       - in: path
 *         name: featureId
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               ref:
 *                 type: string
 *                 description: Valid UTF-8 reference, trimmed and limited to 100 Unicode characters on save.
 *               strategicSignificance:
 *                 type: string
 *                 nullable: true
 *                 description: An option returned by /reference/area-creation (a Created area) or /reference/area-enhancement (an Enhanced area, BMD-1045), or null for an incomplete edit.
 *               advanceYears:
 *                 description: Omit to retain the stored timing; null explicitly clears it.
 *                 nullable: true
 *                 oneOf:
 *                   - type: integer
 *                     minimum: 0
 *                     maximum: 30
 *                   - type: string
 *                     enum: ['30+']
 *               delayYears:
 *                 description: Omit to retain the stored timing; null explicitly clears it.
 *                 nullable: true
 *                 oneOf:
 *                   - type: integer
 *                     minimum: 0
 *                     maximum: 30
 *                   - type: string
 *                     enum: ['30+']
 *               comment:
 *                 type: string
 *                 nullable: true
 *                 description: >
 *                   Supporting information of a Created or Enhanced area
 *                   (BMD-1153, BMD-1190), sent with ref. Omit to keep the
 *                   stored comment. Blank or whitespace-only is stored as
 *                   null, and line breaks as LF. Invalid UTF-8, or more than
 *                   999 characters after trimming, is a 400.
 *               broadType:
 *                 type: string
 *                 nullable: true
 *               habitatType:
 *                 type: string
 *                 nullable: true
 *               condition:
 *                 type: string
 *                 nullable: true
 *     responses:
 *       200:
 *         description: Returns the updated habitat document
 *       400:
 *         description: Invalid reference or reference-data choice, conflicting positive timing, a missing reference/significance pair, or extended edits to an area that is neither Created nor Enhanced.
 *       404:
 *         description: Project or habitat not found
 *       422:
 *         description: Habitat distinctiveness is out of scope for the BNG Beta service (High / V.High) (code HABITAT_DISTINCTIVENESS_NOT_IN_SCOPE), or the edit leaves an enhanced habitat that is not a valid enhancement of its baseline (code ENHANCEMENT_NOT_VALID, with the broken `rule`; `offered-enhancement` when an Enhanced area sends a choice its baseline's valid enhancements do not list, unless it keeps the stored value), or the edit leaves a habitat Created in its baseline parent's own type, with no delay, not in a lower condition or not created 30+ years in advance (code HABITAT_DEGRADE_NOT_VALID, rule degrade-worse-condition or degrade-advance-30-plus)
 *       409:
 *         description: Another edit for this project is in progress
 */
const CREATED_EDIT_TYPES = {
  habitat: {
    layer: 'habitats',
    label: 'Habitat',
    payload: postInterventionAreaEditPayload,
    validate: validatePostInterventionAreaEdit
  },
  watercourse: {
    layer: 'watercourses',
    label: 'Watercourse',
    payload: postInterventionWatercourseEditPayload,
    validate: validateCreatedWatercourseEdit
  },
  hedgerow: {
    layer: 'hedgerows',
    label: 'Hedgerow',
    payload: postInterventionHedgerowEditPayload,
    validate: validateCreatedHedgerowEdit
  },
  tree: {
    layer: 'trees',
    label: 'Tree',
    payload: postInterventionTreeEditPayload,
    validate: validatePostInterventionTreeEdit
  }
}

function createUpdateFeatureRoute({
  path,
  documentKey,
  featureType = 'habitat'
}) {
  const editType =
    documentKey === 'postIntervention' ? CREATED_EDIT_TYPES[featureType] : null
  return {
    method: 'PUT',
    path,
    options: {
      auth: 'defra-jwt',
      validate: {
        params: projectFeatureIdParams,
        payload: editType?.payload ?? areaHabitatEditPayload
      }
    },
    handler: async (request, _h) => {
      const credentials = request.auth.credentials
      const { projectId, featureId } = request.params
      const { broadType, habitatType, condition } = request.payload

      try {
        return await request.drizzle.transaction((tx) =>
          runUpdate(tx, {
            projectId,
            featureId,
            broadType,
            habitatType,
            condition,
            edits: createdFeatureEdits(request.payload),
            documentKey,
            featureType,
            editType,
            credentials,
            logger: request.logger
          })
        )
      } catch (err) {
        if (err?.isBoom) {
          throw err
        }
        // Drizzle wraps the driver's error, so the SQLSTATE is on its `cause`.
        if (findPostgresError(err)?.code === PG_LOCK_NOT_AVAILABLE) {
          throw Boom.conflict('Another edit for this project is in progress')
        }
        throw err
      }
    }
  }
}

const updateAreaHabitat = createUpdateFeatureRoute({
  path: '/projects/{projectId}/habitats/{featureId}',
  documentKey: 'baseline'
})

const updatePostInterventionAreaHabitat = createUpdateFeatureRoute({
  path: '/projects/{projectId}/post-intervention/habitats/{featureId}',
  documentKey: 'postIntervention'
})

function createdFeatureEdits(payload) {
  if (!Object.hasOwn(payload, 'ref')) {
    return {}
  }
  return {
    ref: payload.ref,
    strategicSignificance: payload.strategicSignificance,
    advanceYears: payload.advanceYears,
    delayYears: payload.delayYears,
    // Left out when not sent, so the stored value is kept.
    ...Object.fromEntries(
      ['watercourseEncroachment', 'riparianEncroachment', 'comment', 'treeSize']
        .filter((field) => Object.hasOwn(payload, field))
        .map((field) => [field, payload[field]])
    )
  }
}

async function persistFeatureEdit(
  tx,
  { projectId, previousProject, result, documentKey, actorId }
) {
  await setProjectFeature(tx, projectId, {
    documentKey,
    layer: result.layer,
    index: result.index,
    feature: result.feature,
    unitsTotals: result.unitsTotals,
    tradingRules: result.tradingRules,
    lostHabitats: result.lostHabitats,
    baselineOutcomes: result.baselineOutcomes,
    habitatSizes: result.habitatSizes,
    postIntervention: result.postIntervention,
    actorId
  })
  await setGeometryRefs(
    tx,
    projectId,
    listRenamedRefs(previousProject ?? {}, {
      documentKey,
      layer: result.layer,
      feature: result.feature,
      postIntervention: result.postIntervention
    })
  )
}

function assertSuccessfulFeatureEdit(result, projectId, featureId, label) {
  if (
    result.status === APPLY_RESULT.FEATURE_NOT_FOUND ||
    result.status === APPLY_RESULT.FEATURE_WRONG_TYPE
  ) {
    throw Boom.notFound(
      `${label} ${featureId} not found in project ${projectId}`
    )
  }
  if (result.status === APPLY_RESULT.OUT_OF_SCOPE) {
    throw outOfScopeDistinctivenessError(result.distinctiveness)
  }
  if (result.status === APPLY_RESULT.INVALID_ENHANCEMENT) {
    throw invalidEnhancementError(result.rule)
  }
  if (result.status === APPLY_RESULT.INVALID_DEGRADE) {
    throw invalidDegradeError(result.rule, result.type)
  }

  if (result.status !== APPLY_RESULT.OK) {
    throw featureNotEditableError(
      `This ${label.toLowerCase()} edit is not supported`
    )
  }
}

async function runUpdate(
  tx,
  {
    projectId,
    featureId,
    broadType,
    habitatType,
    condition,
    edits,
    documentKey,
    featureType,
    editType,
    credentials,
    logger
  }
) {
  // Cap the wait on the project row lock so a stuck or pathologically slow
  // concurrent edit can't hang this request indefinitely.
  await tx.execute(sql`SET LOCAL lock_timeout = '5s'`)

  // SELECT ... FOR UPDATE serializes concurrent edits to the same project:
  // without it, two concurrent PUTs to different features in the same
  // project would each read the JSONB, mutate locally, and write back —
  // last-write-wins drops one edit. Mirrors src/routes/habitats.js +
  // src/routes/baseline.js.
  const [stored] = await tx
    .select()
    .from(projects)
    .where(and(eq(projects.id, projectId), visibleToUser(credentials)))
    .for('update')
    .limit(1)
  if (!stored) {
    throw Boom.notFound(`Project ${projectId} not found`)
  }
  const row = { ...stored, project: projectWithoutRetiredKeys(stored.project) }

  let resolvedEdits = { ...edits, broadType, habitatType, condition }
  if (editType) {
    const feature = row.project?.postIntervention?.[editType.layer]?.find(
      (f) => f.featureId === featureId
    )
    if (feature) {
      resolvedEdits = editType.validate(feature, resolvedEdits) ?? resolvedEdits
    }
  }

  const result = applyFeatureUpdate(row.project ?? {}, {
    featureId,
    edits: resolvedEdits,
    expectedType: featureType,
    documentKey,
    logger
  })
  assertSuccessfulFeatureEdit(
    result,
    projectId,
    featureId,
    editType?.label ?? 'Habitat'
  )

  await persistFeatureEdit(tx, {
    projectId,
    previousProject: row.project,
    result,
    documentKey,
    actorId: credentials.sub
  })

  return result.feature
}

/**
 * @openapi
 * /projects/{projectId}/post-intervention/hedgerows/{featureId}:
 *   put:
 *     tags: [Habitats]
 *     summary: Save a Created or Enhanced hedgerow's reference, habitat type, target condition, strategic significance and timing
 *     description: Omitted timing fields retain the stored values; explicit null clears them. An omitted condition retains the stored condition only when the habitat type is unchanged; null clears it. New timing selections must be integer years 0 to 30 or 30+.
 *     parameters:
 *       - $ref: '#/components/parameters/ProjectId'
 *       - $ref: '#/components/parameters/FeatureId'
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [ref]
 *             properties:
 *               ref: { type: string }
 *               habitatType: { type: string, nullable: true }
 *               condition: { type: string, nullable: true }
 *               strategicSignificance: { type: string, nullable: true }
 *               advanceYears: { nullable: true, oneOf: [{ type: integer, minimum: 0, maximum: 30 }, { type: string, enum: ['30+'] }] }
 *               delayYears: { nullable: true, oneOf: [{ type: integer, minimum: 0, maximum: 30 }, { type: string, enum: ['30+'] }] }
 *               comment: { type: string, nullable: true, description: 'Supporting information of a Created or Enhanced hedgerow (BMD-1153, BMD-1190). Omit to keep the stored comment. Blank or whitespace-only is stored as null, and line breaks as LF. Invalid UTF-8, or more than 999 characters after trimming, is a 400.' }
 *     responses:
 *       200:
 *         description: Updated hedgerow, with recalculated units, status and project totals
 *       400:
 *         description: Invalid reference, choices or timing, or a hedgerow that is neither Created nor Enhanced
 *       422:
 *         description: An Enhanced hedgerow's choice that is not a valid enhancement of its baseline (code ENHANCEMENT_NOT_VALID; rule offered-enhancement for a choice /reference/hedgerow-enhancement does not list), or the edit leaves a hedgerow Created in its baseline parent's own type, with no delay, not in a lower condition or not created 30+ years in advance (code HABITAT_DEGRADE_NOT_VALID, rule degrade-worse-condition or degrade-advance-30-plus)
 *       401:
 *         description: Authentication required
 *       404:
 *         description: Project or hedgerow not found
 *       409:
 *         description: Another edit for this project is in progress
 */
export const updatePostInterventionHedgerow = createUpdateFeatureRoute({
  path: '/projects/{projectId}/post-intervention/hedgerows/{featureId}',
  documentKey: 'postIntervention',
  featureType: 'hedgerow'
})

/**
 * @openapi
 * /projects/{projectId}/post-intervention/trees/{featureId}:
 *   put:
 *     tags: [Habitats]
 *     summary: Save a Created or Enhanced individual tree's reference, habitat type, target condition, strategic significance and timing
 *     description: |
 *       Takes the Created area habitat payload, for a Created or an Enhanced
 *       tree. The tree stays a tree: broadType must be Individual
 *       trees, and habitatType Urban tree or Rural tree. An Enhanced tree
 *       keeps its baseline tree's setting, so its habitatType must be the one
 *       stored, and its target condition must be better than its baseline
 *       condition (the options /reference/tree-enhancement gives). A blank condition
 *       saves the tree Incomplete with zero units. The tree's size is its size
 *       class times its Count. A BNG Service template upload's Created tree
 *       can be given another size class (`treeSize`), and is priced at its
 *       area; an Enhanced tree keeps its baseline tree's. A change of size
 *       class, or between Urban tree and Rural tree, moves the tree sizes. Omitted timing fields retain
 *       the stored values; explicit null clears them. New timing selections
 *       must be integer years 0 to 30 or 30+.
 *     parameters:
 *       - $ref: '#/components/parameters/ProjectId'
 *       - $ref: '#/components/parameters/FeatureId'
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [ref, broadType, habitatType, condition]
 *             properties:
 *               ref: { type: string }
 *               broadType: { type: string, enum: ['Individual trees'] }
 *               habitatType: { type: string, enum: ['Urban tree', 'Rural tree'] }
 *               condition: { type: string, nullable: true }
 *               strategicSignificance: { type: string, nullable: true, description: 'An option returned by /reference/tree-creation, or null for an incomplete edit.' }
 *               advanceYears: { nullable: true, oneOf: [{ type: integer, minimum: 0, maximum: 30 }, { type: string, enum: ['30+'] }] }
 *               delayYears: { nullable: true, oneOf: [{ type: integer, minimum: 0, maximum: 30 }, { type: string, enum: ['30+'] }] }
 *               treeSize: { type: string, nullable: true, enum: [Small, Medium, Large, Very large], description: 'A Created tree''s planted size class. Omit to keep the stored one; blank or null clears it, saving the tree Incomplete with null units and its area unchanged (BMD-1129).' }
 *               comment: { type: string, nullable: true, description: 'Supporting information of a Created or Enhanced tree (BMD-1153, BMD-1190). Omit to keep the stored comment. Blank or whitespace-only is stored as null, and line breaks as LF. Invalid UTF-8, or more than 999 characters after trimming, is a 400.' }
 *     responses:
 *       200:
 *         description: Updated tree, with recalculated units, status and project totals
 *       400:
 *         description: Invalid reference, choices or timing (code FEATURE_NOT_EDITABLE for a non-tree habitat, a Retained tree, an Enhanced tree given another setting or size class, or a legacy upload's tree given another size class)
 *       401:
 *         description: Authentication required
 *       404:
 *         description: Project or tree not found
 *       422:
 *         description: An Enhanced tree's target condition is not better than its baseline condition (code ENHANCEMENT_NOT_VALID, rule tree-better-condition), or the edit leaves an Existing tree Created over its baseline tree, with no delay, not in a lower condition or not created 30+ years in advance (code TREE_DEGRADE_NOT_VALID, rule degrade-worse-condition or degrade-advance-30-plus)
 *       409:
 *         description: Another edit for this project is in progress
 */
export const updatePostInterventionTree = createUpdateFeatureRoute({
  path: '/projects/{projectId}/post-intervention/trees/{featureId}',
  documentKey: 'postIntervention',
  featureType: 'tree'
})

export { updateAreaHabitat, updatePostInterventionAreaHabitat }

/**
 * @openapi
 * /projects/{projectId}/post-intervention/watercourses/{featureId}:
 *   put:
 *     tags: [Habitats]
 *     summary: Save Created watercourse reference, habitat type, target condition, strategic significance and timing
 *     description: Omitted timing and encroachment fields retain the stored values; explicit null clears them. An omitted condition retains the stored condition only when the habitat type is unchanged; null clears it. New timing selections must be integer years 0 to 30 or 30+.
 *     parameters:
 *       - $ref: '#/components/parameters/ProjectId'
 *       - $ref: '#/components/parameters/FeatureId'
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [ref]
 *             properties:
 *               ref: { type: string }
 *               habitatType: { type: string, nullable: true }
 *               condition: { type: string, nullable: true }
 *               watercourseEncroachment: { type: string, nullable: true }
 *               riparianEncroachment: { type: string, nullable: true }
 *               strategicSignificance: { type: string, nullable: true }
 *               advanceYears: { nullable: true, oneOf: [{ type: integer, minimum: 0, maximum: 30 }, { type: string, enum: ['30+'] }] }
 *               delayYears: { nullable: true, oneOf: [{ type: integer, minimum: 0, maximum: 30 }, { type: string, enum: ['30+'] }] }
 *               comment: { type: string, nullable: true, description: 'Supporting information (BMD-1153). Omit to keep the stored comment. Blank or whitespace-only is stored as null, and line breaks as LF. Invalid UTF-8, or more than 999 characters after trimming, is a 400.' }
 *     responses:
 *       200:
 *         description: Updated watercourse, with recalculated units, status and project totals
 *       400:
 *         description: Invalid reference, choices, timing, or non-Created watercourse
 *       401:
 *         description: Authentication required
 *       404:
 *         description: Project or watercourse not found
 *       409:
 *         description: Another edit for this project is in progress
 */
export const updatePostInterventionWatercourse = createUpdateFeatureRoute({
  path: '/projects/{projectId}/post-intervention/watercourses/{featureId}',
  documentKey: 'postIntervention',
  featureType: 'watercourse'
})
