// Who may see and use an upload (BMD-1233). The backend records each upload
// when it starts (bng.uploads); the status check and the validate request then
// serve an upload only to a user who can open its project, and the validate
// request only for the project and stage the upload was started for.
//
// Every refusal is the same "not found", so a refusal never tells the caller
// that the upload exists. The log says why, with the upload id and a reason
// code only: never a name, an email address or a file name.
import Boom from '@hapi/boom'

import { findUploadRecord } from '../../db/upload-records.js'
import { createLogger } from '../../common/helpers/logging/logger.js'

const logger = createLogger()

/** What kind of upload a record is for, as bng.uploads holds it. */
const UPLOAD_TYPE = Object.freeze({
  habitatGeoPackage: 'habitat-geopackage'
})

/** The stage an upload is for, as bng.uploads holds it. */
const UPLOAD_STAGE = Object.freeze({
  baseline: 'baseline',
  postIntervention: 'post-intervention'
})

/**
 * The stage for a project document key: the frontend's upload type
 * (`metadata.uploadType`) and the validate routes' `projectDocumentKey` both
 * use these keys.
 */
const STAGE_FOR_DOCUMENT_KEY = Object.freeze({
  baseline: UPLOAD_STAGE.baseline,
  postIntervention: UPLOAD_STAGE.postIntervention
})

/** Why an upload was refused, as the log records it. */
const UPLOAD_REFUSAL = Object.freeze({
  noRecord: 'no-upload-record',
  projectNotVisible: 'project-not-visible',
  uploadTypeMismatch: 'upload-type-mismatch',
  projectMismatch: 'project-mismatch',
  stageMismatch: 'stage-mismatch',
  locationMismatch: 'file-location-mismatch',
  startProjectNotVisible: 'start-project-not-visible'
})

/**
 * @param {string} key a project document key ('baseline' | 'postIntervention')
 * @returns {string|undefined} the stage, or undefined for an unknown key
 */
function uploadStageFor(key) {
  return Object.hasOwn(STAGE_FOR_DOCUMENT_KEY, key)
    ? STAGE_FOR_DOCUMENT_KEY[key]
    : undefined
}

/**
 * Log a refusal and give the error to throw for it.
 *
 * @param {string} uploadId
 * @param {string} reason one of UPLOAD_REFUSAL
 * @returns {import('@hapi/boom').Boom}
 */
function refuseUpload(uploadId, reason) {
  logger.warn(`Upload refused - uploadId: ${uploadId}, reason: ${reason}`)
  return Boom.notFound('Upload not found')
}

/** UUIDs compare without regard to case. */
function sameId(a, b) {
  return String(a).toLowerCase() === String(b).toLowerCase()
}

/**
 * The record of an upload the user may see, or a "not found" thrown.
 *
 * With `expected`, the request must also be for the kind of upload and the
 * stage the upload was started for, and any project it names must be the
 * upload's. A request that
 * names no project saves nothing, and the user can already open the upload's
 * project, so it is checked for the stage alone.
 *
 * @param {import('drizzle-orm/node-postgres').NodePgDatabase} db
 * @param {string} uploadId
 * @param {object} credentials the verified token payload
 * @param {{ uploadType: string, projectId: string|null, stage: string }} [expected]
 * @returns {Promise<object>} the bng.uploads row
 * @throws {import('@hapi/boom').Boom} 404 when the user may not see it
 */
async function findUploadForUser(db, uploadId, credentials, expected) {
  const found = await findUploadRecord(db, uploadId, credentials)
  if (!found) {
    throw refuseUpload(uploadId, UPLOAD_REFUSAL.noRecord)
  }
  if (!found.projectVisible) {
    throw refuseUpload(uploadId, UPLOAD_REFUSAL.projectNotVisible)
  }
  const { record } = found
  if (expected) {
    if (expected.uploadType !== record.uploadType) {
      throw refuseUpload(uploadId, UPLOAD_REFUSAL.uploadTypeMismatch)
    }
    if (expected.projectId && !sameId(expected.projectId, record.projectId)) {
      throw refuseUpload(uploadId, UPLOAD_REFUSAL.projectMismatch)
    }
    if (expected.stage !== record.stage) {
      throw refuseUpload(uploadId, UPLOAD_REFUSAL.stageMismatch)
    }
  }
  return record
}

/**
 * Check that the file the uploader names is where the record says this
 * upload's file goes: the bucket the backend chose, under the prefix it chose.
 *
 * @param {object} record the bng.uploads row
 * @param {{ bucket: string, key: string }} location from the uploader
 * @throws {import('@hapi/boom').Boom} 404 when it is somewhere else
 */
function checkUploadLocation(record, location) {
  if (
    location.bucket !== record.s3Bucket ||
    !location.key?.startsWith(`${record.s3KeyPrefix}/`)
  ) {
    throw refuseUpload(record.uploadId, UPLOAD_REFUSAL.locationMismatch)
  }
}

export {
  UPLOAD_TYPE,
  UPLOAD_STAGE,
  UPLOAD_REFUSAL,
  uploadStageFor,
  refuseUpload,
  findUploadForUser,
  checkUploadLocation
}
