import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { randomUUID } from 'node:crypto'

import { startServer, stopServer } from './helpers/server.js'
import { connect } from './helpers/db.js'
import { truncateTestData } from './helpers/db-cleanup.js'
import { config } from '../src/config.js'
import {
  fixturePath,
  initiateUpload,
  uploadViaCdpUploader,
  waitForUploadStatus,
  assertS3ObjectExists,
  assertCdpUploaderReachable,
  assertLocalStackPipelineReady,
  CDP_UPLOADER_URL
} from './helpers/upload-fixtures.js'
import { mintToken, authHeaders } from './helpers/auth-tokens.js'
import {
  HTTP_BAD_GATEWAY,
  HTTP_BAD_REQUEST,
  HTTP_NOT_FOUND,
  HTTP_OK
} from './helpers/http-status.js'

const BUCKET = config.get('cdpUploader.bucket')
const S3_PATH = config.get('cdpUploader.s3Path')
const UPLOAD_INITIATE_URL = '/upload/initiate'
const CDP_UPLOADER_URL_KEY = 'cdpUploader.url'
const READY_TIMEOUT_MS = 20_000
const FIXTURE = 'service-template/plain-site.gpkg'

// Jo Smith can open Riverside Farm; Sam Patel, who has Hill Farm, cannot.
const JO = `it-jo-${randomUUID()}`
const SAM = `it-sam-${randomUUID()}`

let server
let dbClient
let joHeaders
let samHeaders

async function createProject(headers, name) {
  const res = await server.inject({
    method: 'POST',
    url: '/projects/new',
    headers,
    payload: { project: { name } }
  })
  expect(res.statusCode).toBe(HTTP_OK)
  return res.result.id
}

async function uploadRecords(uploadId) {
  const { rows } = await dbClient.query(
    'SELECT * FROM bng.uploads WHERE upload_id = $1',
    [uploadId]
  )
  return rows
}

async function startAndUpload(headers, projectId, uploadType = 'baseline') {
  const initiated = await initiateUpload(server, headers, {
    projectId,
    uploadType
  })
  expect(initiated.statusCode).toBe(HTTP_OK)
  const { uploadId, uploadUrl } = initiated.result
  await uploadViaCdpUploader({ uploadUrl, filePath: fixturePath(FIXTURE) })
  await waitForUploadStatus(server, uploadId, {
    target: 'ready',
    timeoutMs: READY_TIMEOUT_MS,
    headers
  })
  return uploadId
}

function status(headers, uploadId) {
  return server.inject({
    method: 'GET',
    url: `/upload/${uploadId}/status`,
    headers
  })
}

function validate(headers, stagePath, uploadId, projectId) {
  return server.inject({
    method: 'POST',
    url: `/${stagePath}/validate/${uploadId}`,
    headers,
    payload: { projectId }
  })
}

async function projectDocument(projectId) {
  const { rows } = await dbClient.query(
    'SELECT project FROM bng.projects WHERE id = $1',
    [projectId]
  )
  return rows[0].project
}

beforeAll(async () => {
  await assertCdpUploaderReachable()
  await assertLocalStackPipelineReady()
  server = await startServer()
  dbClient = await connect()
  joHeaders = authHeaders(await mintToken({ sub: JO }))
  samHeaders = authHeaders(await mintToken({ sub: SAM }))
})

beforeEach(async () => {
  await truncateTestData(dbClient)
})

afterAll(async () => {
  await truncateTestData(dbClient)
  await dbClient.end()
  await stopServer(server)
})

describe('POST /upload/initiate', () => {
  it('AC1 records the upload before returning its address', async () => {
    const riversideFarm = await createProject(joHeaders, 'Riverside Farm')
    const before = Date.now()

    const res = await initiateUpload(server, joHeaders, {
      projectId: riversideFarm
    })

    expect(res.statusCode).toBe(HTTP_OK)
    const { uploadId, uploadUrl } = res.result
    expect(uploadId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
    )
    expect(uploadUrl).toBeTruthy()

    const [record] = await uploadRecords(uploadId)
    expect(record).toMatchObject({
      upload_id: uploadId,
      project_id: riversideFarm,
      upload_type: 'habitat-map',
      stage: 'baseline',
      user_id: JO,
      s3_bucket: BUCKET,
      s3_key_prefix: `${S3_PATH}/${uploadId}`,
      s3_key: null
    })
    expect(record.started_at.getTime()).toBeGreaterThanOrEqual(before - 1000)
  })

  it('records a post-intervention upload under its stage', async () => {
    const riversideFarm = await createProject(joHeaders, 'Riverside Farm')

    const res = await initiateUpload(server, joHeaders, {
      projectId: riversideFarm,
      uploadType: 'postIntervention'
    })

    const [record] = await uploadRecords(res.result.uploadId)
    expect(record.stage).toBe('post-intervention')
  })

  it('AC2 ignores a bucket and path in the request', async () => {
    const riversideFarm = await createProject(joHeaders, 'Riverside Farm')

    const res = await server.inject({
      method: 'POST',
      url: UPLOAD_INITIATE_URL,
      headers: joHeaders,
      payload: {
        redirect: '/done',
        s3Bucket: 'other-bucket',
        s3Path: 'other-path/',
        metadata: { projectId: riversideFarm, uploadType: 'baseline' }
      }
    })

    expect(res.statusCode).toBe(HTTP_OK)
    const { uploadId, uploadUrl } = res.result
    const [record] = await uploadRecords(uploadId)
    expect(record.s3_bucket).toBe(BUCKET)

    // And the uploader really puts the file there.
    await uploadViaCdpUploader({ uploadUrl, filePath: fixturePath(FIXTURE) })
    await waitForUploadStatus(server, uploadId, {
      target: 'ready',
      timeoutMs: READY_TIMEOUT_MS,
      headers: joHeaders
    })
    const statusJson = await (
      await fetch(`${CDP_UPLOADER_URL}/status/${uploadId}`)
    ).json()
    expect(statusJson.form?.file?.s3Bucket).toBe(BUCKET)
    expect(statusJson.form?.file?.s3Key).toMatch(
      new RegExp(`^${S3_PATH}/${uploadId}/`)
    )
  })

  it('AC3 refuses a project the user cannot open, and records nothing', async () => {
    const riversideFarm = await createProject(joHeaders, 'Riverside Farm')

    const res = await initiateUpload(server, samHeaders, {
      projectId: riversideFarm
    })

    expect(res.statusCode).toBe(HTTP_NOT_FOUND)
    const { rows } = await dbClient.query('SELECT 1 FROM bng.uploads')
    expect(rows).toHaveLength(0)
  })

  it('returns 400 when there is no project', async () => {
    const res = await server.inject({
      method: 'POST',
      url: UPLOAD_INITIATE_URL,
      headers: joHeaders,
      payload: { redirect: '/done' }
    })
    expect(res.statusCode).toBe(HTTP_BAD_REQUEST)
  })

  it('returns 502, and records nothing, when cdp-uploader is unreachable', async () => {
    const riversideFarm = await createProject(joHeaders, 'Riverside Farm')
    // Convict reads env vars only at load time, so override via config.set.
    const originalUrl = config.get(CDP_UPLOADER_URL_KEY)
    config.set(CDP_UPLOADER_URL_KEY, 'http://127.0.0.1:1')
    try {
      const res = await initiateUpload(server, joHeaders, {
        projectId: riversideFarm
      })
      expect(res.statusCode).toBe(HTTP_BAD_GATEWAY)
    } finally {
      config.set(CDP_UPLOADER_URL_KEY, originalUrl)
    }
    const { rows } = await dbClient.query('SELECT 1 FROM bng.uploads')
    expect(rows).toHaveLength(0)
  })
})

describe('GET /upload/{uploadId}/status', () => {
  it('returns 400 for a non-UUID uploadId', async () => {
    const res = await status(joHeaders, 'not-a-uuid')
    expect(res.statusCode).toBe(HTTP_BAD_REQUEST)
  })

  it('AC4 walks an end-to-end upload through cdp-uploader to LocalStack S3', async () => {
    const riversideFarm = await createProject(joHeaders, 'Riverside Farm')

    const uploadId = await startAndUpload(joHeaders, riversideFarm)

    const finalStatus = (await status(joHeaders, uploadId)).result
    expect(finalStatus.uploadStatus).toBe('ready')
    expect(finalStatus.numberOfRejectedFiles).toBe(0)

    // The cdp-uploader stores the file under a key derived from uploadId.
    // Discover the key via the status payload, then HEAD-probe LocalStack.
    const statusRes = await fetch(`${CDP_UPLOADER_URL}/status/${uploadId}`)
    const statusJson = await statusRes.json()
    const file = statusJson.form?.file
    expect(file?.s3Bucket).toBe(BUCKET)
    expect(file?.s3Key).toBeTruthy()
    await assertS3ObjectExists(file.s3Bucket, file.s3Key)
  })

  it('AC5 answers "not found" for another user\'s upload', async () => {
    const riversideFarm = await createProject(joHeaders, 'Riverside Farm')
    const uploadId = await startAndUpload(joHeaders, riversideFarm)

    const res = await status(samHeaders, uploadId)

    expect(res.statusCode).toBe(HTTP_NOT_FOUND)
    expect(JSON.stringify(res.result)).not.toContain('uploadStatus')
  })

  it('AC8 answers "not found" for an upload with no record', async () => {
    const res = await status(joHeaders, randomUUID())

    expect(res.statusCode).toBe(HTTP_NOT_FOUND)
  })
})

describe('POST /{stage}/validate/{uploadId}: whose upload it is', () => {
  it('AC6 refuses another user’s upload, saving nothing to either project', async () => {
    const riversideFarm = await createProject(joHeaders, 'Riverside Farm')
    const hillFarm = await createProject(samHeaders, 'Hill Farm')
    const uploadId = await startAndUpload(joHeaders, riversideFarm)

    const res = await validate(samHeaders, 'baseline', uploadId, hillFarm)

    expect(res.statusCode).toBe(HTTP_NOT_FOUND)
    expect((await projectDocument(hillFarm)).baseline).toBeUndefined()
    expect((await projectDocument(riversideFarm)).baseline).toBeUndefined()
  })

  it('AC7 refuses a baseline upload sent for the post-intervention stage', async () => {
    const riversideFarm = await createProject(joHeaders, 'Riverside Farm')
    const uploadId = await startAndUpload(joHeaders, riversideFarm)

    const res = await validate(
      joHeaders,
      'post-intervention',
      uploadId,
      riversideFarm
    )

    expect(res.statusCode).toBe(HTTP_NOT_FOUND)
    expect(
      (await projectDocument(riversideFarm)).postIntervention
    ).toBeUndefined()
  })

  it("refuses the user's upload for another of their projects", async () => {
    const riversideFarm = await createProject(joHeaders, 'Riverside Farm')
    const otherFarm = await createProject(joHeaders, 'Other Farm')
    const uploadId = await startAndUpload(joHeaders, riversideFarm)

    const res = await validate(joHeaders, 'baseline', uploadId, otherFarm)

    expect(res.statusCode).toBe(HTTP_NOT_FOUND)
    expect((await projectDocument(otherFarm)).baseline).toBeUndefined()
  })

  it('keeps the key of the file once it is validated', async () => {
    const riversideFarm = await createProject(joHeaders, 'Riverside Farm')
    const uploadId = await startAndUpload(joHeaders, riversideFarm)

    await validate(joHeaders, 'baseline', uploadId, riversideFarm)

    const [record] = await uploadRecords(uploadId)
    expect(record.s3_key).toMatch(new RegExp(`^${S3_PATH}/${uploadId}/`))
    await assertS3ObjectExists(record.s3_bucket, record.s3_key)
  })
})
