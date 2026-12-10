import Boom from '@hapi/boom'
import { and, eq, sql } from 'drizzle-orm'

import { projects } from '../db/schema/index.js'
import { setProjectFeature } from '../db/persist-project.js'
import { setGeometryRefs } from '../db/feature-geometry-refs.js'
import { visibleToUser } from '../db/project-visibility.js'
import { PG_LOCK_NOT_AVAILABLE } from '../db/postgres-error-codes.js'
import { findPostgresError } from '../db/describe-database-error.js'
import {
  APPLY_RESULT,
  applyFeatureUpdate
} from '../utilities/features/apply-feature-update.js'
import {
  RETAINED_REF_RESULT,
  applyRetainedRefEdit
} from '../utilities/features/apply-retained-ref-edit.js'
import { listRenamedRefs } from '../utilities/features/renamed-refs.js'
import { outOfScopeDistinctivenessError } from './out-of-scope-error.js'
import { featureNotEditableError } from './feature-not-editable-error.js'
import { refInUseError } from './ref-in-use-error.js'
import {
  featureEditPayload,
  projectFeatureIdParams,
  retainedRefEditPayload
} from './shared-params.js'
import {
  baselineLayerColumns,
  featureByIdColumns,
  postInterventionTemplateColumn,
  readFeatureMatch
} from '../db/project-features.js'
import {
  retainedBaselineComment,
  sharesBaselineComment
} from '../utilities/features/retained-baseline-comment.js'
import { isTemplateUpload } from '../utilities/enrichment/post-intervention/lineage-outcomes.js'

/**
 * @openapi
 * /projects/{projectId}/features/{featureId}:
 *   get:
 *     tags:
 *       - Projects
 *     summary: Get a single baseline feature regardless of layer
 *     description: |
 *       Scans habitats, hedgerows and watercourses and returns the matching
 *       feature with a `type` discriminator. Lets the frontend address any
 *       baseline feature by featureId alone - the data tells the caller what
 *       kind of feature it is.
 *     parameters:
 *       - $ref: '#/components/parameters/ProjectId'
 *       - $ref: '#/components/parameters/FeatureId'
 *     responses:
 *       200:
 *         description: Returns the feature with its type
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 type:
 *                   type: string
 *                   enum: [habitat, tree, verticalHabitat, hedgerow, watercourse]
 *                 feature:
 *                   type: object
 *       404:
 *         description: Project or feature not found
 */
/**
 * @openapi
 * /projects/{projectId}/post-intervention/features/{featureId}:
 *   get:
 *     tags:
 *       - Projects
 *     summary: Get a single post-intervention feature regardless of layer
 *     description: |
 *       Scans post-intervention habitats, hedgerows and watercourses and
 *       returns the matching feature with a `type` discriminator. Lets the
 *       frontend address any post-intervention feature by featureId alone.
 *
 *       A Retained feature also carries `baselineComment`: the comment saved
 *       on the baseline feature it is joined to (BMD-1187), which is the
 *       comment a Retained habitat shows. The join is the re-derive's: by
 *       the parent a BNG Service template row names, otherwise by ref, with
 *       the row's imported baseline values breaking a tie. The row's own
 *       `comment`, which only a template upload sets and a baseline edit
 *       leaves as imported, is not it.
 *     parameters:
 *       - $ref: '#/components/parameters/ProjectId'
 *       - $ref: '#/components/parameters/FeatureId'
 *     responses:
 *       200:
 *         description: Returns the feature with its type
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 type:
 *                   type: string
 *                   enum: [habitat, tree, verticalHabitat, hedgerow, watercourse]
 *                 feature:
 *                   type: object
 *                 baselineComment:
 *                   type: string
 *                   nullable: true
 *                   description: |
 *                     Present for a Retained feature only. The joined
 *                     baseline feature's comment, with line breaks as LF;
 *                     null when it has none, or when no single baseline
 *                     feature can be identified as the row's parcel.
 *       404:
 *         description: Project or feature not found
 */
/**
 * The comment a Retained post-intervention feature shows: its baseline
 * parcel's (BMD-1187). Reads only the feature's own baseline layer.
 *
 * @param {import('@hapi/hapi').Request} request
 * @param {{ projectId: string, found: { key: string, feature: object }, templateUpload: boolean }} params
 * @returns {Promise<string | null>}
 */
async function readRetainedBaselineComment(
  request,
  { projectId, found, templateUpload }
) {
  const rows = await request.drizzle
    .select(baselineLayerColumns({ layer: found.key }))
    .from(projects)
    .where(
      and(eq(projects.id, projectId), visibleToUser(request.auth.credentials))
    )
  return retainedBaselineComment(found.feature, found.key, rows[0]?.features, {
    templateUpload
  })
}

/**
 * @param {{ path: string, documentKey: string, withBaselineComment?: boolean }} params
 *   `withBaselineComment` adds a Retained feature's `baselineComment`
 */
function createGetFeatureRoute({
  path,
  documentKey,
  withBaselineComment = false
}) {
  return {
    method: 'GET',
    path,
    options: {
      auth: 'defra-jwt',
      validate: {
        params: projectFeatureIdParams
      }
    },
    handler: async (request, _h) => {
      const credentials = request.auth.credentials
      const { projectId, featureId } = request.params
      // Item W4: Postgres searches the layers and returns just the matching
      // feature, so the whole document no longer crosses the wire to be parsed
      // here — see the header of src/db/project-features.js. A visible project
      // still returns a row when it holds no such feature, which is what keeps
      // the two 404s apart.
      const columns = featureByIdColumns({ documentKey, featureId })
      if (withBaselineComment) {
        columns.template = postInterventionTemplateColumn()
      }
      const rows = await request.drizzle
        .select(columns)
        .from(projects)
        .where(and(eq(projects.id, projectId), visibleToUser(credentials)))

      if (rows.length === 0) {
        throw Boom.notFound(`Project ${projectId} not found`)
      }

      const found = readFeatureMatch(rows[0], featureId)
      if (!found) {
        throw Boom.notFound(
          `Feature ${featureId} not found in project ${projectId}`
        )
      }
      const response = { type: found.type, feature: found.feature }
      if (withBaselineComment && sharesBaselineComment(found.feature)) {
        response.baselineComment = await readRetainedBaselineComment(request, {
          projectId,
          found,
          templateUpload: isTemplateUpload({ template: rows[0].template })
        })
      }
      return response
    }
  }
}

const getFeature = createGetFeatureRoute({
  path: '/projects/{projectId}/features/{featureId}',
  documentKey: 'baseline'
})

const getPostInterventionFeature = createGetFeatureRoute({
  path: '/projects/{projectId}/post-intervention/features/{featureId}',
  documentKey: 'postIntervention',
  withBaselineComment: true
})

/**
 * @openapi
 * /projects/{projectId}/features/{featureId}:
 *   put:
 *     tags:
 *       - Projects
 *     summary: Save edits to one baseline feature
 *     description: |
 *       Persists the habitat reference (BMD-1061) and the habitat-type /
 *       condition (and broad-type for area habitats) selections, recomputes distinctiveness / condition score / units /
 *       status, refreshes the project-level units totals, then returns
 *       `{ type, feature }`. The feature type is discovered from the data,
 *       so a single endpoint handles habitats, hedgerows and watercourses.
 *       Watercourse edits also persist the watercourse/riparian encroachment
 *       selections and recompute units from the engine's encroachment
 *       multipliers (BMD-597).
 *
 *       `comment` is optional free-text supporting information (BMD-1112);
 *       leaving it out keeps the stored comment. Blank or whitespace-only is
 *       stored as null. Text that is not valid UTF-8, or longer than 999
 *       characters once trimmed, is a 400. Line breaks are stored as LF,
 *       whatever the caller sends. The comment is saved on the baseline
 *       feature only: a Retained post-intervention row's own stored comment,
 *       which only a BNG Service template upload sets, is left as imported,
 *       so a retained habitat's displayed comment must be read from the
 *       baseline feature it is joined to.
 *
 *       `ref` is optional; leaving it out keeps the stored reference. When
 *       sent it is trimmed, and a blank or whitespace-only value, one that is
 *       not valid UTF-8, or one longer than 99 characters is a 400. On a
 *       legacy upload, renaming onto a reference another baseline habitat in
 *       the same layer already carries (hedgerows and watercourses count as
 *       one layer) is a 422 with code HABITAT_REF_IN_USE, because its
 *       post-intervention rows are joined to the baseline by reference. A BNG
 *       Service template upload joins them by id, so there a reference need
 *       not be unique (BMD-1180 AC7). A renamed reference is carried onto the
 *       post-intervention rows joined to the feature, and onto the stored
 *       geometry rows.
 *     parameters:
 *       - $ref: '#/components/parameters/ProjectId'
 *       - $ref: '#/components/parameters/FeatureId'
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               ref:
 *                 type: string
 *                 description: Habitat reference (Parcel Ref)
 *               broadType:
 *                 type: string
 *                 nullable: true
 *               habitatType:
 *                 type: string
 *                 nullable: true
 *               condition:
 *                 type: string
 *                 nullable: true
 *               watercourseEncroachment:
 *                 type: string
 *                 nullable: true
 *               riparianEncroachment:
 *                 type: string
 *                 nullable: true
 *               comment:
 *                 type: string
 *                 nullable: true
 *                 description: >
 *                   Free-text supporting information. Optional; leaving it
 *                   out keeps the stored comment. Blank or whitespace-only
 *                   is stored as null, and line breaks as LF. Invalid UTF-8,
 *                   or more than 999 characters after trimming, is a 400.
 *                   Baseline features only.
 *               treeSize:
 *                 type: string
 *                 nullable: true
 *                 enum: [Small, Medium, Large, Very large]
 *                 description: >
 *                   An individual tree's size class. Optional; leaving it
 *                   out keeps the stored one. Blank or null clears it: the
 *                   tree keeps its area but is saved Incomplete with no
 *                   units (BMD-1117). Only a BNG Service template
 *                   upload's tree takes one: the tree is priced at the size
 *                   class's area, its Retained or Enhanced tree takes it too,
 *                   and the habitat sizes move with it. Sent for any other
 *                   feature, a change is a 400.
 *     responses:
 *       200:
 *         description: Returns the updated feature with its type
 *       400:
 *         description: Invalid payload (e.g. a blank habitat reference), or the edit is not supported for that feature type (e.g. a change that would make a baseline tree a habitat other than an Urban tree or a Rural tree, or a new size class for a legacy upload's tree)
 *       404:
 *         description: Project or feature not found
 *       422:
 *         description: Habitat distinctiveness is out of scope for the BNG Beta service (High / V.High) (code HABITAT_DISTINCTIVENESS_NOT_IN_SCOPE), or, on a legacy upload, the new reference is already used by another habitat in the same layer (code HABITAT_REF_IN_USE)
 *       409:
 *         description: Another edit for this project is in progress
 */
const updateFeature = {
  method: 'PUT',
  path: '/projects/{projectId}/features/{featureId}',
  options: {
    auth: 'defra-jwt',
    validate: {
      params: projectFeatureIdParams,
      payload: featureEditPayload
    }
  },
  handler: (request, _h) =>
    runInEditTransaction(request, (tx, context) =>
      runFeatureUpdate(tx, { ...context, edits: request.payload })
    )
}

/**
 * @openapi
 * /projects/{projectId}/post-intervention/features/{featureId}:
 *   put:
 *     tags:
 *       - Projects
 *     summary: Rename a retained post-intervention habitat
 *     description: |
 *       Saves a new habitat reference for a Retained post-intervention area
 *       habitat, individual tree, hedgerow or watercourse
 *       (BMD-1180), and returns the
 *       post-intervention feature as `{ type, feature }`. Nothing else on a
 *       Retained habitat is editable.
 *
 *       The reference is trimmed, and a blank or whitespace-only value, one
 *       that is not valid UTF-8, or one longer than 99 characters is a 400.
 *
 *       A Retained habitat is joined to its baseline parcel by reference, so
 *       the rename is made to that parcel and carried onto every
 *       post-intervention row joined to it, as a baseline rename is
 *       (BMD-1061). On a legacy upload that rename is refused with a 422
 *       (code HABITAT_REF_IN_USE) when another baseline habitat in the same
 *       layer already carries the new reference (hedgerows and watercourses
 *       count as one layer), as a baseline rename is.
 *
 *       A BNG Service template habitat, which is linked to its parent by id,
 *       or one whose baseline parcel cannot be told apart is renamed alone.
 *       Renaming such a habitat onto a parcel's reference joins it to that
 *       parcel, which is how a mistyped reference is repaired. The stored
 *       geometry rows follow.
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
 *               ref:
 *                 type: string
 *                 description: Habitat reference (Parcel Ref)
 *     responses:
 *       200:
 *         description: Returns the renamed post-intervention feature with its type
 *       400:
 *         description: Invalid payload (e.g. a blank habitat reference), or the feature is not a Retained area habitat, tree, hedgerow or watercourse
 *       404:
 *         description: Project or feature not found
 *       422:
 *         description: The rename goes through the habitat's baseline parcel and another baseline habitat in the same layer already carries the new reference (code HABITAT_REF_IN_USE)
 *       409:
 *         description: Another edit for this project is in progress
 */
const updatePostInterventionFeatureRef = {
  method: 'PUT',
  path: '/projects/{projectId}/post-intervention/features/{featureId}',
  options: {
    auth: 'defra-jwt',
    validate: {
      params: projectFeatureIdParams,
      payload: retainedRefEditPayload
    }
  },
  handler: (request, _h) =>
    runInEditTransaction(request, (tx, context) =>
      runRetainedRefUpdate(tx, { ...context, ref: request.payload.ref })
    )
}

/**
 * Run an edit in its own transaction, turning a lock that could not be taken
 * into a 409.
 *
 * @param {object} request
 * @param {(tx: object, context: object) => Promise<object>} run
 */
async function runInEditTransaction(request, run) {
  const context = {
    ...request.params,
    credentials: request.auth.credentials,
    logger: request.logger
  }
  try {
    return await request.drizzle.transaction((tx) => run(tx, context))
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

/** Lock the project row for the edit, or 404 when the user cannot see it. */
async function lockVisibleProject(tx, projectId, credentials) {
  await tx.execute(sql`SET LOCAL lock_timeout = '5s'`)

  const [row] = await tx
    .select()
    .from(projects)
    .where(and(eq(projects.id, projectId), visibleToUser(credentials)))
    .for('update')
    .limit(1)
  if (!row) {
    throw Boom.notFound(`Project ${projectId} not found`)
  }
  return row
}

/**
 * Write the edited feature, its document's totals and any re-derived
 * post-intervention document, then rename the geometry rows that follow.
 */
async function persistFeatureEdit(
  tx,
  { projectId, project, documentKey, result, actorId }
) {
  await setProjectFeature(tx, projectId, {
    documentKey,
    layer: result.layer,
    index: result.index,
    feature: result.feature,
    unitsTotals: result.unitsTotals,
    habitatSizes: result.habitatSizes,
    postIntervention: result.postIntervention,
    actorId
  })
  await setGeometryRefs(
    tx,
    projectId,
    listRenamedRefs(project, {
      documentKey,
      layer: result.layer,
      feature: result.feature,
      postIntervention: result.postIntervention
    })
  )
}

async function runFeatureUpdate(
  tx,
  { projectId, featureId, edits, credentials, logger }
) {
  const row = await lockVisibleProject(tx, projectId, credentials)

  const result = applyFeatureUpdate(row.project ?? {}, {
    featureId,
    edits,
    logger
  })
  if (result.status === APPLY_RESULT.FEATURE_NOT_FOUND) {
    throw Boom.notFound(
      `Feature ${featureId} not found in project ${projectId}`
    )
  }
  if (result.status === APPLY_RESULT.UNSUPPORTED_TYPE) {
    throw featureNotEditableError(
      `Feature type ${result.type} is not editable via this endpoint`
    )
  }
  if (result.status === APPLY_RESULT.OUT_OF_SCOPE) {
    throw outOfScopeDistinctivenessError(result.distinctiveness)
  }
  if (result.status === APPLY_RESULT.REF_IN_USE) {
    throw refInUseError(result.ref)
  }

  await persistFeatureEdit(tx, {
    projectId,
    project: row.project ?? {},
    documentKey: 'baseline',
    result,
    actorId: credentials.sub
  })

  return { type: result.type, feature: result.feature }
}

async function runRetainedRefUpdate(
  tx,
  { projectId, featureId, ref, credentials, logger }
) {
  const row = await lockVisibleProject(tx, projectId, credentials)

  const result = applyRetainedRefEdit(row.project ?? {}, {
    featureId,
    ref,
    logger
  })
  if (result.status === RETAINED_REF_RESULT.FEATURE_NOT_FOUND) {
    throw Boom.notFound(
      `Feature ${featureId} not found in project ${projectId}`
    )
  }
  if (result.status === RETAINED_REF_RESULT.NOT_RETAINED) {
    throw Boom.badRequest(
      'Only the reference of a Retained area habitat, tree, hedgerow or watercourse can be edited via this endpoint'
    )
  }
  if (result.status === RETAINED_REF_RESULT.REF_IN_USE) {
    throw refInUseError(result.ref)
  }

  await persistFeatureEdit(tx, {
    projectId,
    project: row.project ?? {},
    documentKey: result.documentKey,
    result,
    actorId: credentials.sub
  })

  return { type: result.type, feature: result.postInterventionFeature }
}

export {
  getFeature,
  getPostInterventionFeature,
  updateFeature,
  updatePostInterventionFeatureRef
}
