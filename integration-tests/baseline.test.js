import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { randomUUID } from 'node:crypto'
import { startServer, stopServer } from './helpers/server.js'
import { connect } from './helpers/db.js'
import { truncateTestData } from './helpers/db-cleanup.js'
import {
  fixturePath,
  initiateUpload,
  uploadViaCdpUploader,
  waitForUploadStatus,
  assertCdpUploaderReachable,
  assertLocalStackPipelineReady
} from './helpers/upload-fixtures.js'
import { mintToken, authHeaders } from './helpers/auth-tokens.js'

const HTTP_OK = 200
const HTTP_BAD_REQUEST = 400

// A project seeded for these tests has a null relationship → visible to its
// owner (the token subject), so a simple no-relationship token is enough.
const seedUserId = `it-${randomUUID()}`
let headers

async function createProject(server, name) {
  const created = await server.inject({
    method: 'POST',
    url: '/projects/new',
    headers,
    payload: { project: { name } }
  })
  expect(created.statusCode).toBe(HTTP_OK)
  return created.result.id
}

// An upload is started for a project the user can open: this one, or a project
// made for it.
async function uploadFixture(server, fixtureName, projectId) {
  const initiated = await initiateUpload(server, headers, {
    projectId: projectId ?? (await createProject(server, 'Upload staging'))
  })
  expect(initiated.statusCode).toBe(HTTP_OK)
  const { uploadId, uploadUrl } = initiated.result
  await uploadViaCdpUploader({
    uploadUrl,
    filePath: fixturePath(fixtureName)
  })
  await waitForUploadStatus(server, uploadId, {
    target: 'ready',
    timeoutMs: 20_000,
    headers
  })
  return uploadId
}

describe('POST /baseline/validate/{uploadId}', () => {
  let server
  let dbClient

  beforeAll(async () => {
    await assertCdpUploaderReachable()
    await assertLocalStackPipelineReady()
    server = await startServer()
    dbClient = await connect()
    headers = authHeaders(await mintToken({ sub: seedUserId }))
  })

  afterAll(async () => {
    if (dbClient) {
      await truncateTestData(dbClient)
      await dbClient.end()
    }
    if (server) {
      await stopServer(server)
    }
  })

  it('returns 400 for a non-UUID uploadId', async () => {
    const res = await server.inject({
      method: 'POST',
      url: '/baseline/validate/not-a-uuid',
      headers
    })
    expect(res.statusCode).toBe(HTTP_BAD_REQUEST)
  })

  it('reports a non-GeoPackage file as invalid', async () => {
    const uploadId = await uploadFixture(server, 'not-a-valid-geopackage.gpkg')
    const res = await server.inject({
      method: 'POST',
      url: `/baseline/validate/${uploadId}`,
      headers
    })
    expect(res.statusCode).toBe(HTTP_OK)
    expect(res.result.valid).toBe(false)
    expect(res.result.errors.length).toBeGreaterThan(0)
  })
})
