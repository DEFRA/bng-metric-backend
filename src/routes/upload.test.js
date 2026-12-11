import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  initiateUpload as initiateUploadService,
  getUploadStatus
} from '../services/cdp-uploader/cdp-uploader.js'
import {
  findUploadRecord,
  findVisibleProject,
  insertUploadRecord
} from '../db/upload-records.js'
import { recordSchemaError } from '../db/schema-check.js'
import { metricsCounter } from '../common/helpers/metrics.js'
import {
  GEOPACKAGE_METRIC,
  VALIDATION_CATEGORY
} from '../common/helpers/metric-names.js'
import { config } from '../config.js'

const logger = vi.hoisted(() => ({
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn()
}))

vi.mock('../services/cdp-uploader/cdp-uploader.js', async (importOriginal) => ({
  ...(await importOriginal()),
  initiateUpload: vi.fn(),
  getUploadStatus: vi.fn()
}))
vi.mock('../db/upload-records.js', () => ({
  findVisibleProject: vi.fn(),
  insertUploadRecord: vi.fn(),
  findUploadRecord: vi.fn()
}))
vi.mock('../db/schema-check.js', () => ({ recordSchemaError: vi.fn() }))
vi.mock('../common/helpers/metrics.js', () => ({
  metricsCounter: vi.fn(),
  metricsByteSize: vi.fn()
}))
vi.mock('../common/helpers/logging/logger.js', () => ({
  createLogger: () => logger
}))

const { initiateUpload, uploadStatus } = await import('./upload.js')

const UPLOAD_ID = 'f6b667d8-998f-4f55-8a20-204c0c289147'
const UPLOAD_URL = `/upload-and-scan/${UPLOAD_ID}`
const RIVERSIDE_FARM = '3f1e45b4-2e81-4c70-8a70-083ad958c913'
const REDIRECT = `/projects/${RIVERSIDE_FARM}/upload-received`
const DB = { name: 'drizzle' }
const BUCKET = config.get('cdpUploader.bucket')
const S3_PATH = config.get('cdpUploader.s3Path')

// Jo Smith, signed in as a BNG Completer who can open Riverside Farm.
const JO = {
  sub: 'jo-sub',
  email: 'jo.smith@example.com',
  firstName: 'Jo',
  lastName: 'Smith',
  currentRelationshipId: 'rel-jo'
}
const RIVERSIDE_FARM_ROW = {
  id: RIVERSIDE_FARM,
  orgId: 'org-jo',
  relationshipId: 'rel-jo'
}

function makeInitiateRequest(payload = {}, credentials = JO) {
  return {
    drizzle: DB,
    auth: { credentials },
    payload: {
      redirect: REDIRECT,
      metadata: { projectId: RIVERSIDE_FARM, uploadType: 'baseline' },
      ...payload
    }
  }
}

function validateInitiatePayload(payload) {
  return initiateUpload.options.validate.payload.validate(payload)
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('POST /upload/initiate', () => {
  beforeEach(() => {
    vi.mocked(findVisibleProject).mockResolvedValue(RIVERSIDE_FARM_ROW)
    vi.mocked(initiateUploadService).mockResolvedValue({
      uploadId: UPLOAD_ID,
      uploadUrl: UPLOAD_URL
    })
  })

  it('AC1 records the upload, then returns its address', async () => {
    const result = await initiateUpload.handler(makeInitiateRequest(), {})

    expect(result).toEqual({ uploadId: UPLOAD_ID, uploadUrl: UPLOAD_URL })
    expect(insertUploadRecord).toHaveBeenCalledWith(DB, {
      uploadId: UPLOAD_ID,
      projectId: RIVERSIDE_FARM,
      uploadType: 'habitat-geopackage',
      stage: 'baseline',
      userId: JO.sub,
      orgId: 'org-jo',
      relationshipId: 'rel-jo',
      s3Bucket: BUCKET,
      s3KeyPrefix: `${S3_PATH}/${UPLOAD_ID}`
    })
  })

  it('records a post-intervention upload under its stage', async () => {
    await initiateUpload.handler(
      makeInitiateRequest({
        metadata: { projectId: RIVERSIDE_FARM, uploadType: 'postIntervention' }
      }),
      {}
    )

    expect(insertUploadRecord).toHaveBeenCalledWith(
      DB,
      expect.objectContaining({ stage: 'post-intervention' })
    )
  })

  it('checks the project with the user’s own credentials', async () => {
    await initiateUpload.handler(makeInitiateRequest(), {})

    expect(findVisibleProject).toHaveBeenCalledWith(DB, RIVERSIDE_FARM, JO)
  })

  it('AC2 starts the upload in its own bucket and path, not the ones the request names', async () => {
    const request = makeInitiateRequest({
      s3Bucket: 'other-bucket',
      s3Path: 'other-path/'
    })

    await initiateUpload.handler(request, {})

    expect(initiateUploadService).toHaveBeenCalledWith({
      redirect: REDIRECT,
      s3Bucket: BUCKET,
      s3Path: S3_PATH,
      metadata: request.payload.metadata
    })
    expect(insertUploadRecord).toHaveBeenCalledWith(
      DB,
      expect.objectContaining({ s3Bucket: BUCKET })
    )
    expect(BUCKET).not.toBe('other-bucket')
  })

  it('AC3 refuses a project the user cannot open, starting nothing and recording nothing', async () => {
    vi.mocked(findVisibleProject).mockResolvedValue(null)

    await expect(
      initiateUpload.handler(makeInitiateRequest(), {})
    ).rejects.toMatchObject({ output: { statusCode: 404 } })
    expect(initiateUploadService).not.toHaveBeenCalled()
    expect(insertUploadRecord).not.toHaveBeenCalled()
    expect(logger.warn).toHaveBeenCalledWith(
      `upload/initiate refused - projectId: ${RIVERSIDE_FARM}, reason: start-project-not-visible`
    )
  })

  it('throws a Boom badGateway, recording nothing, when the upload service returns an error', async () => {
    vi.mocked(initiateUploadService).mockResolvedValue({
      error: 'Unable to initiate upload'
    })

    await expect(
      initiateUpload.handler(makeInitiateRequest(), {})
    ).rejects.toMatchObject({ output: { statusCode: 502 } })
    expect(insertUploadRecord).not.toHaveBeenCalled()
  })

  it('throws a Boom internal error for unexpected failures', async () => {
    vi.mocked(initiateUploadService).mockRejectedValue(
      new Error('Network timeout')
    )

    await expect(
      initiateUpload.handler(makeInitiateRequest(), {})
    ).rejects.toThrow('Failed to initiate upload')
  })

  it('does not return the address when the record cannot be written', async () => {
    const error = new Error('relation "bng.uploads" does not exist')
    vi.mocked(insertUploadRecord).mockRejectedValue(error)

    await expect(
      initiateUpload.handler(makeInitiateRequest(), {})
    ).rejects.toMatchObject({ output: { statusCode: 500 } })
    expect(recordSchemaError).toHaveBeenCalledWith(error)
  })

  describe('request validation', () => {
    const metadata = { projectId: RIVERSIDE_FARM, uploadType: 'baseline' }

    it('accepts a request with no bucket or path', () => {
      expect(
        validateInitiatePayload({ redirect: REDIRECT, metadata }).error
      ).toBeUndefined()
    })

    it('still accepts the bucket and path an older frontend sends', () => {
      expect(
        validateInitiatePayload({
          redirect: REDIRECT,
          s3Bucket: 'baseline-files',
          s3Path: 'baseline/',
          metadata
        }).error
      ).toBeUndefined()
    })

    it.each([
      ['no metadata', undefined],
      ['no project', { uploadType: 'baseline' }],
      ['a project that is not a uuid', { ...metadata, projectId: 'abc' }],
      ['no stage', { projectId: RIVERSIDE_FARM }],
      ['an unknown stage', { ...metadata, uploadType: 'other' }]
    ])('refuses %s', (_name, value) => {
      expect(
        validateInitiatePayload({ redirect: REDIRECT, metadata: value }).error
      ).toBeDefined()
    })
  })
})

describe('GET /upload/{uploadId}/status', () => {
  const makeStatusRequest = (credentials = JO) => ({
    drizzle: DB,
    auth: { credentials },
    params: { uploadId: UPLOAD_ID }
  })
  const makeStatusH = () => ({ response: vi.fn().mockReturnThis() })

  beforeEach(() => {
    vi.mocked(findUploadRecord).mockResolvedValue({
      record: { uploadId: UPLOAD_ID, projectId: RIVERSIDE_FARM },
      projectVisible: true
    })
  })

  it("AC4 returns the status of the user's own upload", async () => {
    vi.mocked(getUploadStatus).mockResolvedValue({
      uploadStatus: 'ready'
    })

    const mockH = makeStatusH()

    await uploadStatus.handler(makeStatusRequest(), mockH)

    expect(findUploadRecord).toHaveBeenCalledWith(DB, UPLOAD_ID, JO)
    expect(getUploadStatus).toHaveBeenCalledWith(UPLOAD_ID)
    expect(mockH.response).toHaveBeenCalledWith({
      uploadStatus: 'ready'
    })
  })

  it('AC5 answers "not found" for another user\'s upload, without asking the uploader', async () => {
    vi.mocked(findUploadRecord).mockResolvedValue({
      record: { uploadId: UPLOAD_ID, projectId: RIVERSIDE_FARM },
      projectVisible: false
    })
    const sam = { sub: 'sam-sub', email: 'sam.patel@example.com' }

    await expect(
      uploadStatus.handler(makeStatusRequest(sam), makeStatusH())
    ).rejects.toMatchObject({ output: { statusCode: 404 } })
    expect(getUploadStatus).not.toHaveBeenCalled()
    expect(logger.warn).toHaveBeenCalledWith(
      `Upload refused - uploadId: ${UPLOAD_ID}, reason: project-not-visible`
    )
    expect(JSON.stringify(logger.warn.mock.calls)).not.toContain('sam')
  })

  it('AC8 answers "not found" for an upload with no record', async () => {
    vi.mocked(findUploadRecord).mockResolvedValue(null)

    await expect(
      uploadStatus.handler(makeStatusRequest(), makeStatusH())
    ).rejects.toMatchObject({ output: { statusCode: 404 } })
    expect(getUploadStatus).not.toHaveBeenCalled()
    expect(logger.warn).toHaveBeenCalledWith(
      `Upload refused - uploadId: ${UPLOAD_ID}, reason: no-upload-record`
    )
  })

  it('emits a virus failure metric when the upload is rejected for a virus', async () => {
    // The real CDP Uploader reports a virus as the upload COMPLETING
    // (uploadStatus 'ready') with numberOfRejectedFiles > 0 and the reason on the
    // per-file errorMessage — there is no top-level 'rejected' status.
    vi.mocked(getUploadStatus).mockResolvedValue({
      uploadStatus: 'ready',
      numberOfRejectedFiles: 1,
      errorMessage: 'The selected file contains a virus'
    })

    await uploadStatus.handler(makeStatusRequest(), makeStatusH())

    expect(metricsCounter).toHaveBeenCalledWith(
      GEOPACKAGE_METRIC.validationFailed,
      1,
      { category: VALIDATION_CATEGORY.virus }
    )
  })

  it('does not emit a virus metric for a clean ready upload', async () => {
    vi.mocked(getUploadStatus).mockResolvedValue({
      uploadStatus: 'ready',
      numberOfRejectedFiles: 0,
      errorMessage: null
    })

    await uploadStatus.handler(makeStatusRequest(), makeStatusH())

    expect(metricsCounter).not.toHaveBeenCalled()
  })

  it('does not emit a virus metric for a non-virus rejection', async () => {
    vi.mocked(getUploadStatus).mockResolvedValue({
      uploadStatus: 'ready',
      numberOfRejectedFiles: 1,
      errorMessage: 'The selected file type is not allowed'
    })

    await uploadStatus.handler(makeStatusRequest(), makeStatusH())

    expect(metricsCounter).not.toHaveBeenCalled()
  })
})
