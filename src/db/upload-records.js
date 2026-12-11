// Reads and writes bng.uploads, the record of each upload the backend starts
// with the CDP Uploader (BMD-1233). The access rules built on it live in
// src/services/upload/upload-access.js.
import { and, eq, isNull } from 'drizzle-orm'

import { projects, uploads } from './schema/index.js'
import { visibleToUser } from './project-visibility.js'

/**
 * The project, if the user can open it: the same check as every other project
 * route (src/db/project-visibility.js). Its org context is the user's own, as
 * the check requires the two to match.
 *
 * @param {import('drizzle-orm/node-postgres').NodePgDatabase} db
 * @param {string} projectId
 * @param {object} credentials the verified token payload
 * @returns {Promise<{id: string, orgId: string|null, relationshipId: string|null}|null>}
 */
async function findVisibleProject(db, projectId, credentials) {
  const [row] = await db
    .select({
      id: projects.id,
      orgId: projects.orgId,
      relationshipId: projects.relationshipId
    })
    .from(projects)
    .where(and(eq(projects.id, projectId), visibleToUser(credentials)))
    .limit(1)
  return row ?? null
}

/**
 * Write the record of an upload that has just started.
 *
 * @param {import('drizzle-orm/node-postgres').NodePgDatabase} db
 * @param {{
 *   uploadId: string, projectId: string, uploadType: string,
 *   stage: string|null, userId: string,
 *   orgId: string|null, relationshipId: string|null, s3Bucket: string,
 *   s3KeyPrefix: string
 * }} record
 * @returns {Promise<void>}
 */
async function insertUploadRecord(db, record) {
  await db.insert(uploads).values(record)
}

/**
 * The record of an upload, and whether the user can open its project.
 * `projectVisible` is false when the record exists but its project is not one
 * the user can open; null is returned when there is no record at all.
 *
 * @param {import('drizzle-orm/node-postgres').NodePgDatabase} db
 * @param {string} uploadId
 * @param {object} credentials the verified token payload
 * @returns {Promise<{record: object, projectVisible: boolean}|null>}
 */
async function findUploadRecord(db, uploadId, credentials) {
  const [row] = await db
    .select({ record: uploads, visibleProjectId: projects.id })
    .from(uploads)
    .leftJoin(
      projects,
      and(eq(projects.id, uploads.projectId), visibleToUser(credentials))
    )
    .where(eq(uploads.uploadId, uploadId))
    .limit(1)
  if (!row) {
    return null
  }
  return { record: row.record, projectVisible: row.visibleProjectId != null }
}

/**
 * Keep the key the uploader gave the file. Written once: a key already held is
 * left as it is.
 *
 * @param {import('drizzle-orm/node-postgres').NodePgDatabase} db
 * @param {string} uploadId
 * @param {string} s3Key
 * @returns {Promise<void>}
 */
async function recordUploadKey(db, uploadId, s3Key) {
  await db
    .update(uploads)
    .set({ s3Key })
    .where(and(eq(uploads.uploadId, uploadId), isNull(uploads.s3Key)))
}

export {
  findVisibleProject,
  insertUploadRecord,
  findUploadRecord,
  recordUploadKey
}
