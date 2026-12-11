import Boom from '@hapi/boom'
import Joi from 'joi'

import {
  waitForUploadReady,
  UploadFailedError,
  UploadTimeoutError
} from '../services/cdp-uploader/cdp-uploader.js'
import {
  downloadFileToTemp,
  S3FileTooLargeError,
  S3TimeoutError
} from '../services/s3/download-file.js'
import { readGeoPackage } from '../validation/geopackage/geopackage.js'
import { runFormatGate } from '../validation/geopackage/format-gate.js'
import { FEATURE_READ_MODE } from '../validation/geopackage/read-feature-tables.js'
import {
  getGeosWorkerPool,
  ValidationUnavailableError
} from '../validation/geopackage/geos/worker-pool.js'
import { getParseBudget } from '../validation/geopackage/parse-budget.js'
import { countFeatures } from '../validation/geopackage/count-features.js'
import {
  checkUploadLayers,
  readUploadForSave
} from '../validation/geopackage/upload-checks.js'
import {
  busyReason,
  respondToBusy,
  respondToUnavailable
} from './validate-geopackage-responses.js'
import {
  recordStage,
  recordValidationMetrics
} from './validate-geopackage-metrics.js'
import { saveUploadForProject } from '../services/upload/save-upload-for-project.js'
import {
  UPLOAD_TYPE,
  checkUploadLocation,
  findUploadForUser,
  uploadStageFor
} from '../services/upload/upload-access.js'
import { recordUploadKey } from '../db/upload-records.js'
import { loggableError } from '../common/helpers/logging/describe-error.js'
import { describeDatabaseError } from '../db/describe-database-error.js'
import { recordSchemaError } from '../db/schema-check.js'
import {
  ERROR_CODES,
  makeError,
  makeMetadataError
} from '../validation/geopackage/errors.js'
import { habitatDataSchema } from '../validation/project.js'
import { createLogger } from '../common/helpers/logging/logger.js'
import { HTTP_STATUS } from '../common/helpers/http/status-codes.js'
import { metricsCounter, metricsByteSize } from '../common/helpers/metrics.js'
import {
  GEOPACKAGE_METRIC,
  PERFORMANCE_METRIC,
  VALIDATION_BUSY_REASON,
  VALIDATION_CATEGORY
} from '../common/helpers/metric-names.js'
import { msSince, perfNow } from '../common/helpers/perf-evidence.js'
// Aliased: every function in this file takes a route `config` object, and the
// application config is a different thing entirely.
import { config as appConfig } from '../config.js'

const logger = createLogger()

async function resolveUploadLocation(uploadId, config) {
  try {
    return await waitForUploadReady(uploadId, {
      timeoutMs: appConfig.get('upload.readyTimeoutMs')
    })
  } catch (err) {
    if (err instanceof UploadTimeoutError) {
      logger.error(
        `${config.routeName}: upload did not become ready for uploadId ${uploadId}: ${err.message}`
      )
      throw Boom.gatewayTimeout('Upload did not complete in time')
    }
    if (err instanceof UploadFailedError) {
      // A rejected upload (virus, wrong type, …) returns 422. The virus *metric*
      // is emitted from the /upload/{uploadId}/status route — the chokepoint the
      // frontend actually polls — not here: the frontend never calls validate for
      // a rejected upload, so this branch is unreachable in the real flow.
      logger.error(
        `${config.routeName}: upload was rejected for uploadId ${uploadId}: ${err.message}`
      )
      throw Boom.badData('Upload was rejected')
    }
    logger.error(
      `${config.routeName}: upload failed for uploadId ${uploadId}: ${err.message}`
    )
    throw Boom.badGateway('Unable to verify upload status')
  }
}

/**
 * Stream the upload out of S3 onto local disk. The caller owns the returned
 * file and must `cleanup()` it — see {@link downloadFileToTemp}.
 *
 * @returns {Promise<{ path: string, size: number, cleanup: () => Promise<void> }>}
 */
async function fetchUploadFile(bucket, key, uploadId, config) {
  try {
    return await downloadFileToTemp(bucket, key, {
      timeoutMs: appConfig.get('upload.downloadTimeoutMs')
    })
  } catch (err) {
    if (err instanceof S3FileTooLargeError) {
      logger.error(
        `${config.routeName}: S3 object too large for uploadId ${uploadId}: ${err.message}`
      )
      throw Boom.entityTooLarge('File exceeds the maximum allowed size')
    }
    if (err instanceof S3TimeoutError) {
      logger.error(
        `${config.routeName}: S3 download timed out for uploadId ${uploadId}: ${err.message}`
      )
      throw Boom.gatewayTimeout('Timed out downloading file from storage')
    }
    logger.error(
      `${config.routeName}: S3 download failed for uploadId ${uploadId}: ${err.message}`
    )
    throw Boom.badGateway('Unable to download file from storage')
  }
}

function validateUploadMetadata(uploadId, filename, fileSize, h, config) {
  const { error: metaError } = habitatDataSchema.validate(
    { uploadId, filename, fileSize },
    { allowUnknown: true }
  )
  if (metaError) {
    logger.info(
      `${config.routeName} - metadata schema rejected uploadId ${uploadId}: ${metaError.message}`
    )
    return h.response({
      valid: false,
      errors: [makeMetadataError(metaError)]
    })
  }

  return null
}

/**
 * The format gate rejected the file before any shape was unpacked.
 */
async function respondToGateRejection(gateResult, uploadId, h, config) {
  logger.info(
    `${config.routeName} - rejected at gpkg gate uploadId ${uploadId}`
  )
  await metricsCounter(GEOPACKAGE_METRIC.validationFailed, 1, {
    category: VALIDATION_CATEGORY.internalData
  })
  return h.response({ valid: gateResult.valid, errors: gateResult.errors })
}

/** The process-wide GEOS worker pool, sized from the application config. */
function validationPool() {
  return getGeosWorkerPool({
    size: appConfig.get('validation.workerCount'),
    queueLimit: appConfig.get('validation.workerQueueLimit'),
    timeoutMs: appConfig.get('validation.workerTimeoutMs'),
    queueWaitLimitMs: appConfig.get('validation.queueWaitLimitMs'),
    admissionLimit: appConfig.get('validation.admissionLimit')
  })
}

/**
 * The process-wide parse budget. Separate from the pool on purpose: the pool
 * rations worker time, this rations heap, and a file can be refused by either.
 */
function parseBudget() {
  return getParseBudget(appConfig.get('validation.parseBudgetBytes'))
}

/**
 * The validate routes answer with exactly `{ valid, errors }`, and nothing else.
 *
 * `validateGeoPackageLayers` hands back more than that — per-feature `sizes` for
 * the persistence step, and `poolTelemetry` for the metrics — because both are
 * measured in the same pass and there is nowhere cheaper to get them. Neither is
 * the user's business: sizes are an implementation detail of how habitats are
 * stored, and queue depth is a fact about this instance's load, not about the
 * file. Narrowing here, at the one place a verdict becomes a response, is what
 * keeps an internal field from silently becoming part of the API the day it is
 * added to the result object.
 *
 * @param {{ valid: boolean, errors: Array<object> }} result
 * @param {object} h hapi response toolkit
 */
function validationResponse(result, h) {
  return h.response({ valid: result.valid, errors: result.errors })
}

/**
 * The shapes parsed, but the geometry or data-quality checks failed.
 */
async function respondToGeometryRejection(result, uploadId, h, config) {
  logger.info(
    `${config.routeName} - rejected uploadId ${uploadId}: ${result.errors
      .map((e) => `${e.code}: ${e.message}`)
      .join(' | ')}`
  )
  await metricsCounter(GEOPACKAGE_METRIC.validationFailed, 1, {
    category: VALIDATION_CATEGORY.geometric
  })
  return validationResponse(result, h)
}

async function validateLayers(loadLayers, drizzle, context, h, config) {
  const {
    uploadId,
    projectId,
    credentials,
    filename,
    fileSize,
    filePath,
    gateMs,
    readSource
  } = context

  // The unpacked layers, once the pool hands them back. Captured here so the
  // metrics below can report on what was actually read — `validateGeoPackageLayers`
  // calls the loader on the far side of the queue wait, so this is set by the
  // time the await returns.
  let layers = null
  const loadAndRemember = () => {
    layers = loadLayers()
    return layers
  }

  // Evidence (Item 1 — the whole pipeline runs inline on the request handler):
  // with the PostGIS engine this is a single awaited round trip whose cost
  // scales with the feature count, and it holds the handler for its full
  // duration. With the GEOS engine the work goes to a worker thread and the
  // handler only awaits the verdict — `filePath` is what makes that possible,
  // because the worker parses the file itself rather than being sent a clone
  // of the layers. Sizes are only worth asking for when there is a project to
  // persist them against.
  const validateStart = perfNow()
  // A BNG Service template file at the baseline + post-intervention endpoint
  // saves the baseline its Baseline tables hold, so those are checked too, as
  // the baseline endpoint checks them, in a worker trip of their own. Both
  // stages are checked whatever either finds, so the user sees every error at
  // once. The stage timings and counts below cover both stages. The two trips
  // run one after the other on purpose, not in parallel: each holds its
  // stage's attributes until its checks are done, and the parse budget is
  // reserved once, for one stage's set at a time. checkUploadLayers is the
  // sequence importUploadFile runs too, for the metric comparison.
  const upload = {
    filePath,
    loadLayers: loadAndRemember,
    readSource,
    baselineReadSource: context.baselineReadSource,
    loadBaselineLayers: context.loadBaselineLayers,
    includeSizes: Boolean(projectId)
  }
  const { verdict, result, baselineCheck } = await checkUploadLayers(
    upload,
    config.projectDocumentKey
  )
  const featureCount =
    countFeatures(layers) + (baselineCheck?.featureCount ?? 0)
  // Attributes have told us everything they can — the checks have run and the
  // count is taken. Dropped before the shapes are decoded below, so an accepted
  // file never holds the properties set and the geometry set at the same time;
  // without this, phase 1 would have made accepted files dearer, not cheaper.
  layers = null

  await recordValidationMetrics(
    { uploadId, fileSize, gateMs, featureCount, validateStart },
    { baselineCheck, result },
    config
  )

  if (!verdict.valid) {
    return respondToGeometryRejection(verdict, uploadId, h, config)
  }

  logger.info(`${config.routeName} - accepted uploadId ${uploadId}`)
  await metricsCounter(GEOPACKAGE_METRIC.validationSucceeded)
  if (!projectId) {
    return validationResponse(result, h)
  }

  // The file passed and there is a project to persist it against, so now — and
  // only now — the shapes are worth decoding. This is the one consumer that
  // needs them, and it is reached only by files that earned the cost. The
  // re-read is the same ~14 ms trade the queue reorder already accepted.
  const saved = readUploadForSave(upload, { result, baselineCheck })

  const errorResponse = await saveUploadForProject(
    { drizzle, logger },
    projectId,
    saved.layers,
    {
      uploadId,
      credentials,
      filename,
      fileSize,
      geometrySizes: saved.geometrySizes,
      template: context.template,
      baselineStage: saved.baselineStage
    },
    h,
    config
  )
  return errorResponse ?? validationResponse(result, h)
}

/**
 * Refuse a file the format gate rejected, recording the parse stage it got
 * through first.
 */
async function rejectAtGate(
  gateResult,
  { uploadId, fileSize, gateMs },
  h,
  config
) {
  await recordStage(
    PERFORMANCE_METRIC.parseMs,
    gateMs,
    {
      uploadId,
      stage: 'parse',
      fileSizeBytes: fileSize ?? null,
      featureCount: 0,
      valid: false
    },
    config
  )
  return respondToGateRejection(gateResult, uploadId, h, config)
}

/**
 * Validate the downloaded file end to end. The GeoPackage is opened once, in
 * place on disk: the format gate rejects a structurally broken file before any
 * shape is unpacked, and an accepted file hands back its parsed layers from
 * the same read.
 */
async function runFullValidation(filePath, drizzle, context, h, config) {
  const { uploadId } = context
  // Reserved inside the loader below and released here, so it is held for
  // exactly as long as the layers are — which is what the reservation always
  // claimed to do and did not. See the loader's comment.
  let releaseParseBudget = null

  try {
    // The budget can have gone while the file was streaming out of S3, and the
    // reservation now sits past the pool wait — so ask again here, before the
    // gate, rather than discovering it after a worker has already been spent
    // on this file. Advisory exactly like the check in `admitUpload`; the
    // reservation in the loader below is what actually decides.
    if (!parseBudget().hasRoomFor(context.fileSize)) {
      return await respondToBusy(
        uploadId,
        h,
        config,
        VALIDATION_BUSY_REASON.memoryBudget
      )
    }

    // The gate WITHOUT unpacking any shapes. A structurally broken file is
    // still rejected here, before it costs a worker slot — which is why the
    // check was in front of the queue in the first place — but a file that
    // passes now carries a path into the queue rather than its whole unpacked
    // object graph. The unpack happens on the far side of the wait, in
    // `validateLayers`.
    //
    // Evidence (Item 2 — features and geometries are loaded synchronously):
    // better-sqlite3 is a synchronous binding, so both this pass and the later
    // unpack block the event loop for their duration. Splitting them does not
    // change that; it changes how long each upload's memory is held.
    const gateStart = perfNow()
    const gateResult = runFormatGate(filePath, config.projectDocumentKey)
    const gateMs = msSince(gateStart)

    if (!gateResult.valid) {
      return await rejectAtGate(gateResult, { ...context, gateMs }, h, config)
    }

    // Attributes only. The geometry checks run in the worker against the file
    // itself, and the data-quality checks read properties — so nothing before
    // the accept decision needs a decoded shape, and a file we reject never
    // pays for one.
    const loadAttributes = (source) => {
      // The budget is reserved HERE, at the moment the layers come into
      // existence, and not before `validateLayers` — because the pool wait
      // sits between the two and a waiting request holds a path, not a heap.
      // Charging it the full unpack estimate for that wait made queue depth
      // consume the parse budget: sixteen queued 704 KB uploads reserved
      // 142 MB while doing no work, and large uploads were refused
      // `memory_budget` because of it. Reserved once for a template file
      // read at both stages: the estimate is per byte of the file, fitted to
      // reading every feature in it, and the two stages' tables together are
      // the file's features read once — at save, both stages' shapes.
      releaseParseBudget ??= parseBudget().reserve(context.fileSize)
      return readGeoPackage(filePath, FEATURE_READ_MODE.properties, source)
    }
    return await validateLayers(
      () => loadAttributes(gateResult.readSource),
      drizzle,
      {
        ...context,
        filePath,
        gateMs,
        readSource: gateResult.readSource,
        baselineReadSource: gateResult.baselineReadSource,
        loadBaselineLayers: () => loadAttributes(gateResult.baselineReadSource),
        template: gateResult.template
      },
      h,
      config
    )
  } catch (error) {
    if (error?.isBoom) {
      throw error
    }
    // The pool can give up while this request is mid-flight — the entry check
    // passed, then the workers died for good. Same non-retryable answer as at
    // the door.
    if (error instanceof ValidationUnavailableError) {
      return respondToUnavailable(uploadId, h, config)
    }
    // A full queue means the file was never looked at — a capacity condition,
    // not a fault, and the only one of these worth telling the user to retry.
    const busy = busyReason(error)
    if (busy) {
      return respondToBusy(uploadId, h, config, busy)
    }
    // The frontend shows this to the user as a 502, so this line is where the
    // cause has to be found. The error's type says which step failed — a
    // ValidationTimeoutError, a database error, a TypeError in the save — and
    // the error object goes to ECS's error fields, stack trace included. The
    // type is in the message text too, which CDP's ingestion always keeps, with
    // the Postgres error behind a failed query, and a warning no one can miss
    // when that error says a migration has not been run. The error object is
    // a copy with its message capped, as a failed insert's message carries
    // every feature's geometry. A missing-table save is counted here, as this
    // 500 is answered rather than thrown, so hapi's error event never fires.
    await recordSchemaError(error)
    logger.error(
      loggableError(error),
      `${config.routeName} - error validating uploadId ${uploadId}: ${describeDatabaseError(error)}`
    )
    return h
      .response({
        valid: false,
        errors: [
          makeError(
            ERROR_CODES.VALIDATION_FAILED,
            config.validationFailedMessage
          )
        ]
      })
      .code(HTTP_STATUS.INTERNAL_SERVER_ERROR)
  } finally {
    // Null unless the loader ran, so a file rejected at the gate or refused by
    // the pool releases nothing because it reserved nothing.
    releaseParseBudget?.()
  }
}

/**
 * Everything that must pass before the file is worth fetching from S3: pool
 * capacity, upload metadata, and the parse budget.
 *
 * @returns {Promise<{ response: object } | { location: {
 *   bucket: string, key: string, filename: string, fileSize: number | null
 * } }>} an early `response` when a check refuses, otherwise the upload's
 *   `location` and size
 */
async function admitUpload(uploadRecord, projectId, h, config, db) {
  const { uploadId } = uploadRecord
  // Refuse BEFORE doing any work. The pool would refuse this file anyway,
  // and finding that out after streaming up to 100 MB out of S3 and parsing
  // it would make a refusal expensive — which matters, because the client's
  // answer to a refusal is to try again in a few seconds. Advisory only:
  // the pool re-checks, and can still refuse later.
  if (!validationPool().hasCapacity()) {
    return {
      response: await respondToBusy(
        uploadId,
        h,
        config,
        VALIDATION_BUSY_REASON.noCapacity
      )
    }
  }

  const { bucket, key, filename, fileSize } = await resolveUploadLocation(
    uploadId,
    config
  )
  // The file must be where this upload's file was to go, in the bucket and
  // under the prefix the backend chose when it started the upload. Then the
  // record keeps the key, so the original file can be found later.
  checkUploadLocation(uploadRecord, { bucket, key })
  await recordUploadKey(db, uploadId, key)
  if (fileSize != null) {
    await metricsByteSize(GEOPACKAGE_METRIC.uploadSizeBytes, fileSize)
  }
  if (projectId) {
    const metadataErrorResponse = validateUploadMetadata(
      uploadId,
      filename,
      fileSize,
      h,
      config
    )
    if (metadataErrorResponse) {
      return { response: metadataErrorResponse }
    }
  }

  // The second half of the same "refuse before doing the work" idea, now
  // that the uploader has told us how big the file is. The check above asks
  // whether a worker will be free; this one asks whether there is heap to
  // parse the file when it gets there. Advisory for the same reason: the
  // reservation below re-checks and can still refuse.
  if (!parseBudget().hasRoomFor(fileSize)) {
    return {
      response: await respondToBusy(
        uploadId,
        h,
        config,
        VALIDATION_BUSY_REASON.memoryBudget
      )
    }
  }

  return { location: { bucket, key, filename, fileSize } }
}

/**
 * Shared Hapi route factory for baseline and post-intervention GeoPackage
 * validate endpoints. Callers supply a frozen config with path, document key,
 * and user-facing labels.
 *
 * @param {{
 *   routeName: string,
 *   path: string,
 *   projectDocumentKey: 'baseline' | 'postIntervention',
 *   uploadLabel: string,
 *   validationFailedMessage: string
 * }} config
 */
function createValidateGeoPackageRoute(config) {
  return {
    method: 'POST',
    path: config.path,
    options: {
      validate: {
        params: Joi.object({
          uploadId: Joi.string().uuid().required()
        }),
        payload: Joi.object({
          projectId: Joi.string().uuid()
        })
          .allow(null)
          .optional()
      }
    },
    handler: async (request, h) => {
      const { uploadId } = request.params
      const projectId = request.payload?.projectId ?? null
      // Persisting to a project is scoped to this user's current org context.
      const credentials = request.auth.credentials

      // Before any other work: the upload must be a habitat GeoPackage this
      // user started for a project they can open, and the request must name
      // that project and the stage this route is for. Anything else is "not
      // found" (BMD-1233).
      const uploadRecord = await findUploadForUser(
        request.drizzle,
        uploadId,
        credentials,
        {
          uploadType: UPLOAD_TYPE.habitatGeoPackage,
          projectId,
          stage: uploadStageFor(config.projectDocumentKey)
        }
      )

      // Checked before the busy paths because it outranks them: a broken pool
      // also fails `admit()`, and answering that as busy would tell the client
      // to retry into a wall until its two-minute patience ran out. `admit`
      // stays the authority on capacity; this is only about the pool having
      // permanently given up (its workers cannot start).
      const pool = validationPool()
      if (pool.broken) {
        return respondToUnavailable(uploadId, h, config)
      }

      // A place in the service, taken before anything is fetched and held
      // until the response is built. A RESERVATION rather than a check, which
      // is the whole point: every thread of a synchronised burst passes
      // `hasCapacity()` inside `admitUpload` while the pool is still empty, so
      // that check refuses nobody and the refusal lands after the download it
      // exists to avoid. The counter here moves before the caller is told yes.
      const releaseAdmission = pool.admit()
      if (!releaseAdmission) {
        return respondToBusy(
          uploadId,
          h,
          config,
          VALIDATION_BUSY_REASON.admissionFull
        )
      }

      try {
        return await validateAdmittedUpload(
          { uploadRecord, projectId, credentials },
          request,
          h,
          config
        )
      } finally {
        releaseAdmission()
      }
    }
  }
}

/**
 * The request proper, once it holds a place in the service.
 *
 * Split out so the admission reservation above has a `finally` of its own that
 * cannot be confused with the temp file's — they have different lifetimes, and
 * the release must happen however this returns.
 */
async function validateAdmittedUpload(identity, request, h, config) {
  const { uploadRecord, projectId, credentials } = identity
  const { uploadId } = uploadRecord

  const admission = await admitUpload(
    uploadRecord,
    projectId,
    h,
    config,
    request.drizzle
  )
  if (admission.response) {
    return admission.response
  }
  const { bucket, key, filename, fileSize } = admission.location

  // Streamed to disk rather than buffered, and removed as soon as
  // validation is done with it, so concurrent uploads cannot stack up
  // whole files in memory.
  const upload = await fetchUploadFile(bucket, key, uploadId, config)

  const totalStart = perfNow()
  try {
    return await runFullValidation(
      upload.path,
      request.drizzle,
      { uploadId, projectId, credentials, filename, fileSize },
      h,
      config
    )
  } finally {
    // A file we could not delete is a disk problem to chase in the logs,
    // not a reason to fail a validation that already succeeded.
    await upload.cleanup().catch((err) => {
      logger.warn(
        `${config.routeName}: failed to remove the downloaded file for uploadId ${uploadId}: ${err.message}`
      )
    })
    // Evidence (Item 1): the end-to-end handler time a user waits on, with
    // every stage above still running on this one request. Recorded in the
    // `finally` so a failed upload — often the slowest kind — is measured
    // too, matching how each stage above records before checking for
    // errors.
    await recordStage(
      PERFORMANCE_METRIC.totalMs,
      msSince(totalStart),
      { uploadId, stage: 'total', fileSizeBytes: fileSize ?? null },
      config
    )
  }
}

export { createValidateGeoPackageRoute }
