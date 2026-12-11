import Boom from '@hapi/boom'
import Joi from 'joi'

import {
  initiateUpload as initiateUploadService,
  getUploadStatus,
  uploadKeyPrefix
} from '../services/cdp-uploader/cdp-uploader.js'
import { findVisibleProject, insertUploadRecord } from '../db/upload-records.js'
import {
  UPLOAD_REFUSAL,
  UPLOAD_TYPE,
  findUploadForUser,
  uploadStageFor
} from '../services/upload/upload-access.js'
import { config } from '../config.js'
import { recordSchemaError } from '../db/schema-check.js'
import { describeDatabaseError } from '../db/describe-database-error.js'
import { createLogger } from '../common/helpers/logging/logger.js'
import { metricsCounter } from '../common/helpers/metrics.js'
import {
  GEOPACKAGE_METRIC,
  VALIDATION_CATEGORY
} from '../common/helpers/metric-names.js'

const logger = createLogger()

// CDP Uploader reports a virus rejection via the file's errorMessage (e.g.
// "The selected file contains a virus"). This status route is the single backend
// chokepoint that observes a rejected upload: the frontend polls it and, on a
// rejection, redirects away without calling /baseline/validate, so the validate
// route never sees the virus. Emit the metric here, where the rejection lands.
const VIRUS_REJECTION_PATTERN = /virus/i

/**
 * Emit the virus rejection metric when CDP Uploader has rejected the file for a
 * virus (numberOfRejectedFiles > 0 with a virus errorMessage). No-op otherwise —
 * clean uploads and non-virus rejections are not counted here. The frontend
 * clears the upload session on a rejection, so a given upload's rejected status
 * is polled exactly once, keeping this a once-per-upload emit.
 * @param {{numberOfRejectedFiles?: number, errorMessage?: string|null}} result
 */
async function recordVirusRejectionMetric(result) {
  if (
    result.numberOfRejectedFiles > 0 &&
    VIRUS_REJECTION_PATTERN.test(result.errorMessage ?? '')
  ) {
    await metricsCounter(GEOPACKAGE_METRIC.validationFailed, 1, {
      category: VALIDATION_CATEGORY.virus
    })
  }
}

/**
 * @openapi
 * /upload/initiate:
 *   post:
 *     tags:
 *       - Upload
 *     summary: Initiate a file upload
 *     description: >
 *       Starts a habitat GeoPackage upload for a project the user can open,
 *       and records it (upload type, project, stage, user, organisation,
 *       bucket, key prefix, start time)
 *       before returning the upload address. The backend chooses the bucket
 *       and the path (CDP_UPLOADER_BUCKET, CDP_UPLOADER_S3_PATH); s3Bucket and
 *       s3Path in the request are accepted for older frontends and ignored.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - redirect
 *               - metadata
 *             properties:
 *               redirect:
 *                 type: string
 *               s3Bucket:
 *                 type: string
 *                 deprecated: true
 *                 description: Ignored.
 *               s3Path:
 *                 type: string
 *                 deprecated: true
 *                 description: Ignored.
 *               metadata:
 *                 type: object
 *                 required:
 *                   - projectId
 *                   - uploadType
 *                 properties:
 *                   projectId:
 *                     type: string
 *                     format: uuid
 *                   uploadType:
 *                     type: string
 *                     enum: [baseline, postIntervention]
 *     responses:
 *       200:
 *         description: Returns upload ID and URL
 *       404:
 *         description: The user cannot open the project
 *       502:
 *         description: Upstream upload service error
 *
 * /upload/{uploadId}/status:
 *   get:
 *     tags:
 *       - Upload
 *     summary: Get upload status
 *     parameters:
 *       - in: path
 *         name: uploadId
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *     responses:
 *       200:
 *         description: Returns the upload status
 *       404:
 *         description: >
 *           No upload with this id was started for a project the user can open
 */
/**
 * Start the upload with the CDP Uploader, in the backend's own bucket and path,
 * and record it before its address goes back to the frontend. An upload with no
 * record could never be checked or validated, so a record that cannot be
 * written fails the start.
 */
async function startRecordedUpload(request, project, stage) {
  const { redirect, metadata } = request.payload
  const s3Bucket = config.get('cdpUploader.bucket')
  const s3Path = config.get('cdpUploader.s3Path')

  const result = await initiateUploadService({
    redirect,
    s3Bucket,
    s3Path,
    metadata
  })
  logger.info(
    `upload/initiate - result: ${JSON.stringify({ uploadId: result.uploadId, uploadUrl: result.uploadUrl, error: result.error })}`
  )
  if (result.error) {
    throw Boom.badGateway(result.error)
  }

  await insertUploadRecord(request.drizzle, {
    uploadId: result.uploadId,
    projectId: project.id,
    uploadType: UPLOAD_TYPE.habitatGeoPackage,
    stage,
    userId: request.auth.credentials.sub,
    orgId: project.orgId,
    relationshipId: project.relationshipId,
    s3Bucket,
    s3KeyPrefix: uploadKeyPrefix(s3Path, result.uploadId)
  })
  logger.info(
    `upload/initiate - recorded uploadId: ${result.uploadId}, projectId: ${project.id}, stage: ${stage}`
  )

  return { uploadId: result.uploadId, uploadUrl: result.uploadUrl }
}

const initiateUpload = {
  method: 'POST',
  path: '/upload/initiate',
  options: {
    validate: {
      payload: Joi.object({
        redirect: Joi.string().uri({ allowRelative: true }).required(),
        // Ignored: the backend chooses where files go (BMD-1233). Still
        // accepted so a frontend that sends them keeps working, whichever app
        // deploys first.
        s3Bucket: Joi.string().optional(),
        s3Path: Joi.string().optional(),
        metadata: Joi.object({
          projectId: Joi.string().uuid().required(),
          uploadType: Joi.string()
            .valid('baseline', 'postIntervention')
            .required()
        })
          .unknown(true)
          .required()
      })
    }
  },
  handler: async (request, _h) => {
    const { redirect, metadata } = request.payload
    const { projectId, uploadType } = metadata
    const stage = uploadStageFor(uploadType)

    // The same check as every other project route, before anything starts:
    // a refused request starts no upload and writes no record.
    const project = await findVisibleProject(
      request.drizzle,
      projectId,
      request.auth.credentials
    )
    if (!project) {
      logger.warn(
        `upload/initiate refused - projectId: ${projectId}, reason: ${UPLOAD_REFUSAL.startProjectNotVisible}`
      )
      throw Boom.notFound(`Project ${projectId} not found`)
    }

    try {
      logger.info(
        `upload/initiate handler reached - redirect: ${redirect}, projectId: ${projectId}, stage: ${stage}`
      )
      return await startRecordedUpload(request, project, stage)
    } catch (error) {
      if (Boom.isBoom(error)) {
        throw error
      }
      // Answered as a 500 here, so hapi's error event never sees a missing
      // bng.uploads table: count it as the validate routes do.
      await recordSchemaError(error)
      logger.error(
        error,
        `upload/initiate unhandled error - redirect: ${redirect}, projectId: ${projectId}, stage: ${stage}: ${describeDatabaseError(error)}`
      )
      throw Boom.internal('Failed to initiate upload')
    }
  }
}

const uploadStatus = {
  method: 'GET',
  path: '/upload/{uploadId}/status',
  options: {
    validate: {
      params: Joi.object({
        uploadId: Joi.string().uuid().required()
      })
    }
  },
  handler: async (request, h) => {
    const { uploadId } = request.params
    // Before the uploader is asked: an upload the user may not see is "not
    // found", whether or not it exists (BMD-1233).
    await findUploadForUser(request.drizzle, uploadId, request.auth.credentials)
    const result = await getUploadStatus(uploadId)
    await recordVirusRejectionMetric(result)
    return h.response(result)
  }
}

export { initiateUpload, uploadStatus }
