import { eq } from 'drizzle-orm'

import { assignFeatureIds } from '../../validation/geopackage/assign-feature-ids.js'
import { buildFeatureIdByRef } from '../../validation/geopackage/carry-forward-feature-ids.js'
import { linkToParents } from '../../validation/geopackage/service-template/lineage/link-parents.js'
import { applyLineageOutcomes } from '../../utilities/enrichment/post-intervention/lineage-outcomes.js'
import { enrichBaselineDocumentWithUnits } from '../../utilities/enrichment/baseline/enrich-baseline-units.js'
import { postInterventionEnrichOptions } from '../../utilities/enrichment/post-intervention/post-intervention-enrich-options.js'
import { enrichPostInterventionDocumentWithUnits } from '../../utilities/enrichment/post-intervention/enrich-post-intervention-units.js'
import { extractHabitatData } from '../../validation/geopackage/baseline/extract-habitat-data.js'
import {
  extractPostIntervention,
  filterLostPostInterventionLayers
} from '../../validation/geopackage/post-intervention/extract-post-intervention.js'
import { rejectInvalidEnhancements } from '../../validation/geopackage/post-intervention/reject-invalid-enhancements.js'
import { refuseUnenhanceableFeatures } from '../../validation/geopackage/post-intervention/refuse-unenhanceable-baselines.js'
import { refuseIncompleteBaselines } from '../../validation/geopackage/post-intervention/refuse-incomplete-baselines.js'
import {
  ERROR_CODES,
  makeError,
  makeMetadataError
} from '../../validation/geopackage/errors.js'
import {
  habitatDataSchema,
  postInterventionDataSchema
} from '../../validation/project.js'
import { HTTP_STATUS } from '../../common/helpers/http/status-codes.js'
import { projects } from '../../db/schema/index.js'
import { projectWithoutRetiredKeys } from '../../db/retired-keys.js'
import {
  attachGeometrySizes,
  calculateHabitatSizes
} from './calculate-habitat-sizes.js'
import { normaliseProposedCombinations } from '../../validation/geopackage/post-intervention/normalise-proposed-combinations.js'
import { normaliseImportedCombinations } from '../../validation/geopackage/normalise-imported-combinations.js'
import { normaliseImportedDocument } from '../../validation/geopackage/normalise-imported-attributes.js'
import { enforceRequiredAttributeCompleteness } from '../../utilities/enrichment/shared/required-attribute-completeness.js'
import { persistCombinedUpload, persistUpload } from './persist-upload.js'
import { metricsMillis } from '../../common/helpers/metrics.js'
import { PERFORMANCE_METRIC } from '../../common/helpers/metric-names.js'
import {
  logPerf,
  perfNow,
  msSince
} from '../../common/helpers/perf-evidence.js'

const POST_INTERVENTION_DOCUMENT_KEY = 'postIntervention'

/**
 * Record one save-stage duration as both a `pipeline-inline` evidence line (for
 * log search, keyed by uploadId) and an EMF duration metric (for the Grafana
 * dashboard, dimensioned only by documentKey). See recordStage in
 * src/routes/validate-geopackage-metrics.js for why both exist.
 *
 * @param {{ info?: Function }} logger
 * @param {string} metricName one of PERFORMANCE_METRIC
 * @param {number} durationMs
 * @param {object} fields evidence-line fields (must include `stage`)
 * @param {string} documentKey
 */
async function recordSaveStage(
  logger,
  metricName,
  durationMs,
  fields,
  documentKey
) {
  logPerf(logger, 'pipeline-inline', { ...fields, elapsedMs: durationMs })
  await metricsMillis(metricName, durationMs, { documentKey })
}

/**
 * Run one save stage, timing it and recording the duration via
 * {@link recordSaveStage}. The stage is always recorded, including when it
 * produces a failure the caller turns into an error response — a slow stage is
 * evidence whether or not it succeeded.
 *
 * @param {{ logger: { info?: Function }, metricName: string, stage: string, uploadId: string, documentKey: string }} stage
 * @param {() => T | Promise<T>} run the stage's work
 * @returns {Promise<T>} whatever `run` returned
 * @template T
 */
async function timeSaveStage(
  { logger, metricName, stage, uploadId, documentKey },
  run
) {
  const start = perfNow()
  const result = await run()
  await recordSaveStage(
    logger,
    metricName,
    msSince(start),
    { uploadId, stage },
    documentKey
  )
  return result
}

function extractBaselineDocument(layers, meta) {
  return extractHabitatData(layers, { ...meta, variant: 'baseline' })
}

const SAVE_HANDLERS_BY_DOCUMENT_KEY = Object.freeze({
  baseline: Object.freeze({
    extractDocument: extractBaselineDocument,
    enrichDocument: enrichBaselineDocumentWithUnits,
    documentSchema: habitatDataSchema
  }),
  postIntervention: Object.freeze({
    extractDocument: extractPostIntervention,
    // Import only: an edit or a baseline re-derive never re-checks them. A
    // file it refuses is not saved at all; checkDocument then nulls what is
    // left for the user to fix.
    refuseDocument: refuseUnenhanceableFeatures,
    checkDocument: rejectInvalidEnhancements,
    enrichDocument: enrichPostInterventionDocumentWithUnits,
    documentSchema: postInterventionDataSchema
  })
})

/**
 * Read the project's currently stored JSONB document, for the featureId
 * carry-forward. A post-intervention upload replaces both subtrees, so it
 * carries ids forward from each. One read covers both.
 *
 * @param {import('drizzle-orm/node-postgres').NodePgDatabase} drizzle
 * @param {string} projectId
 * @returns {Promise<object | undefined>}
 */
async function fetchStoredProject(drizzle, projectId) {
  const [row] = await drizzle
    .select({ project: projects.project })
    .from(projects)
    .where(eq(projects.id, projectId))
    .limit(1)
  return projectWithoutRetiredKeys(row?.project)
}

/**
 * @param {object} config
 */
export function saveHandlersForConfig(config) {
  const handlers = SAVE_HANDLERS_BY_DOCUMENT_KEY[config.projectDocumentKey]
  if (handlers) {
    return handlers
  } else {
    throw new Error(
      `Unsupported projectDocumentKey: ${config.projectDocumentKey}`
    )
  }
}

/**
 * @param {object} layers
 * @param {object|undefined} storedProject
 * @param {string} projectDocumentKey
 * @param {object} [geometrySizes] per-feature measurements from the geometry
 *   engine, keyed by position within the layer
 */
export function layersForUpload(
  layers,
  storedProject,
  projectDocumentKey,
  geometrySizes
) {
  const featureIdByRef = buildFeatureIdByRef(
    storedProject?.[projectDocumentKey]
  )
  if (projectDocumentKey === POST_INTERVENTION_DOCUMENT_KEY) {
    // Sizes are stamped on BEFORE the post-intervention Lost filter, because they
    // are keyed by a feature's position and that filter renumbers what is left.
    // Ids stay on the unfiltered layers: a Lost row and the Created row that
    // replaces it share a ref, and both belong in this document.
    const layersWithSizes = attachGeometrySizes(
      assignFeatureIds(layers, featureIdByRef),
      geometrySizes
    )
    return {
      layersWithIds: layersWithSizes,
      layersForSizing: filterLostPostInterventionLayers(layersWithSizes)
    }
  }
  const baselineLayers = assignFeatureIds(
    attachGeometrySizes(layers, geometrySizes),
    featureIdByRef
  )
  return { layersWithIds: baselineLayers, layersForSizing: baselineLayers }
}

/**
 * The baseline a combined (baseline + post-intervention) upload saves, or
 * undefined for an upload of one document.
 *
 * The file holds its baseline in tables of its own, read at the route as
 * `context.baselineStage`; they are taken exactly as the baseline endpoint
 * takes them, with ids carried forward from the stored baseline.
 *
 * @param {object|undefined} storedProject
 * @param {{ baselineStage?: { layers: object, geometrySizes?: object } }} context
 * @param {string} projectDocumentKey
 * @returns {object|undefined}
 * @throws {Error} for a post-intervention upload with no `baselineStage`
 */
function combinedBaselineLayers(storedProject, context, projectDocumentKey) {
  if (projectDocumentKey !== POST_INTERVENTION_DOCUMENT_KEY) {
    return undefined
  }
  const { baselineStage } = context
  if (!baselineStage?.layers) {
    // The format gate gives every post-intervention upload its Baseline
    // tables; a caller that reads none has skipped it.
    throw new Error(
      'A post-intervention upload must carry its Baseline tables (baselineStage)'
    )
  }
  return layersForUpload(
    baselineStage.layers,
    storedProject,
    BASELINE_DOCUMENT_CONFIG.projectDocumentKey,
    baselineStage.geometrySizes
  ).layersWithIds
}

/**
 * Size the upload's layers, and a combined upload's baseline's.
 *
 * Synchronous now: it reads measurements the validation worker already made,
 * and throws if any are missing rather than persisting a document with half
 * its habitats unsized. The error is handed back, for the route to answer.
 *
 * @returns {{ habitatSizes?: object, baselineHabitatSizes?: object, sizingError?: Error }}
 */
function sizeUploadedHabitats({ layersForSizing, baselineLayers }) {
  try {
    return {
      habitatSizes: calculateHabitatSizes(layersForSizing),
      baselineHabitatSizes: baselineLayers
        ? calculateHabitatSizes(baselineLayers)
        : undefined
    }
  } catch (err) {
    return { sizingError: err }
  }
}

/**
 * @param {object} args
 * @param {object} [args.baselineDocument] the baseline a post-intervention
 *   document is enriched against; defaults to the stored baseline
 * @returns {{ document: object, geometries: object, schemaError?: object, validationError?: object | object[] }}
 *   `validationError` when the handlers refuse the file, which is then
 *   neither enriched nor schema-checked: an error, or one for each reason
 */
export function extractAndValidateDocument({
  handlers,
  layersWithIds,
  storedProject,
  context,
  logger,
  config,
  habitatSizes,
  baselineDocument = storedProject?.baseline
}) {
  const { uploadId, filename, fileSize, template } = context
  const meta = { uploadId, filename, fileSize, template, habitatSizes }
  const { document, geometries } = handlers.extractDocument(layersWithIds, meta)
  normaliseImportedDocument(
    document,
    config.projectDocumentKey === POST_INTERVENTION_DOCUMENT_KEY
  )
  const normaliseCombinations =
    config.projectDocumentKey === POST_INTERVENTION_DOCUMENT_KEY
      ? normaliseProposedCombinations
      : normaliseImportedCombinations
  normaliseCombinations(document)
  // The file names each row's parent, so its post-intervention features are
  // linked to the baseline saved with them before they are priced, and what
  // each parent loses is recorded (BMD-1083).
  if (config.projectDocumentKey === POST_INTERVENTION_DOCUMENT_KEY) {
    linkToParents(document, baselineDocument)
    applyLineageOutcomes(document, baselineDocument, logger)
  }
  const validationError = handlers.refuseDocument?.(document, baselineDocument)
  if (validationError) {
    return { document, geometries, validationError }
  }
  handlers.checkDocument?.(document, logger)
  const enrichOptions =
    config.projectDocumentKey === POST_INTERVENTION_DOCUMENT_KEY
      ? postInterventionEnrichOptions(baselineDocument)
      : {}
  handlers.enrichDocument(document, logger, enrichOptions)
  enforceRequiredAttributeCompleteness(
    document,
    config.projectDocumentKey === POST_INTERVENTION_DOCUMENT_KEY
  )
  const { error } = handlers.documentSchema.validate(document, {
    allowUnknown: true
  })
  return { document, geometries, schemaError: error }
}

const BASELINE_DOCUMENT_CONFIG = Object.freeze({
  projectDocumentKey: 'baseline'
})

// The baseline checks refuse an empty Area Habitats Baseline table first
// (NO_HABITAT_AREAS), so this is a backstop that keeps the stored baseline
// from being wiped.
const NO_READ_BASELINE_HABITATS_MESSAGE =
  'The Area Habitats Baseline table in this file has no habitats, so it cannot replace the project baseline'

function baselineHasAreaHabitats(document) {
  return Array.isArray(document?.habitats) && document.habitats.length > 0
}

/**
 * Extract, enrich and schema-check the upload. A post-intervention upload
 * yields two documents: the baseline read from the file's Baseline tables,
 * then the post-intervention document enriched against that baseline — not
 * the stored one, which the same transaction is about to replace.
 *
 * @returns {{ schemaError?: object, validationError?: object | object[], document?: object, geometries?: object, baseline?: object, postIntervention?: object }}
 */
function extractUploadDocuments(sized, context, logger, config) {
  const { layersWithIds, baselineLayers, storedProject } = sized
  const shared = { storedProject, context, logger }
  if (!baselineLayers) {
    return extractAndValidateDocument({
      ...shared,
      handlers: saveHandlersForConfig(config),
      layersWithIds,
      config,
      habitatSizes: sized.habitatSizes
    })
  }
  const baseline = extractAndValidateDocument({
    ...shared,
    handlers: SAVE_HANDLERS_BY_DOCUMENT_KEY.baseline,
    layersWithIds: baselineLayers,
    config: BASELINE_DOCUMENT_CONFIG,
    habitatSizes: sized.baselineHabitatSizes
  })
  if (baseline.schemaError) {
    return { schemaError: baseline.schemaError }
  }
  // Writing a baseline with no area habitats would delete the stored
  // baseline and every feature edit on it.
  if (!baselineHasAreaHabitats(baseline.document)) {
    return {
      validationError: makeError(
        ERROR_CODES.NO_DERIVED_BASELINE_HABITATS,
        NO_READ_BASELINE_HABITATS_MESSAGE,
        { variants: ['read'] }
      )
    }
  }
  // The baseline cannot be edited once a post-intervention file is saved
  // with it (BMD-1194), so an incomplete one could never be completed
  // (BMD-1195). A baseline-only upload never reaches here.
  const incompleteBaseline = refuseIncompleteBaselines(baseline.document)
  if (incompleteBaseline) {
    return { validationError: incompleteBaseline }
  }
  const postIntervention = extractAndValidateDocument({
    ...shared,
    handlers: saveHandlersForConfig(config),
    layersWithIds,
    config,
    habitatSizes: sized.habitatSizes,
    baselineDocument: baseline.document
  })
  if (postIntervention.validationError) {
    return { validationError: postIntervention.validationError }
  }
  return {
    schemaError: postIntervention.schemaError,
    baseline,
    postIntervention
  }
}

async function persistExtractedUpload(
  drizzle,
  projectId,
  extracted,
  { uploadId, credentials, logger, config }
) {
  if (extracted.baseline) {
    await persistCombinedUpload(
      drizzle,
      projectId,
      {
        baseline: extracted.baseline,
        postIntervention: extracted.postIntervention
      },
      { uploadId, logger, credentials, uploadLabel: config.uploadLabel }
    )
    return
  }
  await persistUpload(
    drizzle,
    projectId,
    extracted.document,
    extracted.geometries,
    {
      uploadId,
      logger,
      credentials,
      projectDocumentKey: config.projectDocumentKey,
      uploadLabel: config.uploadLabel
    }
  )
}

/** Runs a stage with nothing around it: the default for buildUploadDocuments. */
function runUntimed(_stage, run) {
  return run()
}

/**
 * Build the documents an upload saves, without saving them: feature ids,
 * the baseline a post-intervention file replaces the stored one with,
 * sizing, then extraction, enrichment and the schema checks
 * ({@link extractUploadDocuments}). No database, S3 or Hapi.
 *
 * saveUploadForProject calls it before it persists the result, and so does
 * importUploadFile, which the metric comparison in bng-metric-harness calls
 * to import a file exactly as an upload does (BMD-1036). One function for
 * both is what keeps the comparison from drifting from the route.
 *
 * @param {object} layers the accepted file, read in `serialised` mode
 * @param {object|undefined} storedProject the project as stored before this upload
 * @param {{ uploadId?: string | null, filename?: string | null, fileSize?: number | null, geometrySizes?: object, template?: { name: string, version: string }, baselineStage?: { layers: object, geometrySizes?: object } }} context
 * @param {{ logger: object, config: { projectDocumentKey: string }, runStage?: (stage: 'sizing' | 'enrich', run: Function) => Promise<object> }} options
 *   `runStage` wraps each stage; the route times them
 * @returns {Promise<{ sizingError?: Error, schemaError?: object, validationError?: object | object[], document?: object, geometries?: object, baseline?: object, postIntervention?: object }>}
 *   `baseline` and `postIntervention` for a post-intervention upload, which
 *   replaces both; `document` for a baseline upload
 */
export async function buildUploadDocuments(
  layers,
  storedProject,
  context,
  { logger, config, runStage = runUntimed }
) {
  const { projectDocumentKey } = config
  const { layersWithIds, layersForSizing } = layersForUpload(
    layers,
    storedProject,
    projectDocumentKey,
    context.geometrySizes
  )
  const baselineLayers = combinedBaselineLayers(
    storedProject,
    context,
    projectDocumentKey
  )

  // Kept as a timed stage even though it no longer does any real work — the
  // measurements now arrive with the validation verdict, so this is a map over
  // features rather than the second PostGIS round trip it used to be. The metric
  // stays so the drop is visible on the dashboard rather than silently vanishing.
  const sizing = await runStage('sizing', () =>
    sizeUploadedHabitats({ layersForSizing, baselineLayers })
  )
  if (sizing.sizingError) {
    return { sizingError: sizing.sizingError }
  }

  // Evidence (Item 8 — extract and engine enrichment loop every feature inline):
  // fully synchronous, so this blocks the event loop for its whole duration.
  return runStage('enrich', () =>
    extractUploadDocuments(
      {
        layersWithIds,
        baselineLayers,
        storedProject,
        habitatSizes: sizing.habitatSizes,
        baselineHabitatSizes: sizing.baselineHabitatSizes
      },
      context,
      logger,
      config
    )
  )
}

/** The performance metric each buildUploadDocuments stage is recorded as. */
const SAVE_STAGE_METRICS = Object.freeze({
  sizing: PERFORMANCE_METRIC.sizingMs,
  enrich: PERFORMANCE_METRIC.enrichMs
})

/**
 * Why buildUploadDocuments could not build an upload's documents, or null
 * when it could: the errors the upload answers with, and how to answer.
 *
 * The one place a refusal becomes errors. The validate route answers with
 * it, and so does importUploadFile, so a new way to refuse an upload cannot
 * reach one and not the other.
 *
 * @param {{ sizingError?: Error, schemaError?: object, validationError?: { code: string, message: string } | Array<{ code: string, message: string }> }} extracted
 * @returns {{ errors: Array<{ code: string, message: string }>, internal: boolean, reason: string, message: string } | null}
 *   `internal` for a failure of the service's own, answered 500 and logged as
 *   an error; `reason` and `message` say what to log
 */
export function uploadRefusal(extracted) {
  if (extracted.sizingError) {
    return {
      errors: [
        makeError(
          ERROR_CODES.SIZING_FAILED,
          'Unable to calculate habitat sizes'
        )
      ],
      internal: true,
      reason: 'sizing failed for',
      message: extracted.sizingError.message
    }
  }
  if (extracted.schemaError) {
    return {
      errors: [makeMetadataError(extracted.schemaError)],
      internal: false,
      reason: 'document schema rejected',
      message: extracted.schemaError.message
    }
  }
  if (extracted.validationError) {
    // A check that refuses a file for more than one reason sends an error
    // for each (refuseUnenhanceableFeatures).
    const errors = [extracted.validationError].flat()
    return {
      errors,
      internal: false,
      reason: 'upload rejected',
      message: errors.map((error) => error.message).join('; ')
    }
  }
  return null
}

/**
 * Answer an upload whose documents could not be built, or null when they
 * were.
 */
function refusedUploadResponse(extracted, { logger, routeName, uploadId, h }) {
  const refusal = uploadRefusal(extracted)
  if (!refusal) {
    return null
  }
  const line = `${routeName} - ${refusal.reason} uploadId ${uploadId}: ${refusal.message}`
  if (!refusal.internal) {
    logger.info(line)
    return h.response({ valid: false, errors: refusal.errors })
  }
  logger.error(line)
  return h
    .response({ valid: false, errors: refusal.errors })
    .code(HTTP_STATUS.INTERNAL_SERVER_ERROR)
}

/**
 * Sizes, extracts, validates against the Joi schema, and persists the upload
 * document for a known-valid set of layers. Returns a Hapi response on any
 * recoverable error, or `null` on success.
 *
 * @param {{ drizzle: import('drizzle-orm/node-postgres').NodePgDatabase, logger: { info: Function, error: Function, warn: Function } }} deps
 * @param {string} projectId
 * @param {object} layers
 * @param {{ uploadId: string, credentials: { sub: string }, filename?: string | null, fileSize?: number | null, geometrySizes?: object, template?: { name: string, version: string }, baselineStage?: { layers: object, geometrySizes?: object } }} context
 *   `template` names the BNG Service template and version the file was read
 *   in, and is stored on each document; `baselineStage` is a template file's
 *   Baseline tables, which a combined upload saves as its baseline
 * @param {import('@hapi/hapi').ResponseToolkit} h
 * @param {object} config
 */
export async function saveUploadForProject(
  deps,
  projectId,
  layers,
  context,
  h,
  config
) {
  const { drizzle, logger } = deps
  const { uploadId } = context
  const stageContext = {
    logger,
    uploadId,
    documentKey: config.projectDocumentKey
  }
  // Reuse the featureIds already stored for this document wherever the incoming
  // `ref` matches, so a re-upload updates the downstream relational rows rather
  // than replacing them wholesale. This read sits outside the FOR UPDATE lock
  // taken later in persistUpload: a concurrent upload could make it stale,
  // but the worst outcome is a fresh UUID where one could have been reused, and
  // concurrent uploads for the same project already 409 on the lock timeout.
  const storedProject = await fetchStoredProject(drizzle, projectId)
  const extracted = await buildUploadDocuments(layers, storedProject, context, {
    logger,
    config,
    runStage: (stage, run) =>
      timeSaveStage(
        { ...stageContext, metricName: SAVE_STAGE_METRICS[stage], stage },
        run
      )
  })
  const refused = refusedUploadResponse(extracted, {
    logger,
    routeName: config.routeName,
    uploadId,
    h
  })
  if (refused) {
    return refused
  }

  // Evidence (Item 1): the persist transaction — batched geometry inserts plus
  // the JSONB document update — still on the same request handler.
  await timeSaveStage(
    {
      ...stageContext,
      metricName: PERFORMANCE_METRIC.persistMs,
      stage: 'persist'
    },
    () =>
      persistExtractedUpload(drizzle, projectId, extracted, {
        uploadId,
        credentials: context.credentials,
        logger,
        config
      })
  )
  return null
}
