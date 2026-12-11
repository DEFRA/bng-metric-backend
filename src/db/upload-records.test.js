import { describe, expect, it } from 'vitest'
import { drizzle } from 'drizzle-orm/node-postgres'

import {
  findUploadRecord,
  findVisibleProject,
  insertUploadRecord,
  recordUploadKey
} from './upload-records.js'

const UPLOAD_ID = 'f6b667d8-998f-4f55-8a20-204c0c289147'
const PROJECT_ID = '3f1e45b4-2e81-4c70-8a70-083ad958c913'
const SUB = 'defra-id-sub-abc123'
const CREDENTIALS = { sub: SUB, currentRelationshipId: 'rel-abc123' }
const STARTED_AT = '2026-12-11T10:00:00.000Z'

/**
 * A drizzle handle over a client that records each query and answers with the
 * rows given, in order.
 */
function fakeDb(...answers) {
  const queries = []
  const client = {
    query: async (query, params) => {
      queries.push({ text: query.text ?? query, params })
      return { rows: answers.shift() ?? [], rowCount: 0 }
    }
  }
  return { db: drizzle({ client }), queries }
}

// A bng.uploads row as node-postgres returns it in array mode, in column order.
const RECORD_COLUMNS = [
  UPLOAD_ID,
  PROJECT_ID,
  'habitat-geopackage',
  'baseline',
  SUB,
  'org-abc',
  'rel-abc123',
  'baseline-files',
  `baseline/${UPLOAD_ID}`,
  null,
  STARTED_AT
]

describe('#findVisibleProject', () => {
  it('reads the project through the same visibility check as the project routes', async () => {
    const { db, queries } = fakeDb([[PROJECT_ID, 'org-abc', 'rel-abc123']])

    const project = await findVisibleProject(db, PROJECT_ID, CREDENTIALS)

    expect(project).toEqual({
      id: PROJECT_ID,
      orgId: 'org-abc',
      relationshipId: 'rel-abc123'
    })
    expect(queries[0].text).toContain('"bng"."projects"."user_id" = $')
    expect(queries[0].text).toContain('exists (select 1 from bng.roles r')
    expect(queries[0].params).toContain(PROJECT_ID)
    expect(queries[0].params).toContain(SUB)
  })

  it('gives null when the user cannot open the project', async () => {
    const { db } = fakeDb([])

    expect(await findVisibleProject(db, PROJECT_ID, CREDENTIALS)).toBeNull()
  })
})

describe('#insertUploadRecord', () => {
  it('writes every value, leaving the key and the start time to follow', async () => {
    const { db, queries } = fakeDb()

    await insertUploadRecord(db, {
      uploadId: UPLOAD_ID,
      projectId: PROJECT_ID,
      uploadType: 'habitat-geopackage',
      stage: 'baseline',
      userId: SUB,
      orgId: 'org-abc',
      relationshipId: 'rel-abc123',
      s3Bucket: 'baseline-files',
      s3KeyPrefix: `baseline/${UPLOAD_ID}`
    })

    expect(queries[0].text).toContain('insert into "bng"."uploads"')
    // started_at is the database's now(); s3_key is not known yet.
    expect(queries[0].text).toContain('default, default)')
    expect(queries[0].params).toEqual([
      UPLOAD_ID,
      PROJECT_ID,
      'habitat-geopackage',
      'baseline',
      SUB,
      'org-abc',
      'rel-abc123',
      'baseline-files',
      `baseline/${UPLOAD_ID}`
    ])
  })
})

describe('#findUploadRecord', () => {
  it('gives null when there is no record', async () => {
    const { db } = fakeDb([])

    expect(await findUploadRecord(db, UPLOAD_ID, CREDENTIALS)).toBeNull()
  })

  it('gives the record, with its project visible, when the user can open it', async () => {
    const { db, queries } = fakeDb([[...RECORD_COLUMNS, PROJECT_ID]])

    const found = await findUploadRecord(db, UPLOAD_ID, CREDENTIALS)

    expect(found.projectVisible).toBe(true)
    expect(found.record).toMatchObject({
      uploadId: UPLOAD_ID,
      projectId: PROJECT_ID,
      uploadType: 'habitat-geopackage',
      stage: 'baseline',
      s3Bucket: 'baseline-files',
      s3KeyPrefix: `baseline/${UPLOAD_ID}`
    })
    expect(queries[0].text).toContain('left join "bng"."projects"')
    expect(queries[0].text).toContain('exists (select 1 from bng.roles r')
  })

  it('says the project is not visible when the user cannot open it', async () => {
    const { db } = fakeDb([[...RECORD_COLUMNS, null]])

    const found = await findUploadRecord(db, UPLOAD_ID, CREDENTIALS)

    expect(found.projectVisible).toBe(false)
  })
})

describe('#recordUploadKey', () => {
  it('writes the key only where none is held yet', async () => {
    const { db, queries } = fakeDb()

    await recordUploadKey(db, UPLOAD_ID, `baseline/${UPLOAD_ID}/file-1`)

    expect(queries[0].text).toContain('update "bng"."uploads" set "s3_key"')
    expect(queries[0].text).toContain('"bng"."uploads"."s3_key" is null')
    expect(queries[0].params).toEqual([
      `baseline/${UPLOAD_ID}/file-1`,
      UPLOAD_ID
    ])
  })
})
