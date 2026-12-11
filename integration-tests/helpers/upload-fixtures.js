import fs from 'node:fs/promises'
import path from 'node:path'
import {
  S3Client,
  HeadObjectCommand,
  HeadBucketCommand
} from '@aws-sdk/client-s3'

const FIXTURES_DIR = path.resolve(
  process.env.FIXTURES_DIR ?? 'integration-tests/fixtures'
)
export const CDP_UPLOADER_URL =
  process.env.CDP_UPLOADER_URL ?? 'http://localhost:7337'
const S3_ENDPOINT = process.env.S3_ENDPOINT ?? 'http://localhost:4566'
const POLL_INTERVAL_MS = 100
const HTTP_BAD_REQUEST = 400
const HEALTH_CHECK_TIMEOUT_MS = 2000

function fixturePath(name) {
  return path.join(FIXTURES_DIR, name)
}

/**
 * Start an upload for a project, as the frontend does. The backend records it
 * (bng.uploads) and serves it only to users who can open that project.
 *
 * @param {import('@hapi/hapi').Server} server
 * @param {Record<string, string>} headers
 * @param {{ projectId: string, uploadType?: 'baseline' | 'postIntervention' }} options
 */
function initiateUpload(
  server,
  headers,
  { projectId, uploadType = 'baseline' }
) {
  return server.inject({
    method: 'POST',
    url: '/upload/initiate',
    headers,
    payload: { redirect: '/done', metadata: { projectId, uploadType } }
  })
}

/**
 * Point an upload's record at the project and stage a validate request is
 * about to name. For the suites that test the upload pipeline, not who may
 * use an upload: they upload a fixture once and validate it for whichever
 * project and stage the test needs. upload.test.js tests the real rules.
 *
 * A project that does not exist is left alone, so the request is refused as
 * the service would refuse it.
 *
 * @param {import('pg').Client} dbClient
 * @param {string} uploadId
 * @param {{ projectId?: string|null, stage: 'baseline' | 'post-intervention' }} target
 */
async function pointUploadAt(dbClient, uploadId, { projectId, stage }) {
  await dbClient.query(
    `UPDATE bng.uploads u
        SET project_id = coalesce(
              (SELECT p.id FROM bng.projects p WHERE p.id = $2::uuid),
              u.project_id),
            stage = $3
      WHERE u.upload_id = $1`,
    [uploadId, projectId ?? null, stage]
  )
}

async function uploadViaCdpUploader({ uploadUrl, filePath, contentType }) {
  const fileBytes = await fs.readFile(filePath)
  const fileName = path.basename(filePath)
  const fullUrl = uploadUrl.startsWith('http')
    ? uploadUrl
    : `${CDP_UPLOADER_URL}${uploadUrl}`

  const formData = new FormData()
  formData.append(
    'file',
    new Blob([fileBytes], {
      type: contentType ?? 'application/octet-stream'
    }),
    fileName
  )

  const response = await fetch(fullUrl, {
    method: 'POST',
    body: formData,
    redirect: 'manual'
  })

  // cdp-uploader returns a 302 redirect to the configured `redirect` URL on success
  if (response.status >= HTTP_BAD_REQUEST) {
    const body = await response.text().catch(() => '')
    throw new Error(
      `Upload to cdp-uploader failed: ${response.status} ${response.statusText} ${body}`
    )
  }
}

async function waitForUploadStatus(
  server,
  uploadId,
  { target = 'ready', timeoutMs = 15_000, headers } = {}
) {
  const deadline = Date.now() + timeoutMs
  let lastBody
  while (Date.now() < deadline) {
    const res = await server.inject({
      method: 'GET',
      url: `/upload/${uploadId}/status`,
      headers
    })
    lastBody = res.result
    if (lastBody?.uploadStatus === target) {
      return lastBody
    }
    // The real uploader reports a rejection (virus, wrong type, …) as 'ready'
    // with numberOfRejectedFiles > 0, not a top-level 'rejected' status — short
    // circuit on either so a rejection test does not wait out the full timeout.
    if (
      lastBody?.uploadStatus === 'rejected' ||
      lastBody?.numberOfRejectedFiles > 0
    ) {
      return lastBody
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS))
  }
  throw new Error(
    `Upload ${uploadId} did not reach status '${target}' within ${timeoutMs}ms (last status: ${lastBody?.uploadStatus})`
  )
}

let s3Client
function getS3Client() {
  if (!s3Client) {
    s3Client = new S3Client({
      endpoint: S3_ENDPOINT,
      region: process.env.AWS_REGION ?? 'eu-west-2',
      forcePathStyle: true,
      credentials: {
        accessKeyId: process.env.AWS_ACCESS_KEY_ID ?? 'test',
        secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY ?? 'test'
      }
    })
  }
  return s3Client
}

async function assertS3ObjectExists(bucket, key) {
  const client = getS3Client()
  await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }))
}

async function assertCdpUploaderReachable() {
  try {
    const res = await fetch(`${CDP_UPLOADER_URL}/health`, {
      signal: AbortSignal.timeout(HEALTH_CHECK_TIMEOUT_MS)
    })
    if (!res.ok) {
      throw new Error(`status ${res.status}`)
    }
  } catch (err) {
    throw new Error(
      `cdp-uploader not reachable at ${CDP_UPLOADER_URL} (${err.message}). ` +
        'Run `docker compose up -d` (or `docker compose up -d cdp-uploader`) before running these tests.'
    )
  }
}

async function assertLocalStackPipelineReady() {
  // The mock virus scan only fires if the bucket-notification + SQS queues
  // set up by compose/start-localstack.sh are in place. Without them, uploads
  // succeed but status stays at 'initiated' forever, which manifests as a 20s
  // timeout deep inside the test. Detect it here and point at the fix.
  const client = getS3Client()
  try {
    await client.send(new HeadBucketCommand({ Bucket: 'baseline-files' }))
    await client.send(
      new HeadBucketCommand({ Bucket: 'cdp-uploader-quarantine' })
    )
  } catch (err) {
    throw new Error(
      `LocalStack is missing the cdp-uploader buckets at ${S3_ENDPOINT} (${err.message}). ` +
        'Run `bash compose/start-localstack.sh` to create buckets, SQS queues, and bucket-notification wiring.'
    )
  }
}

export {
  fixturePath,
  initiateUpload,
  pointUploadAt,
  uploadViaCdpUploader,
  waitForUploadStatus,
  assertS3ObjectExists,
  assertCdpUploaderReachable,
  assertLocalStackPipelineReady
}
