import { beforeEach, describe, expect, it, vi } from 'vitest'

import { findUploadRecord } from '../../db/upload-records.js'

const logger = vi.hoisted(() => ({
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn()
}))

vi.mock('../../db/upload-records.js', () => ({ findUploadRecord: vi.fn() }))
vi.mock('../../common/helpers/logging/logger.js', () => ({
  createLogger: () => logger
}))

const {
  UPLOAD_REFUSAL,
  UPLOAD_STAGE,
  UPLOAD_TYPE,
  checkUploadLocation,
  findUploadForUser,
  uploadStageFor
} = await import('./upload-access.js')

const UPLOAD_ID = 'f6b667d8-998f-4f55-8a20-204c0c289147'
const RIVERSIDE_FARM = '3f1e45b4-2e81-4c70-8a70-083ad958c913'
const HILL_FARM = '9a0b7c1d-2e3f-4a5b-8c6d-7e8f9a0b1c2d'
const DB = {}
const JO = {
  sub: 'jo-sub',
  email: 'jo.smith@example.com',
  firstName: 'Jo',
  lastName: 'Smith'
}

const RECORD = Object.freeze({
  uploadId: UPLOAD_ID,
  projectId: RIVERSIDE_FARM,
  uploadType: 'habitat-geopackage',
  stage: 'baseline',
  userId: JO.sub,
  s3Bucket: 'baseline-files',
  s3KeyPrefix: `baseline/${UPLOAD_ID}`
})

function refusalLogged(reason) {
  expect(logger.warn).toHaveBeenCalledWith(
    `Upload refused - uploadId: ${UPLOAD_ID}, reason: ${reason}`
  )
}

function noPersonalDataLogged() {
  const logged = JSON.stringify([
    ...logger.info.mock.calls,
    ...logger.warn.mock.calls,
    ...logger.error.mock.calls
  ])
  for (const value of [JO.email, JO.firstName, JO.lastName, 'gpkg']) {
    expect(logged).not.toContain(value)
  }
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('#uploadStageFor', () => {
  it('maps each project document key to its stage', () => {
    expect(uploadStageFor('baseline')).toBe(UPLOAD_STAGE.baseline)
    expect(uploadStageFor('postIntervention')).toBe('post-intervention')
  })

  it('knows no other key', () => {
    expect(uploadStageFor('toString')).toBeUndefined()
  })
})

describe('#findUploadForUser', () => {
  it("gives the record of the user's own upload", async () => {
    vi.mocked(findUploadRecord).mockResolvedValue({
      record: RECORD,
      projectVisible: true
    })

    await expect(findUploadForUser(DB, UPLOAD_ID, JO)).resolves.toBe(RECORD)
    expect(findUploadRecord).toHaveBeenCalledWith(DB, UPLOAD_ID, JO)
    expect(logger.warn).not.toHaveBeenCalled()
  })

  it('AC8 answers "not found" when there is no record', async () => {
    vi.mocked(findUploadRecord).mockResolvedValue(null)

    await expect(findUploadForUser(DB, UPLOAD_ID, JO)).rejects.toMatchObject({
      output: { statusCode: 404 }
    })
    refusalLogged(UPLOAD_REFUSAL.noRecord)
  })

  it('AC5 answers "not found" for an upload whose project the user cannot open, and logs why without personal data', async () => {
    vi.mocked(findUploadRecord).mockResolvedValue({
      record: RECORD,
      projectVisible: false
    })

    const error = await findUploadForUser(DB, UPLOAD_ID, JO).catch((e) => e)

    expect(error.output.statusCode).toBe(404)
    // The same answer as an upload that does not exist.
    expect(error.message).toBe('Upload not found')
    refusalLogged(UPLOAD_REFUSAL.projectNotVisible)
    noPersonalDataLogged()
  })

  describe('for a validate request', () => {
    beforeEach(() => {
      vi.mocked(findUploadRecord).mockResolvedValue({
        record: RECORD,
        projectVisible: true
      })
    })

    it('accepts the project and the stage of the upload', async () => {
      await expect(
        findUploadForUser(DB, UPLOAD_ID, JO, {
          uploadType: UPLOAD_TYPE.habitatGeoPackage,
          projectId: RIVERSIDE_FARM.toUpperCase(),
          stage: 'baseline'
        })
      ).resolves.toBe(RECORD)
    })

    it('refuses a record made for another kind of upload', async () => {
      await expect(
        findUploadForUser(DB, UPLOAD_ID, JO, {
          uploadType: 'other-kind',
          projectId: RIVERSIDE_FARM,
          stage: 'baseline'
        })
      ).rejects.toMatchObject({ output: { statusCode: 404 } })
      refusalLogged(UPLOAD_REFUSAL.uploadTypeMismatch)
    })

    it('AC6 refuses another project', async () => {
      await expect(
        findUploadForUser(DB, UPLOAD_ID, JO, {
          uploadType: UPLOAD_TYPE.habitatGeoPackage,
          projectId: HILL_FARM,
          stage: 'baseline'
        })
      ).rejects.toMatchObject({ output: { statusCode: 404 } })
      refusalLogged(UPLOAD_REFUSAL.projectMismatch)
    })

    it('AC7 refuses another stage', async () => {
      await expect(
        findUploadForUser(DB, UPLOAD_ID, JO, {
          uploadType: UPLOAD_TYPE.habitatGeoPackage,
          projectId: RIVERSIDE_FARM,
          stage: 'post-intervention'
        })
      ).rejects.toMatchObject({ output: { statusCode: 404 } })
      refusalLogged(UPLOAD_REFUSAL.stageMismatch)
    })

    it('checks only the stage when the request names no project, as it saves nothing', async () => {
      await expect(
        findUploadForUser(DB, UPLOAD_ID, JO, {
          uploadType: UPLOAD_TYPE.habitatGeoPackage,
          projectId: null,
          stage: 'baseline'
        })
      ).resolves.toBe(RECORD)
      await expect(
        findUploadForUser(DB, UPLOAD_ID, JO, {
          uploadType: UPLOAD_TYPE.habitatGeoPackage,
          projectId: null,
          stage: 'post-intervention'
        })
      ).rejects.toMatchObject({ output: { statusCode: 404 } })
    })
  })
})

describe('#checkUploadLocation', () => {
  it('accepts a file under the prefix in the bucket the backend chose', () => {
    expect(() =>
      checkUploadLocation(RECORD, {
        bucket: 'baseline-files',
        key: `baseline/${UPLOAD_ID}/file-1`
      })
    ).not.toThrow()
  })

  it.each([
    ['another bucket', 'other-bucket', `baseline/${UPLOAD_ID}/file-1`],
    ['another prefix', 'baseline-files', `baseline/other/file-1`],
    [
      'a prefix that only starts the same',
      'baseline-files',
      `baseline/${UPLOAD_ID}x/file-1`
    ]
  ])('refuses %s', (_name, bucket, key) => {
    expect(() => checkUploadLocation(RECORD, { bucket, key })).toThrow(
      'Upload not found'
    )
    refusalLogged(UPLOAD_REFUSAL.locationMismatch)
  })
})
