import { describe, it, expect, vi, beforeEach } from 'vitest'

import { HTTP_STATUS } from '../../common/helpers/http/status-codes.js'
import { ERROR_CODES } from '../../validation/geopackage/errors.js'
import {
  UPLOAD_ID,
  PROJECT_ID,
  CREDENTIALS,
  MOCK_FILENAME,
  MOCK_FILE_SIZE,
  STUB_LAYERS,
  makeH,
  makeDrizzle
} from '../../routes/validate-geopackage-route.test-fixtures.js'
import { saveUploadForProject } from './save-upload-for-project.js'
import { assignFeatureIds } from '../../validation/geopackage/assign-feature-ids.js'
import { refLookupKey } from '../../validation/geopackage/carry-forward-feature-ids.js'
import { calculateHabitatSizes } from './calculate-habitat-sizes.js'
import { extractHabitatData } from '../../validation/geopackage/baseline/extract-habitat-data.js'
import { extractPostIntervention } from '../../validation/geopackage/post-intervention/extract-post-intervention.js'
import { enrichBaselineDocumentWithUnits } from '../../utilities/enrichment/baseline/enrich-baseline-units.js'
import { enrichPostInterventionDocumentWithUnits } from '../../utilities/enrichment/post-intervention/enrich-post-intervention-units.js'
import {
  habitatDataSchema,
  postInterventionDataSchema
} from '../../validation/project.js'
import { persistCombinedUpload, persistUpload } from './persist-upload.js'

// Partial mock: `calculateHabitatSizes` is stubbed, but `attachGeometrySizes`
// is the real one, so the size-stamping the save path now does is exercised
// rather than replaced.
vi.mock('./calculate-habitat-sizes.js', async (importOriginal) => ({
  ...(await importOriginal()),
  calculateHabitatSizes: vi.fn()
}))

vi.mock('../../validation/geopackage/assign-feature-ids.js', () => ({
  assignFeatureIds: vi.fn((layers) => layers)
}))

vi.mock('../../validation/geopackage/baseline/extract-habitat-data.js', () => ({
  extractHabitatData: vi.fn()
}))

vi.mock(
  '../../validation/geopackage/post-intervention/extract-post-intervention.js',
  () => ({
    extractPostIntervention: vi
      .fn()
      .mockReturnValue({ document: {}, geometries: {} })
  })
)

vi.mock('../../utilities/enrichment/baseline/enrich-baseline-units.js', () => ({
  enrichBaselineDocumentWithUnits: vi.fn()
}))

vi.mock(
  '../../utilities/enrichment/post-intervention/enrich-post-intervention-units.js',
  () => ({
    enrichPostInterventionDocumentWithUnits: vi.fn()
  })
)

vi.mock('../../validation/project.js', () => ({
  habitatDataSchema: { validate: vi.fn() },
  postInterventionDataSchema: { validate: vi.fn() }
}))

vi.mock('./persist-upload.js', () => ({
  persistUpload: vi.fn().mockResolvedValue(),
  persistCombinedUpload: vi.fn().mockResolvedValue()
}))

const BASELINE_CONFIG = {
  projectDocumentKey: 'baseline',
  routeName: 'validateBaseline',
  uploadLabel: 'baseline'
}

const POST_INTERVENTION_CONFIG = {
  projectDocumentKey: 'postIntervention',
  routeName: 'validatePostIntervention',
  uploadLabel: 'post-intervention'
}

// A baseline feature as enrichment leaves a complete one. A post-intervention
// file whose baseline has an incomplete one is refused (BMD-1195).
function completeArea(feature) {
  return {
    broadType: 'Heathland and shrub',
    type: 'Mixed scrub',
    condition: 'Good',
    status: 'Complete',
    ...feature
  }
}

function makeLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}

describe('saveUploadForProject', () => {
  let logger
  let h
  let deps

  beforeEach(() => {
    vi.clearAllMocks()
    logger = makeLogger()
    h = makeH()
    const { drizzle } = makeDrizzle()
    deps = { drizzle, pgPool: {}, logger }
    calculateHabitatSizes.mockReturnValue({ areaHabitats: {} })
    extractHabitatData.mockReturnValue({
      document: { habitats: [] },
      geometries: { habitats: [] }
    })
    habitatDataSchema.validate.mockReturnValue({ error: null })
    postInterventionDataSchema.validate.mockReturnValue({ error: null })
    extractPostIntervention.mockReturnValue({
      document: { habitats: [] },
      geometries: { habitats: [] }
    })
  })

  it('throws when config.projectDocumentKey is not recognised', async () => {
    await expect(
      saveUploadForProject(
        deps,
        PROJECT_ID,
        STUB_LAYERS,
        { uploadId: UPLOAD_ID, filename: null, fileSize: null },
        h,
        { ...BASELINE_CONFIG, projectDocumentKey: 'unknown' }
      )
    ).rejects.toThrow('Unsupported projectDocumentKey: unknown')
  })

  it('normalises invalid attributes before enrichment and persistence', async () => {
    const habitat = {
      featureId: 'feature-1',
      status: 'Complete',
      broadType: 'Unknown',
      type: 'Modified grassland',
      condition: 'Good'
    }
    extractHabitatData.mockReturnValue({
      document: { habitats: [habitat] },
      geometries: { habitats: [] }
    })
    enrichBaselineDocumentWithUnits.mockImplementationOnce((document) => {
      expect(document.habitats[0]).toMatchObject({
        broadType: null,
        type: null,
        condition: null,
        status: 'Complete'
      })
    })
    await saveUploadForProject(
      deps,
      PROJECT_ID,
      STUB_LAYERS,
      { uploadId: UPLOAD_ID, credentials: CREDENTIALS },
      h,
      BASELINE_CONFIG
    )
    expect(habitat.status).toBe('Incomplete')
    expect(persistUpload).toHaveBeenCalledWith(
      deps.drizzle,
      PROJECT_ID,
      expect.objectContaining({ habitats: [habitat] }),
      { habitats: [] },
      expect.objectContaining({
        uploadId: UPLOAD_ID,
        projectDocumentKey: 'baseline'
      })
    )
  })

  it.each([
    { broadType: 'Grassland', rejected: true },
    { broadType: 'Unknown', rejected: false }
  ])(
    'checks enhancements after normalisation for broad habitat $broadType',
    async ({ broadType, rejected }) => {
      const habitat = {
        retentionCategory: 'Enhanced',
        status: 'Complete',
        baseline: {
          broadType,
          type: 'Modified grassland',
          condition: 'Moderate'
        },
        proposed: {
          broadType: 'Grassland',
          type: 'Modified grassland',
          condition: 'Poor'
        }
      }
      // The baseline read from the file is complete, so the post-intervention rows are
      // checked; an incomplete one is refused first (BMD-1195).
      extractHabitatData.mockReturnValue({
        document: {
          habitats: [
            completeArea({
              broadType: 'Grassland',
              type: 'Modified grassland',
              condition: 'Moderate'
            })
          ]
        },
        geometries: { habitats: [] }
      })
      extractPostIntervention.mockReturnValue({
        document: { habitats: [habitat] },
        geometries: { habitats: [] }
      })
      enrichPostInterventionDocumentWithUnits.mockImplementationOnce(() => {
        if (rejected) {
          expect(habitat.invalidEnhancement).toBeDefined()
          expect(habitat.proposed.type).toBeNull()
          expect(habitat.status).toBe('Incomplete')
          // Enrichment may overwrite status; the final completeness check
          // must still prevent null proposed attributes being saved Complete.
          habitat.status = 'Complete'
        } else {
          // An invalid baseline identity is nulled first, so no enhancement
          // rule can be evaluated against the formerly populated type.
          expect(habitat.baseline.type).toBeNull()
          expect(habitat.invalidEnhancement).toBeUndefined()
          expect(habitat.proposed.type).toBe('Modified grassland')
        }
      })
      await saveUploadForProject(
        deps,
        PROJECT_ID,
        STUB_LAYERS,
        {
          uploadId: UPLOAD_ID,
          credentials: CREDENTIALS,
          baselineStage: { layers: STUB_LAYERS }
        },
        h,
        POST_INTERVENTION_CONFIG
      )
      expect(enrichPostInterventionDocumentWithUnits).toHaveBeenCalledOnce()
      expect(persistCombinedUpload).toHaveBeenCalledOnce()
      if (rejected) {
        expect(habitat.status).toBe('Incomplete')
      }
    }
  )

  it('returns null after a successful extract, enrich, validate and persist', async () => {
    const result = await saveUploadForProject(
      deps,
      PROJECT_ID,
      STUB_LAYERS,
      {
        uploadId: UPLOAD_ID,
        credentials: CREDENTIALS,
        filename: MOCK_FILENAME,
        fileSize: MOCK_FILE_SIZE
      },
      h,
      BASELINE_CONFIG
    )

    expect(result).toBeNull()
    expect(calculateHabitatSizes).toHaveBeenCalled()
    expect(extractHabitatData).toHaveBeenCalledWith(
      STUB_LAYERS,
      expect.objectContaining({ variant: 'baseline' })
    )
    expect(enrichBaselineDocumentWithUnits).toHaveBeenCalled()
    expect(persistUpload).toHaveBeenCalledWith(
      deps.drizzle,
      PROJECT_ID,
      { habitats: [] },
      { habitats: [] },
      expect.objectContaining({
        uploadId: UPLOAD_ID,
        credentials: CREDENTIALS,
        projectDocumentKey: 'baseline'
      })
    )
  })

  it('returns a 500 response when habitat sizing fails', async () => {
    // Sizing is synchronous now — it reads measurements the validation worker
    // already made, and throws if any are missing rather than persisting a
    // document with half its habitats unsized.
    calculateHabitatSizes.mockImplementation(() => {
      throw new Error('did not measure areas feature a1')
    })

    const result = await saveUploadForProject(
      deps,
      PROJECT_ID,
      STUB_LAYERS,
      { uploadId: UPLOAD_ID, filename: null, fileSize: null },
      h,
      BASELINE_CONFIG
    )

    expect(h.response).toHaveBeenCalledWith({
      valid: false,
      errors: [expect.objectContaining({ code: ERROR_CODES.SIZING_FAILED })]
    })
    expect(h.code).toHaveBeenCalledWith(HTTP_STATUS.INTERNAL_SERVER_ERROR)
    expect(result).toBe(h)
    expect(logger.error).toHaveBeenCalled()
    expect(persistUpload).not.toHaveBeenCalled()
  })

  it('returns a validation error response when the document schema rejects the extract', async () => {
    habitatDataSchema.validate.mockReturnValue({
      error: { message: '"habitats[0].status" is required' }
    })

    const result = await saveUploadForProject(
      deps,
      PROJECT_ID,
      STUB_LAYERS,
      { uploadId: UPLOAD_ID, filename: null, fileSize: null },
      h,
      BASELINE_CONFIG
    )

    expect(h.response).toHaveBeenCalledWith({
      valid: false,
      errors: [
        expect.objectContaining({
          code: ERROR_CODES.INVALID_FILE_METADATA,
          message: '"habitats[0].status" is required'
        })
      ]
    })
    expect(result).toBe(h)
    expect(logger.info).toHaveBeenCalled()
    expect(persistUpload).not.toHaveBeenCalled()
  })

  describe('a combined (baseline + post-intervention) file', () => {
    function row(ref, retention, baselineType) {
      return {
        properties: {
          'Habitat Ref': ref,
          'Retention Category': retention,
          'Baseline Habitat Type': baselineType
        }
      }
    }

    const COMBINED_LAYERS = {
      ...STUB_LAYERS,
      areas: [
        row('H1', 'Retained', 'Mixed scrub'),
        row('H2', 'Lost', 'Modified grassland'),
        row('H3', 'Created', 'N/A')
      ]
    }

    // The file's Baseline tables are read as its own stage; here they hold
    // the same rows.
    async function saveCombined(layers, config) {
      return saveUploadForProject(
        deps,
        PROJECT_ID,
        layers,
        {
          uploadId: UPLOAD_ID,
          credentials: CREDENTIALS,
          filename: MOCK_FILENAME,
          fileSize: MOCK_FILE_SIZE,
          template: { name: 'bng-service', version: '1.0' },
          baselineStage: { layers }
        },
        h,
        config
      )
    }

    it('BMD-1182 refuses a file that enhances a baseline that cannot be enhanced, and saves neither document', async () => {
      extractHabitatData.mockReturnValue({
        document: { habitats: [completeArea({ ref: 'H1' })] },
        geometries: { habitats: [] }
      })
      extractPostIntervention.mockReturnValueOnce({
        document: {
          habitats: [
            {
              ref: 'H1',
              retentionCategory: 'Enhanced',
              baseline: {
                broadType: 'Grassland',
                type: 'Other neutral grassland',
                condition: 'Good'
              },
              proposed: {
                broadType: 'Grassland',
                type: 'Other neutral grassland',
                condition: 'Good'
              }
            }
          ]
        },
        geometries: {}
      })

      const result = await saveCombined(
        COMBINED_LAYERS,
        POST_INTERVENTION_CONFIG
      )

      expect(result).toBe(h)
      expect(h.response).toHaveBeenCalledWith({
        valid: false,
        errors: [
          expect.objectContaining({
            code: ERROR_CODES.BASELINE_NOT_ENHANCEABLE
          })
        ]
      })
      expect(enrichPostInterventionDocumentWithUnits).not.toHaveBeenCalled()
      expect(persistCombinedUpload).not.toHaveBeenCalled()
      expect(persistUpload).not.toHaveBeenCalled()
    })

    it('BMD-1195 refuses a file whose baseline has an incomplete habitat, before reading the post-intervention rows, and saves neither document', async () => {
      extractHabitatData.mockReturnValue({
        document: {
          habitats: [
            completeArea({ ref: 'H1' }),
            completeArea({ ref: 'H2', condition: null })
          ]
        },
        geometries: { habitats: [] }
      })

      const result = await saveCombined(
        COMBINED_LAYERS,
        POST_INTERVENTION_CONFIG
      )

      expect(result).toBe(h)
      expect(h.response).toHaveBeenCalledWith({
        valid: false,
        errors: [
          expect.objectContaining({
            code: ERROR_CODES.BASELINE_HABITATS_INCOMPLETE,
            details: {
              count: 1,
              sample: [expect.objectContaining({ feature_ref: 'H2' })]
            }
          })
        ]
      })
      expect(extractPostIntervention).not.toHaveBeenCalled()
      expect(persistCombinedUpload).not.toHaveBeenCalled()
      expect(persistUpload).not.toHaveBeenCalled()
    })

    it('BMD-1195 refuses a file whose baseline habitat has every attribute but its units cannot be calculated', async () => {
      extractHabitatData.mockReturnValue({
        document: {
          habitats: [completeArea({ ref: 'H1' }), completeArea({ ref: 'H2' })]
        },
        geometries: { habitats: [] }
      })
      enrichBaselineDocumentWithUnits.mockImplementationOnce((document) => {
        Object.assign(document.habitats[1], {
          status: 'Incomplete',
          units: null
        })
      })

      const result = await saveCombined(
        COMBINED_LAYERS,
        POST_INTERVENTION_CONFIG
      )

      expect(result).toBe(h)
      expect(h.response).toHaveBeenCalledWith({
        valid: false,
        errors: [
          expect.objectContaining({
            code: ERROR_CODES.BASELINE_HABITATS_INCOMPLETE,
            details: {
              count: 1,
              sample: [expect.objectContaining({ feature_ref: 'H2' })]
            }
          })
        ]
      })
      expect(extractPostIntervention).not.toHaveBeenCalled()
      expect(persistCombinedUpload).not.toHaveBeenCalled()
      expect(persistUpload).not.toHaveBeenCalled()
    })

    it('rejects the upload without persisting when the baseline read from the file fails its schema', async () => {
      habitatDataSchema.validate.mockReturnValue({
        error: { message: '"habitats[0].status" is required' }
      })

      const result = await saveCombined(
        COMBINED_LAYERS,
        POST_INTERVENTION_CONFIG
      )

      expect(result).toBe(h)
      expect(extractPostIntervention).not.toHaveBeenCalled()
      expect(persistCombinedUpload).not.toHaveBeenCalled()
    })
  })

  it('refuses to build a post-intervention upload with no Baseline tables', async () => {
    await expect(
      saveUploadForProject(
        deps,
        PROJECT_ID,
        STUB_LAYERS,
        { uploadId: UPLOAD_ID, credentials: CREDENTIALS },
        h,
        POST_INTERVENTION_CONFIG
      )
    ).rejects.toThrow(/must carry its Baseline tables/)
    expect(persistCombinedUpload).not.toHaveBeenCalled()
  })

  describe('a BNG Service template file at the combined endpoint', () => {
    const TEMPLATE = { name: 'bng-service', version: '1.0' }
    const area = (ref, properties = {}) => ({
      properties: { 'Habitat Ref': ref, ...properties }
    })
    const POST_INTERVENTION_LAYERS = {
      ...STUB_LAYERS,
      areas: [area('H1', { 'Retention Category': 'Retained' })]
    }
    const BASELINE_STAGE_LAYERS = {
      ...STUB_LAYERS,
      areas: [area('H1'), area('H2')]
    }

    function saveTemplate(context = {}) {
      return saveUploadForProject(
        deps,
        PROJECT_ID,
        POST_INTERVENTION_LAYERS,
        {
          uploadId: UPLOAD_ID,
          credentials: CREDENTIALS,
          filename: MOCK_FILENAME,
          fileSize: MOCK_FILE_SIZE,
          template: TEMPLATE,
          baselineStage: { layers: BASELINE_STAGE_LAYERS },
          ...context
        },
        h,
        POST_INTERVENTION_CONFIG
      )
    }

    beforeEach(() => {
      extractHabitatData.mockReturnValue({
        document: {
          habitats: [completeArea({ ref: 'H1' }), completeArea({ ref: 'H2' })]
        },
        geometries: { habitats: [] }
      })
    })

    it('saves the Baseline tables as the baseline, not one derived from the post-intervention rows', async () => {
      const result = await saveTemplate()

      expect(result).toBeNull()
      const [baselineLayers] = extractHabitatData.mock.calls[0]
      expect(
        baselineLayers.areas.map((f) => f.properties['Habitat Ref'])
      ).toEqual(['H1', 'H2'])
      expect(extractPostIntervention).toHaveBeenCalledWith(
        POST_INTERVENTION_LAYERS,
        expect.anything()
      )
      expect(persistCombinedUpload).toHaveBeenCalled()
    })

    it('BMD-1244 saves FLAG11 on a baseline watercourse wholly enhanced to a longer length', async () => {
      const WATERCOURSE_ID = 'cc0e8400-e29b-41d4-a716-446655440003'
      extractHabitatData.mockReturnValue({
        document: {
          habitats: [completeArea({ ref: 'H1' }), completeArea({ ref: 'H2' })],
          watercourses: [
            {
              featureId: WATERCOURSE_ID,
              ref: 'W1',
              type: 'Other rivers and streams',
              condition: 'Moderate',
              watercourseEncroachment: 'No Encroachment',
              riparianEncroachment: 'No Encroachment/No Encroachment',
              status: 'Complete',
              sizeMetres: 128.6,
              orangeFlags: []
            }
          ]
        },
        geometries: { habitats: [], watercourses: [] }
      })
      extractPostIntervention.mockReturnValueOnce({
        document: {
          watercourses: [
            {
              ref: 'W1',
              parentFeatureId: WATERCOURSE_ID,
              retentionCategory: 'Enhanced',
              sizeMetres: 143.9,
              properties: {}
            }
          ]
        },
        geometries: {}
      })

      expect(await saveTemplate()).toBeNull()

      const [, , { baseline }] = persistCombinedUpload.mock.calls[0]
      expect(baseline.document.watercourses[0].orangeFlags).toEqual(['FLAG11'])
    })

    it('records the template and version on both documents', async () => {
      await saveTemplate()

      expect(extractHabitatData.mock.calls[0][1]).toMatchObject({
        template: TEMPLATE
      })
      expect(extractPostIntervention.mock.calls[0][1]).toMatchObject({
        template: TEMPLATE
      })
    })

    it('names the empty Area Habitats Baseline table when the baseline has no area habitats', async () => {
      extractHabitatData.mockReturnValue({
        document: { habitats: [] },
        geometries: { habitats: [] }
      })

      await saveTemplate()

      expect(persistCombinedUpload).not.toHaveBeenCalled()
      expect(h.response).toHaveBeenCalledWith({
        valid: false,
        errors: [
          expect.objectContaining({
            code: ERROR_CODES.NO_DERIVED_BASELINE_HABITATS,
            message: expect.stringContaining(
              'Area Habitats Baseline table in this file has no habitats'
            ),
            details: { variants: ['read'] }
          })
        ]
      })
    })
  })

  describe('featureId carry-forward', () => {
    const STORED_ID = '11111111-1111-4111-8111-111111111111'

    function drizzleReturning(project) {
      const { drizzle } = makeDrizzle()
      drizzle.select = vi.fn(() => ({
        from: vi.fn(() => ({
          where: vi.fn(() => ({
            limit: vi.fn(() => Promise.resolve(project ? [{ project }] : []))
          }))
        }))
      }))
      return drizzle
    }

    async function save(project, config = BASELINE_CONFIG) {
      const drizzle = drizzleReturning(project)
      await saveUploadForProject(
        { drizzle, pgPool: {}, logger },
        PROJECT_ID,
        STUB_LAYERS,
        {
          uploadId: UPLOAD_ID,
          credentials: CREDENTIALS,
          filename: null,
          fileSize: null,
          baselineStage: { layers: STUB_LAYERS }
        },
        h,
        config
      )
    }

    it('passes the stored ids for the document being replaced', async () => {
      await save({
        baseline: { habitats: [{ ref: 'PR-1', featureId: STORED_ID }] }
      })

      const [, featureIdByRef] = assignFeatureIds.mock.calls[0]
      expect(featureIdByRef.get(refLookupKey('habitats', 'PR-1'))).toBe(
        STORED_ID
      )
    })

    it('passes an empty map on a first import', async () => {
      await save(undefined)

      const [, featureIdByRef] = assignFeatureIds.mock.calls[0]
      expect(featureIdByRef.size).toBe(0)
    })

    // Uploading a post-intervention file must not inherit baseline ids: the two
    // documents are separate feature sets with their own rows downstream.
    it('scopes the lookup to the document key being written', async () => {
      await save(
        {
          baseline: { habitats: [{ ref: 'PR-1', featureId: STORED_ID }] },
          postIntervention: { habitats: [] }
        },
        POST_INTERVENTION_CONFIG
      )

      const [, featureIdByRef] = assignFeatureIds.mock.calls[0]
      expect(featureIdByRef.size).toBe(0)
    })

    it("carries the stored baseline ids forward to the file's baseline", async () => {
      await save(
        {
          baseline: { habitats: [{ ref: 'PR-1', featureId: STORED_ID }] },
          postIntervention: { habitats: [] }
        },
        POST_INTERVENTION_CONFIG
      )

      const [, baselineIdByRef] = assignFeatureIds.mock.calls[1]
      expect(baselineIdByRef.get(refLookupKey('habitats', 'PR-1'))).toBe(
        STORED_ID
      )
    })

    it('reads the project once, serving both carry-forward and enrichment', async () => {
      const drizzle = drizzleReturning({
        baseline: { habitats: [], hedgerows: [], watercourses: [], units: {} },
        postIntervention: {}
      })

      await saveUploadForProject(
        { drizzle, pgPool: {}, logger },
        PROJECT_ID,
        STUB_LAYERS,
        {
          uploadId: UPLOAD_ID,
          credentials: CREDENTIALS,
          filename: null,
          fileSize: null,
          baselineStage: { layers: STUB_LAYERS }
        },
        h,
        POST_INTERVENTION_CONFIG
      )

      expect(drizzle.select).toHaveBeenCalledTimes(1)
    })
  })
})
