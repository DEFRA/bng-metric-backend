// The validate routes' upload ownership checks (BMD-1233), through the real
// access rules, with everything after them stubbed: a refused request must
// reach none of it.
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { findUploadRecord, recordUploadKey } from '../db/upload-records.js'
import { waitForUploadReady } from '../services/cdp-uploader/cdp-uploader.js'
import { downloadFileToTemp } from '../services/s3/download-file.js'
import { saveUploadForProject } from '../services/upload/save-upload-for-project.js'
import { getGeosWorkerPool } from '../validation/geopackage/geos/worker-pool.js'

vi.mock('../db/upload-records.js', () => ({
  findUploadRecord: vi.fn(),
  recordUploadKey: vi.fn()
}))
vi.mock('../services/cdp-uploader/cdp-uploader.js', async (importOriginal) => ({
  ...(await importOriginal()),
  waitForUploadReady: vi.fn()
}))
vi.mock('../services/s3/download-file.js', async (importOriginal) => ({
  ...(await importOriginal()),
  downloadFileToTemp: vi.fn()
}))
vi.mock('../services/upload/save-upload-for-project.js', () => ({
  saveUploadForProject: vi.fn()
}))
vi.mock(
  '../validation/geopackage/geos/worker-pool.js',
  async (importOriginal) => ({
    ...(await importOriginal()),
    getGeosWorkerPool: vi.fn()
  })
)
vi.mock('../common/helpers/metrics.js', () => ({
  metricsCounter: vi.fn(),
  metricsByteSize: vi.fn(),
  metricsTiming: vi.fn()
}))

const { validateBaseline } = await import('./baseline.js')
const { validatePostIntervention } = await import('./post-intervention.js')

const UPLOAD_ID = 'f6b667d8-998f-4f55-8a20-204c0c289147'
const RIVERSIDE_FARM = '3f1e45b4-2e81-4c70-8a70-083ad958c913'
const HILL_FARM = '9a0b7c1d-2e3f-4a5b-8c6d-7e8f9a0b1c2d'
const DB = {}
const JO = { sub: 'jo-sub' }
const SAM = { sub: 'sam-sub' }

// Jo Smith's baseline upload for Riverside Farm.
const JO_RECORD = Object.freeze({
  uploadId: UPLOAD_ID,
  projectId: RIVERSIDE_FARM,
  uploadType: 'habitat-geopackage',
  stage: 'baseline',
  userId: JO.sub,
  s3Bucket: 'baseline-files',
  s3KeyPrefix: `baseline/${UPLOAD_ID}`
})

const h = {
  response: vi.fn(() => ({ code: vi.fn().mockReturnThis() }))
}

function request(projectId, credentials) {
  return {
    params: { uploadId: UPLOAD_ID },
    payload: { projectId },
    auth: { credentials },
    drizzle: DB
  }
}

function expectNothingDone() {
  expect(getGeosWorkerPool).not.toHaveBeenCalled()
  expect(waitForUploadReady).not.toHaveBeenCalled()
  expect(downloadFileToTemp).not.toHaveBeenCalled()
  expect(saveUploadForProject).not.toHaveBeenCalled()
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(getGeosWorkerPool).mockReturnValue({
    broken: false,
    admit: () => () => {},
    hasCapacity: () => true
  })
})

describe('validate: whose upload it is', () => {
  it('AC6 refuses another user’s upload, saving to neither project', async () => {
    // Sam Patel cannot open Riverside Farm, whatever project he names.
    vi.mocked(findUploadRecord).mockResolvedValue({
      record: JO_RECORD,
      projectVisible: false
    })

    await expect(
      validateBaseline.handler(request(HILL_FARM, SAM), h)
    ).rejects.toMatchObject({ output: { statusCode: 404 } })
    expect(findUploadRecord).toHaveBeenCalledWith(DB, UPLOAD_ID, SAM)
    expectNothingDone()
  })

  it('refuses an upload with no record', async () => {
    vi.mocked(findUploadRecord).mockResolvedValue(null)

    await expect(
      validateBaseline.handler(request(RIVERSIDE_FARM, JO), h)
    ).rejects.toMatchObject({ output: { statusCode: 404 } })
    expectNothingDone()
  })

  it('refuses the user’s own upload for another of their projects', async () => {
    vi.mocked(findUploadRecord).mockResolvedValue({
      record: JO_RECORD,
      projectVisible: true
    })

    await expect(
      validateBaseline.handler(request(HILL_FARM, JO), h)
    ).rejects.toMatchObject({ output: { statusCode: 404 } })
    expectNothingDone()
  })

  it('AC7 refuses a baseline upload sent to the post-intervention route', async () => {
    vi.mocked(findUploadRecord).mockResolvedValue({
      record: JO_RECORD,
      projectVisible: true
    })

    await expect(
      validatePostIntervention.handler(request(RIVERSIDE_FARM, JO), h)
    ).rejects.toMatchObject({ output: { statusCode: 404 } })
    expectNothingDone()
  })

  describe("for the user's own upload", () => {
    beforeEach(() => {
      vi.mocked(findUploadRecord).mockResolvedValue({
        record: JO_RECORD,
        projectVisible: true
      })
    })

    it('refuses a file the uploader puts somewhere the backend did not choose', async () => {
      vi.mocked(waitForUploadReady).mockResolvedValue({
        bucket: 'other-bucket',
        key: `baseline/${UPLOAD_ID}/file-1`,
        filename: 'site.gpkg',
        fileSize: 1024
      })

      await expect(
        validateBaseline.handler(request(RIVERSIDE_FARM, JO), h)
      ).rejects.toMatchObject({ output: { statusCode: 404 } })
      expect(recordUploadKey).not.toHaveBeenCalled()
      expect(downloadFileToTemp).not.toHaveBeenCalled()
      expect(saveUploadForProject).not.toHaveBeenCalled()
    })

    it('records the key of the file, then goes on to fetch it', async () => {
      const key = `baseline/${UPLOAD_ID}/file-1`
      vi.mocked(waitForUploadReady).mockResolvedValue({
        bucket: 'baseline-files',
        key,
        filename: 'site.gpkg',
        fileSize: 1024
      })
      vi.mocked(downloadFileToTemp).mockRejectedValue(new Error('S3 down'))

      await expect(
        validateBaseline.handler(request(RIVERSIDE_FARM, JO), h)
      ).rejects.toMatchObject({ output: { statusCode: 502 } })
      expect(recordUploadKey).toHaveBeenCalledWith(DB, UPLOAD_ID, key)
      expect(downloadFileToTemp).toHaveBeenCalledWith(
        'baseline-files',
        key,
        expect.any(Object)
      )
    })
  })
})
