import { pgSchema, uuid, text, timestamp } from 'drizzle-orm/pg-core'

const bng = pgSchema('bng')

// One row for each upload the backend starts with the CDP Uploader
// (changelog/db.changelog-1.16.xml, BMD-1233). Written before the upload
// address goes back to the frontend, and read by the status check and the
// validate request, which refuse an upload whose project the user cannot open.
// Rows are never deleted: a later feature gives the user their original file
// back from s3_bucket and s3_key.
const uploads = bng.table('uploads', {
  uploadId: uuid('upload_id').primaryKey(),
  projectId: uuid('project_id').notNull(),
  // What kind of upload this is. Only 'habitat-geopackage' so far; a CHECK
  // constraint holds it to the kinds the service knows.
  uploadType: text('upload_type').notNull(),
  // 'baseline' or 'post-intervention'. Required for a habitat GeoPackage, and
  // optional for any other kind of upload (both held by CHECK constraints).
  stage: text('stage'),
  userId: text('user_id').notNull(),
  orgId: text('org_id'),
  relationshipId: text('relationship_id'),
  s3Bucket: text('s3_bucket').notNull(),
  // The uploader writes the file under this prefix, as <prefix>/<file id>; the
  // file id is only known once the file has arrived, so s3_key starts null.
  s3KeyPrefix: text('s3_key_prefix').notNull(),
  s3Key: text('s3_key'),
  startedAt: timestamp('started_at', { withTimezone: true })
    .notNull()
    .defaultNow()
})

export { uploads }
