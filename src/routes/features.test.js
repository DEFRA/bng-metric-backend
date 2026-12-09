import { beforeEach, describe, test, expect, vi } from 'vitest'

import { drizzleLockTimeout } from '../../test/helpers/postgres-errors.js'
import { MAX_COMMENT_LENGTH } from '../validation/geopackage/comment-check.js'
import { setProjectFeature } from '../db/persist-project.js'
import {
  getFeature,
  getPostInterventionFeature,
  updateFeature,
  updatePostInterventionFeatureRef
} from './features.js'

// The route persists surgically via setProjectFeature (a jsonb_set, not an
// inspectable object), so we mock it and assert the route handed it the right
// { documentKey, layer, index, feature, unitsTotals }. That helper's
// validation is covered by persist-project.test.js and end-to-end persistence
// by the integration tests.
vi.mock('../db/persist-project.js', () => ({
  setProjectFeature: vi.fn().mockResolvedValue(undefined)
}))

beforeEach(() => {
  vi.clearAllMocks()
})

const AUTH = { credentials: { sub: 'test-user-001' } }

const PROJECT_ID = '3f1e45b4-2e81-4c70-8a70-083ad958c913'
const HABITAT_ID = 'aa0e8400-e29b-41d4-a716-446655440001'
const HEDGEROW_ID = 'bb0e8400-e29b-41d4-a716-446655440002'
const WATERCOURSE_ID = 'cc0e8400-e29b-41d4-a716-446655440003'
const UNKNOWN_FEATURE_ID = 'dd0e8400-e29b-41d4-a716-446655440099'
const UNKNOWN_PROJECT_ID = 'a7dc53f2-05d2-4d75-9186-7e5cf52864bd'

const sampleHabitat = {
  featureId: HABITAT_ID,
  ref: '1',
  type: 'Modified grassland',
  broadType: 'Grassland',
  condition: 'Poor',
  sizeSquareMetres: 10_000,
  units: 4
}
const sampleHedgerow = {
  featureId: HEDGEROW_ID,
  ref: 'H1',
  type: null,
  condition: null,
  sizeMetres: 1000
}
const sampleWatercourse = {
  featureId: WATERCOURSE_ID,
  ref: 'W1',
  type: null,
  condition: null,
  watercourseEncroachment: null,
  riparianEncroachment: null,
  sizeMetres: 1000
}

function makeProject(
  habitats = [sampleHabitat],
  watercourse = sampleWatercourse
) {
  return {
    id: PROJECT_ID,
    project: {
      name: 'Test Project',
      baseline: {
        habitats,
        hedgerows: [sampleHedgerow],
        watercourses: [watercourse],
        units: {
          totalUnits: 4,
          habitatsTotal: 4,
          hedgerowsTotal: 0,
          watercoursesTotal: 0
        }
      }
    },
    userId: 'test-user-001',
    bngProjectVersion: 1
  }
}

const projectWithPostIntervention = {
  id: PROJECT_ID,
  project: {
    postIntervention: {
      habitats: [sampleHabitat],
      hedgerows: [sampleHedgerow],
      watercourses: []
    }
  }
}

// The handlers now ask Postgres for the matching feature in each layer instead
// of the whole document, so the stub returns the row that projection yields:
// one column per layer, null where that layer holds no match. Mirrors
// featureByIdColumns in src/db/project-features.js.
const LAYER_KEYS = ['habitats', 'trees', 'hedgerows', 'watercourses']

function featureRow(projectRow, featureId, documentKey = 'baseline') {
  const featureSet = projectRow.project?.[documentKey] ?? {}
  const row = { id: projectRow.id }
  for (const key of LAYER_KEYS) {
    row[key] = featureSet[key]?.find((f) => f?.featureId === featureId) ?? null
  }
  return row
}

function getFeatureMockDrizzle(rows) {
  const chain = {
    where: vi.fn().mockResolvedValue(rows)
  }
  chain.from = vi.fn().mockReturnValue({ where: chain.where })
  return { select: vi.fn().mockReturnValue(chain) }
}

function projectLookupChain(rows, lockError) {
  const result = lockError ? Promise.reject(lockError) : Promise.resolve(rows)
  const limitStep = { limit: () => result }
  const forStep = { for: () => limitStep }
  const whereStep = { where: () => forStep }
  return { from: () => whereStep }
}

function makeTxDrizzle(projectRow, { lockError = null } = {}) {
  const set = vi.fn().mockReturnValue({
    where: vi.fn().mockResolvedValue(undefined)
  })
  const execute = vi.fn().mockResolvedValue(undefined)
  const tx = {
    execute,
    select: vi.fn(() =>
      projectLookupChain(projectRow ? [projectRow] : [], lockError)
    ),
    update: vi.fn().mockReturnValue({ set })
  }
  return {
    transaction: vi.fn((cb) => cb(tx)),
    _tx: tx,
    _updateSet: set
  }
}

describe('#getFeature', () => {
  test('returns { type, feature } for a habitat', async () => {
    const drizzle = getFeatureMockDrizzle([
      featureRow(makeProject(), HABITAT_ID)
    ])
    const request = {
      drizzle,
      auth: AUTH,
      params: { projectId: PROJECT_ID, featureId: HABITAT_ID }
    }
    const result = await getFeature.handler(request, {})
    expect(result).toEqual({ type: 'habitat', feature: sampleHabitat })
  })

  test('returns { type, feature } for a hedgerow', async () => {
    const drizzle = getFeatureMockDrizzle([
      featureRow(makeProject(), HEDGEROW_ID)
    ])
    const request = {
      drizzle,
      auth: AUTH,
      params: { projectId: PROJECT_ID, featureId: HEDGEROW_ID }
    }
    const result = await getFeature.handler(request, {})
    expect(result).toEqual({ type: 'hedgerow', feature: sampleHedgerow })
  })

  test('throws 404 when the project is missing', async () => {
    const drizzle = getFeatureMockDrizzle([])
    const request = {
      drizzle,
      auth: AUTH,
      params: { projectId: UNKNOWN_PROJECT_ID, featureId: HABITAT_ID }
    }
    await expect(getFeature.handler(request, {})).rejects.toThrow(
      `Project ${UNKNOWN_PROJECT_ID} not found`
    )
  })

  test('throws 404 when the feature is absent from every layer', async () => {
    const drizzle = getFeatureMockDrizzle([
      featureRow(makeProject(), UNKNOWN_FEATURE_ID)
    ])
    const request = {
      drizzle,
      auth: AUTH,
      params: { projectId: PROJECT_ID, featureId: UNKNOWN_FEATURE_ID }
    }
    await expect(getFeature.handler(request, {})).rejects.toThrow(
      `Feature ${UNKNOWN_FEATURE_ID} not found in project ${PROJECT_ID}`
    )
  })

  test('throws 404 when the project has no baseline', async () => {
    const drizzle = getFeatureMockDrizzle([
      featureRow(
        { id: PROJECT_ID, project: { name: 'No baseline yet' } },
        HABITAT_ID
      )
    ])
    const request = {
      drizzle,
      auth: AUTH,
      params: { projectId: PROJECT_ID, featureId: HABITAT_ID }
    }
    await expect(getFeature.handler(request, {})).rejects.toThrow(
      `Feature ${HABITAT_ID} not found in project ${PROJECT_ID}`
    )
  })
})

describe('#getPostInterventionFeature', () => {
  test('returns { type, feature } from postIntervention', async () => {
    const drizzle = getFeatureMockDrizzle([
      featureRow(projectWithPostIntervention, HEDGEROW_ID, 'postIntervention')
    ])
    const request = {
      drizzle,
      auth: AUTH,
      params: { projectId: PROJECT_ID, featureId: HEDGEROW_ID }
    }
    const result = await getPostInterventionFeature.handler(request, {})
    expect(result).toEqual({ type: 'hedgerow', feature: sampleHedgerow })
  })

  test('throws 404 when the project has no postIntervention data', async () => {
    const drizzle = getFeatureMockDrizzle([
      featureRow(makeProject(), HABITAT_ID, 'postIntervention')
    ])
    const request = {
      drizzle,
      auth: AUTH,
      params: { projectId: PROJECT_ID, featureId: HABITAT_ID }
    }
    await expect(
      getPostInterventionFeature.handler(request, {})
    ).rejects.toThrow(
      `Feature ${HABITAT_ID} not found in project ${PROJECT_ID}`
    )
  })
})

// BMD-1187: a Retained feature carries its baseline parcel's comment. The
// route reads the feature (with the upload's template record), then only that
// feature's baseline layer, so the stub answers the two selects in turn.
describe('#getPostInterventionFeature — a Retained feature’s baseline comment', () => {
  const BASELINE_PARENT_ID = 'ee0e8400-e29b-41d4-a716-446655440010'
  const retainedHabitat = {
    ...sampleHabitat,
    ref: 'A1',
    retentionCategory: 'Retained',
    baseline: { type: 'Modified grassland', broadType: 'Grassland' }
  }

  function sequenceMockDrizzle(...results) {
    const select = vi.fn()
    for (const rows of results) {
      select.mockReturnValueOnce({
        from: () => ({ where: () => Promise.resolve(rows) })
      })
    }
    return { select }
  }

  function featureLookupRow(feature, { template = null } = {}) {
    return {
      ...featureRow(
        {
          id: PROJECT_ID,
          project: { postIntervention: { habitats: [feature] } }
        },
        feature.featureId,
        'postIntervention'
      ),
      template
    }
  }

  function getRequest(drizzle, featureId = HABITAT_ID) {
    return {
      drizzle,
      auth: AUTH,
      params: { projectId: PROJECT_ID, featureId }
    }
  }

  test('returns the joined baseline feature’s comment', async () => {
    const drizzle = sequenceMockDrizzle(
      [featureLookupRow(retainedHabitat)],
      [
        {
          features: [
            { featureId: BASELINE_PARENT_ID, ref: 'A1', comment: 'Saved' }
          ]
        }
      ]
    )

    const result = await getPostInterventionFeature.handler(
      getRequest(drizzle),
      {}
    )

    expect(result).toEqual({
      type: 'habitat',
      feature: retainedHabitat,
      baselineComment: 'Saved'
    })
  })

  test('reads only the feature’s own baseline layer', async () => {
    const drizzle = sequenceMockDrizzle(
      [featureLookupRow(retainedHabitat)],
      [{ features: [] }]
    )

    await getPostInterventionFeature.handler(getRequest(drizzle), {})

    const layerSelect = drizzle.select.mock.calls[1][0]
    expect(Object.keys(layerSelect)).toEqual(['features'])
  })

  test('returns null when the joined baseline feature has no comment', async () => {
    const drizzle = sequenceMockDrizzle(
      [featureLookupRow(retainedHabitat)],
      [{ features: [{ featureId: BASELINE_PARENT_ID, ref: 'A1' }] }]
    )

    const result = await getPostInterventionFeature.handler(
      getRequest(drizzle),
      {}
    )

    expect(result.baselineComment).toBeNull()
  })

  test('returns null when the baseline holds no such layer', async () => {
    const drizzle = sequenceMockDrizzle(
      [featureLookupRow(retainedHabitat)],
      [{ features: null }]
    )

    const result = await getPostInterventionFeature.handler(
      getRequest(drizzle),
      {}
    )

    expect(result.baselineComment).toBeNull()
  })

  test('joins a template upload’s row by its parent, not its own comment or ref', async () => {
    const row = {
      ...retainedHabitat,
      ref: 'PI-ref',
      parentFeatureId: BASELINE_PARENT_ID,
      comment: 'Imported with the post-intervention table'
    }
    const drizzle = sequenceMockDrizzle(
      [featureLookupRow(row, { template: { name: 'bng-service' } })],
      [
        {
          features: [
            {
              featureId: BASELINE_PARENT_ID,
              ref: 'Baseline-ref',
              comment: 'Saved'
            }
          ]
        }
      ]
    )

    const result = await getPostInterventionFeature.handler(
      getRequest(drizzle),
      {}
    )

    expect(result.baselineComment).toBe('Saved')
  })

  test.each(['Enhanced', 'Created'])(
    'leaves baselineComment off an %s feature, without reading the baseline',
    async (retentionCategory) => {
      const drizzle = sequenceMockDrizzle([
        featureLookupRow({ ...retainedHabitat, retentionCategory })
      ])

      const result = await getPostInterventionFeature.handler(
        getRequest(drizzle),
        {}
      )

      expect(result).not.toHaveProperty('baselineComment')
      expect(drizzle.select).toHaveBeenCalledTimes(1)
    }
  )

  test('adds nothing to a baseline feature read', async () => {
    const drizzle = getFeatureMockDrizzle([
      featureRow(makeProject(), HABITAT_ID)
    ])

    const result = await getFeature.handler(getRequest(drizzle), {})

    expect(result).not.toHaveProperty('baselineComment')
    expect(Object.keys(drizzle.select.mock.calls[0][0])).not.toContain(
      'template'
    )
  })
})

describe('#getFeature validation', () => {
  const paramsSchema = getFeature.options.validate.params

  test('passes with two UUID params', () => {
    const { error } = paramsSchema.validate({
      projectId: PROJECT_ID,
      featureId: HABITAT_ID
    })
    expect(error).toBeUndefined()
  })

  test('fails when projectId is not a UUID', () => {
    const { error } = paramsSchema.validate({
      projectId: 'not-a-uuid',
      featureId: HABITAT_ID
    })
    expect(error).toBeDefined()
  })

  test('fails when featureId is not a UUID', () => {
    const { error } = paramsSchema.validate({
      projectId: PROJECT_ID,
      featureId: 'not-a-uuid'
    })
    expect(error).toBeDefined()
  })
})

describe('updateFeature route shape', () => {
  test('is a PUT at /projects/{projectId}/features/{featureId}', () => {
    expect(updateFeature.method).toBe('PUT')
    expect(updateFeature.path).toBe(
      '/projects/{projectId}/features/{featureId}'
    )
  })
})

describe('updateFeature handler - area habitat dispatch', () => {
  test('recomputes the area habitat and returns { type: "habitat", feature }', async () => {
    const drizzle = makeTxDrizzle(makeProject())
    const result = await updateFeature.handler(
      {
        drizzle,
        auth: AUTH,
        params: { projectId: PROJECT_ID, featureId: HABITAT_ID },
        payload: {
          broadType: 'Grassland',
          habitatType: 'Other neutral grassland',
          condition: 'Good'
        }
      },
      {}
    )
    expect(result.type).toBe('habitat')
    expect(result.feature).toMatchObject({
      featureId: HABITAT_ID,
      broadType: 'Grassland',
      type: 'Other neutral grassland',
      condition: 'Good',
      distinctiveness: 'Medium',
      distinctivenessScore: 4,
      conditionScore: 3,
      units: 12,
      status: 'Complete'
    })
  })

  test('refreshes baseline.units totals after an area edit', async () => {
    const projectRow = makeProject()
    const drizzle = makeTxDrizzle(projectRow)

    await updateFeature.handler(
      {
        drizzle,
        auth: AUTH,
        params: { projectId: PROJECT_ID, featureId: HABITAT_ID },
        payload: {
          broadType: 'Grassland',
          habitatType: 'Other neutral grassland',
          condition: 'Good'
        }
      },
      {}
    )

    expect(setProjectFeature).toHaveBeenCalledWith(
      expect.anything(),
      PROJECT_ID,
      expect.objectContaining({
        documentKey: 'baseline',
        actorId: AUTH.credentials.sub,
        layer: 'habitats',
        unitsTotals: expect.objectContaining({
          habitatsTotal: 12,
          hedgerowsTotal: 0,
          totalUnits: 12
        })
      })
    )
  })

  test('persists a trimmed comment and turns a whitespace-only one into null', async () => {
    const drizzle = makeTxDrizzle(makeProject())
    const trimmed = await updateFeature.handler(
      {
        drizzle,
        auth: AUTH,
        params: { projectId: PROJECT_ID, featureId: HABITAT_ID },
        payload: {
          broadType: 'Grassland',
          habitatType: 'Other neutral grassland',
          condition: 'Good',
          comment: '  kept  note  '
        }
      },
      {}
    )
    expect(trimmed.feature.comment).toBe('kept  note')
    expect(setProjectFeature).toHaveBeenCalledWith(
      expect.anything(),
      PROJECT_ID,
      expect.objectContaining({
        feature: expect.objectContaining({ comment: 'kept  note' })
      })
    )

    const blank = await updateFeature.handler(
      {
        drizzle,
        auth: AUTH,
        params: { projectId: PROJECT_ID, featureId: HABITAT_ID },
        payload: {
          broadType: 'Grassland',
          habitatType: 'Other neutral grassland',
          condition: 'Good',
          comment: ' \n\t '
        }
      },
      {}
    )
    expect(blank.feature.comment).toBeNull()
  })

  test('stores a submitted CRLF line break as LF', async () => {
    const drizzle = makeTxDrizzle(makeProject())
    const result = await updateFeature.handler(
      {
        drizzle,
        auth: AUTH,
        params: { projectId: PROJECT_ID, featureId: HABITAT_ID },
        payload: {
          broadType: 'Grassland',
          habitatType: 'Other neutral grassland',
          condition: 'Good',
          comment: 'one\r\ntwo\r\n\r\nthree'
        }
      },
      {}
    )
    expect(result.feature.comment).toBe('one\ntwo\n\nthree')
  })

  test('leaves a stored comment alone when the edit does not send one', async () => {
    const drizzle = makeTxDrizzle(
      makeProject([{ ...sampleHabitat, comment: 'kept' }])
    )
    const result = await updateFeature.handler(
      {
        drizzle,
        auth: AUTH,
        params: { projectId: PROJECT_ID, featureId: HABITAT_ID },
        payload: {
          broadType: 'Grassland',
          habitatType: 'Other neutral grassland',
          condition: 'Good'
        }
      },
      {}
    )
    expect(result.feature.comment).toBe('kept')
  })
})

describe('updateFeature handler - a tree’s size class (BMD-1172)', () => {
  const TREE_ID = 'ee0e8400-e29b-41d4-a716-446655440020'

  // A Medium urban tree in Moderate condition, 163 m², in a BNG Service
  // template upload (or, with `template: false`, a legacy one).
  function projectWithTree({ template = true } = {}) {
    const projectRow = makeProject()
    projectRow.project.baseline.trees = [
      {
        featureId: TREE_ID,
        ref: 'T001',
        type: 'Urban tree',
        broadType: 'Individual trees',
        treeSize: 'Medium',
        condition: 'Moderate',
        sizeSquareMetres: 163,
        area: 163,
        status: 'Complete'
      }
    ]
    projectRow.project.baseline.habitatSizes = {
      areaHabitats: { totalSquareMetres: 1163 },
      hedgerows: { totalMetres: 0 },
      watercourses: { totalMetres: 0 },
      trees: {
        totalSquareMetres: 163,
        urbanSquareMetres: 163,
        ruralSquareMetres: 0
      },
      site: { totalSquareMetres: 1000 }
    }
    if (template) {
      projectRow.project.baseline.template = {
        name: 'bng-service',
        version: '1.0'
      }
    }
    return projectRow
  }

  const putTreeSize = (projectRow, treeSize) =>
    updateFeature.handler(
      {
        drizzle: makeTxDrizzle(projectRow),
        auth: AUTH,
        params: { projectId: PROJECT_ID, featureId: TREE_ID },
        payload: {
          broadType: 'Individual trees',
          habitatType: 'Urban tree',
          condition: 'Moderate',
          treeSize
        }
      },
      {}
    )

  beforeEach(() => vi.mocked(setProjectFeature).mockClear())

  test('saves a baseline tree’s new size class, priced at its area, with the habitat sizes moved', async () => {
    const result = await putTreeSize(projectWithTree(), 'Large')

    expect(result.feature).toMatchObject({
      treeSize: 'Large',
      sizeSquareMetres: 366,
      area: 366
    })
    const [, , written] = vi.mocked(setProjectFeature).mock.calls[0]
    expect(written.feature.treeSize).toBe('Large')
    expect(written.habitatSizes).toMatchObject({
      areaHabitats: { totalSquareMetres: 1366 },
      trees: { totalSquareMetres: 366, urbanSquareMetres: 366 }
    })
  })

  test('refuses a legacy upload’s tree a new size class, and writes nothing', async () => {
    await expect(
      putTreeSize(projectWithTree({ template: false }), 'Large')
    ).rejects.toMatchObject({ output: { statusCode: 400 } })
    expect(setProjectFeature).not.toHaveBeenCalled()
  })

  test('takes a size class the Metric has, or none, and refuses one it does not', () => {
    const schema = updateFeature.options.validate.payload
    expect(schema.validate({ treeSize: 'Very large' }).error).toBeUndefined()
    expect(schema.validate({ treeSize: 'Huge' }).error).toBeDefined()
    // BMD-1117: a blank or null size class clears the stored one.
    expect(schema.validate({ treeSize: '' }).error).toBeUndefined()
    expect(schema.validate({ treeSize: null }).error).toBeUndefined()
  })
})

describe('updateFeature handler - hedgerow dispatch', () => {
  test('returns { type: "hedgerow", feature } and persists hedgerow shape', async () => {
    const projectRow = makeProject()
    const drizzle = makeTxDrizzle(projectRow)

    const result = await updateFeature.handler(
      {
        drizzle,
        auth: AUTH,
        params: { projectId: PROJECT_ID, featureId: HEDGEROW_ID },
        payload: {
          habitatType: 'Native hedgerow',
          condition: 'Good'
        }
      },
      {}
    )

    expect(result.type).toBe('hedgerow')
    expect(result.feature).toMatchObject({
      featureId: HEDGEROW_ID,
      type: 'Native hedgerow',
      condition: 'Good',
      distinctiveness: 'Low',
      conditionScore: 3,
      status: 'Complete',
      units: 6
    })
  })

  test('refreshes baseline.units totals after a hedgerow edit', async () => {
    const projectRow = makeProject()
    const drizzle = makeTxDrizzle(projectRow)

    await updateFeature.handler(
      {
        drizzle,
        auth: AUTH,
        params: { projectId: PROJECT_ID, featureId: HEDGEROW_ID },
        payload: { habitatType: 'Native hedgerow', condition: 'Good' }
      },
      {}
    )

    expect(setProjectFeature).toHaveBeenCalledWith(
      expect.anything(),
      PROJECT_ID,
      expect.objectContaining({
        documentKey: 'baseline',
        actorId: AUTH.credentials.sub,
        layer: 'hedgerows',
        unitsTotals: expect.objectContaining({
          habitatsTotal: 4,
          hedgerowsTotal: 6
        })
      })
    )
  })

  test('persists a trimmed hedgerow comment and turns a whitespace-only one into null', async () => {
    const drizzle = makeTxDrizzle(makeProject())
    const trimmed = await updateFeature.handler(
      {
        drizzle,
        auth: AUTH,
        params: { projectId: PROJECT_ID, featureId: HEDGEROW_ID },
        payload: {
          habitatType: 'Native hedgerow',
          condition: 'Good',
          comment: '  hedge note  '
        }
      },
      {}
    )
    expect(trimmed.feature.comment).toBe('hedge note')
    expect(setProjectFeature).toHaveBeenCalledWith(
      expect.anything(),
      PROJECT_ID,
      expect.objectContaining({
        layer: 'hedgerows',
        feature: expect.objectContaining({ comment: 'hedge note' })
      })
    )

    const blank = await updateFeature.handler(
      {
        drizzle,
        auth: AUTH,
        params: { projectId: PROJECT_ID, featureId: HEDGEROW_ID },
        payload: {
          habitatType: 'Native hedgerow',
          condition: 'Good',
          comment: '   '
        }
      },
      {}
    )
    expect(blank.feature.comment).toBeNull()
  })
})

describe('updateFeature handler - individual tree dispatch (BMD-1112)', () => {
  const TREE_ID = 'ee0e8400-e29b-41d4-a716-446655440005'

  // Small × 3 trees: 123 m² of notional area, 0.0492 units in Poor condition.
  function projectWithTree(overrides = {}) {
    const projectRow = makeProject()
    projectRow.project.baseline.trees = [
      {
        featureId: TREE_ID,
        ref: 'T001',
        type: 'Urban tree',
        broadType: 'Individual trees',
        treeSize: 'Small',
        count: 3,
        condition: 'Poor',
        comment: 'Imported tree note',
        sizeSquareMetres: 123,
        area: 123,
        units: 0.0492,
        status: 'Complete',
        ...overrides
      }
    ]
    return projectRow
  }

  // What the details page submits: the tree's broad habitat, which is not
  // editable, its habitat type and its condition.
  function saveTree(projectRow, payload) {
    return updateFeature.handler(
      {
        drizzle: makeTxDrizzle(projectRow),
        auth: AUTH,
        params: { projectId: PROJECT_ID, featureId: TREE_ID },
        payload: {
          broadType: 'Individual trees',
          habitatType: 'Urban tree',
          condition: 'Poor',
          ...payload
        }
      },
      {}
    )
  }

  test('persists a trimmed tree comment and turns a whitespace-only one into null', async () => {
    const trimmed = await saveTree(projectWithTree(), {
      comment: '  tree  note  '
    })
    expect(trimmed.feature.comment).toBe('tree  note')
    // The notional area is untouched: a comment cannot move a tree's size.
    expect(trimmed.feature.sizeSquareMetres).toBe(123)
    expect(setProjectFeature).toHaveBeenCalledWith(
      expect.anything(),
      PROJECT_ID,
      expect.objectContaining({
        layer: 'trees',
        feature: expect.objectContaining({ comment: 'tree  note' })
      })
    )

    const blank = await saveTree(projectWithTree(), { comment: ' \n\t ' })
    expect(blank.feature.comment).toBeNull()
  })

  test('leaves a stored tree comment alone when the edit does not send one', async () => {
    const result = await saveTree(projectWithTree(), {})
    expect(result.feature.comment).toBe('Imported tree note')
  })

  // habitatSizes.trees splits the square metres by urban and rural, so a
  // change of setting writes the refreshed summary with the tree (BMD-1172).
  test('persists a change to the urban/rural habitat type with the refreshed tree sizes', async () => {
    const projectRow = projectWithTree()
    projectRow.project.baseline.habitatSizes = {
      areaHabitats: { totalSquareMetres: 123 },
      hedgerows: { totalMetres: 0 },
      watercourses: { totalMetres: 0 },
      trees: {
        totalSquareMetres: 123,
        urbanSquareMetres: 123,
        ruralSquareMetres: 0
      },
      site: { totalSquareMetres: 0 }
    }

    const result = await saveTree(projectRow, { habitatType: 'Rural tree' })

    expect(result.feature.type).toBe('Rural tree')
    expect(setProjectFeature).toHaveBeenCalledWith(
      expect.anything(),
      PROJECT_ID,
      expect.objectContaining({
        layer: 'trees',
        habitatSizes: expect.objectContaining({
          trees: {
            totalSquareMetres: 123,
            urbanSquareMetres: 0,
            ruralSquareMetres: 123
          }
        })
      })
    )
  })

  // The refusal carries FEATURE_NOT_EDITABLE so the details page can tell it
  // from the bare 400 a refused reference gets, and neither blames the
  // reference for it nor loses the supporting information the user typed
  // (BMD-1112).
  test('refuses a change of a tree to a habitat that is not a tree', async () => {
    await expect(
      saveTree(projectWithTree(), {
        broadType: 'Grassland',
        habitatType: 'Modified grassland'
      })
    ).rejects.toMatchObject({
      output: {
        statusCode: 400,
        payload: { code: 'FEATURE_NOT_EDITABLE' }
      }
    })
    expect(setProjectFeature).not.toHaveBeenCalled()
  })
})

describe('updateFeature handler - watercourse dispatch', () => {
  // The comment is merged by type-agnostic code (mergeBaselineFeature), but
  // only the area and hedgerow paths proved it; a watercourse carries the
  // encroachment selections too, so it is saved through its own recompute.
  test('persists a trimmed watercourse comment and turns a whitespace-only one into null', async () => {
    const drizzle = makeTxDrizzle(makeProject())
    const payload = {
      habitatType: 'Ditches',
      condition: 'Moderate',
      watercourseEncroachment: 'No Encroachment',
      riparianEncroachment: 'No Encroachment'
    }
    const trimmed = await updateFeature.handler(
      {
        drizzle,
        auth: AUTH,
        params: { projectId: PROJECT_ID, featureId: WATERCOURSE_ID },
        payload: { ...payload, comment: '  river  note  ' }
      },
      {}
    )
    expect(trimmed.type).toBe('watercourse')
    expect(trimmed.feature.comment).toBe('river  note')
    expect(setProjectFeature).toHaveBeenCalledWith(
      expect.anything(),
      PROJECT_ID,
      expect.objectContaining({
        layer: 'watercourses',
        feature: expect.objectContaining({ comment: 'river  note' })
      })
    )

    const blank = await updateFeature.handler(
      {
        drizzle,
        auth: AUTH,
        params: { projectId: PROJECT_ID, featureId: WATERCOURSE_ID },
        payload: { ...payload, comment: ' \n\t ' }
      },
      {}
    )
    expect(blank.feature.comment).toBeNull()
  })

  test('stores a submitted CRLF line break as LF on a watercourse', async () => {
    const drizzle = makeTxDrizzle(makeProject())
    const result = await updateFeature.handler(
      {
        drizzle,
        auth: AUTH,
        params: { projectId: PROJECT_ID, featureId: WATERCOURSE_ID },
        payload: {
          habitatType: 'Ditches',
          condition: 'Moderate',
          watercourseEncroachment: 'No Encroachment',
          riparianEncroachment: 'No Encroachment',
          comment: 'one\r\ntwo'
        }
      },
      {}
    )
    expect(result.feature.comment).toBe('one\ntwo')
  })

  test('leaves a stored watercourse comment alone when the edit does not send one', async () => {
    const drizzle = makeTxDrizzle(
      makeProject(undefined, { ...sampleWatercourse, comment: 'kept' })
    )
    const result = await updateFeature.handler(
      {
        drizzle,
        auth: AUTH,
        params: { projectId: PROJECT_ID, featureId: WATERCOURSE_ID },
        payload: {
          habitatType: 'Ditches',
          condition: 'Moderate',
          watercourseEncroachment: 'No Encroachment',
          riparianEncroachment: 'No Encroachment'
        }
      },
      {}
    )
    expect(result.feature.comment).toBe('kept')
  })
})

describe('updateFeature handler - error cases', () => {
  test('throws 404 when the project does not exist', async () => {
    const drizzle = makeTxDrizzle(null)
    await expect(
      updateFeature.handler(
        {
          drizzle,
          auth: AUTH,
          params: { projectId: UNKNOWN_PROJECT_ID, featureId: HABITAT_ID },
          payload: { habitatType: 'Native hedgerow', condition: 'Good' }
        },
        {}
      )
    ).rejects.toThrow(/Project .* not found/)
  })

  test('throws 404 when the feature is missing from every layer', async () => {
    const drizzle = makeTxDrizzle(makeProject())
    await expect(
      updateFeature.handler(
        {
          drizzle,
          auth: AUTH,
          params: { projectId: PROJECT_ID, featureId: UNKNOWN_FEATURE_ID },
          payload: { habitatType: 'Native hedgerow', condition: 'Good' }
        },
        {}
      )
    ).rejects.toThrow(/Feature .* not found/)
  })

  test('saves a watercourse edit with its encroachment fields and recomputed units', async () => {
    const drizzle = makeTxDrizzle(makeProject())
    const result = await updateFeature.handler(
      {
        drizzle,
        auth: AUTH,
        params: { projectId: PROJECT_ID, featureId: WATERCOURSE_ID },
        payload: {
          habitatType: 'Ditches',
          condition: 'Moderate',
          watercourseEncroachment: 'Minor',
          riparianEncroachment: 'Minor/Minor'
        }
      },
      {}
    )

    expect(result.type).toBe('watercourse')
    // Medium (4) × Moderate (2) × 1 km × 0.8 × 0.95 = 6.08
    expect(result.feature).toMatchObject({
      featureId: WATERCOURSE_ID,
      type: 'Ditches',
      condition: 'Moderate',
      watercourseEncroachment: 'Minor',
      riparianEncroachment: 'Minor/Minor',
      distinctiveness: 'Medium',
      status: 'Complete',
      units: 6.08
    })
    expect(setProjectFeature).toHaveBeenCalledWith(
      expect.anything(),
      PROJECT_ID,
      expect.objectContaining({
        actorId: AUTH.credentials.sub,
        layer: 'watercourses',
        unitsTotals: expect.objectContaining({ watercoursesTotal: 6.08 })
      })
    )
  })

  test('saves null units and Incomplete status when a watercourse encroachment is unselected', async () => {
    const drizzle = makeTxDrizzle(makeProject())
    const result = await updateFeature.handler(
      {
        drizzle,
        auth: AUTH,
        params: { projectId: PROJECT_ID, featureId: WATERCOURSE_ID },
        payload: {
          habitatType: 'Ditches',
          condition: 'Moderate',
          watercourseEncroachment: '',
          riparianEncroachment: ''
        }
      },
      {}
    )

    expect(result.feature).toMatchObject({
      type: 'Ditches',
      status: 'Incomplete',
      units: null
    })
  })

  test('rejects an out-of-scope (High/V.High) habitat type with 422', async () => {
    const drizzle = makeTxDrizzle(makeProject())
    await expect(
      updateFeature.handler(
        {
          drizzle,
          auth: AUTH,
          params: { projectId: PROJECT_ID, featureId: HABITAT_ID },
          payload: {
            broadType: 'Grassland',
            habitatType: 'Lowland meadows',
            condition: 'Good'
          }
        },
        {}
      )
    ).rejects.toMatchObject({
      isBoom: true,
      output: {
        statusCode: 422,
        payload: { code: 'HABITAT_DISTINCTIVENESS_NOT_IN_SCOPE' }
      }
    })
    // Nothing is persisted when the edit is rejected.
    expect(setProjectFeature).not.toHaveBeenCalled()
  })

  test('throws 409 when SELECT ... FOR UPDATE times out on a concurrent edit', async () => {
    const lockError = drizzleLockTimeout()
    const drizzle = makeTxDrizzle(makeProject(), { lockError })
    await expect(
      updateFeature.handler(
        {
          drizzle,
          auth: AUTH,
          params: { projectId: PROJECT_ID, featureId: HABITAT_ID },
          payload: { habitatType: 'Lowland meadows', condition: 'Good' }
        },
        {}
      )
    ).rejects.toMatchObject({
      isBoom: true,
      output: { statusCode: 409 }
    })
  })
})

describe('updateFeature validation', () => {
  const paramsSchema = updateFeature.options.validate.params
  const payloadSchema = updateFeature.options.validate.payload

  test('requires UUID projectId and featureId', () => {
    expect(
      paramsSchema.validate({ projectId: PROJECT_ID, featureId: HABITAT_ID })
        .error
    ).toBeUndefined()
    expect(
      paramsSchema.validate({ projectId: 'nope', featureId: HABITAT_ID }).error
    ).toBeDefined()
  })

  test('accepts a payload with hedgerow shape (no broadType)', () => {
    expect(
      payloadSchema.validate({
        habitatType: 'Native hedgerow',
        condition: 'Good'
      }).error
    ).toBeUndefined()
  })

  test('accepts a payload with area shape (broadType + habitatType + condition)', () => {
    expect(
      payloadSchema.validate({
        broadType: 'Grassland',
        habitatType: 'Lowland meadows',
        condition: 'Good'
      }).error
    ).toBeUndefined()
  })

  test('accepts a payload of all nulls and an empty payload (deselected)', () => {
    expect(
      payloadSchema.validate({
        broadType: null,
        habitatType: null,
        condition: null
      }).error
    ).toBeUndefined()
    expect(payloadSchema.validate({}).error).toBeUndefined()
  })

  test('accepts a payload with watercourse encroachment fields', () => {
    expect(
      payloadSchema.validate({
        habitatType: 'Ditches',
        condition: 'Good',
        watercourseEncroachment: 'Minor',
        riparianEncroachment: 'Minor/Minor'
      }).error
    ).toBeUndefined()
  })

  test('accepts a habitat reference (BMD-1061)', () => {
    expect(payloadSchema.validate({ ref: 'B-A1' }).error).toBeUndefined()
  })

  test('trims the habitat reference', () => {
    expect(payloadSchema.validate({ ref: '  B-A1  ' }).value.ref).toBe('B-A1')
  })

  test('accepts a reference of 99 characters once trimmed, counting an emoji as one', () => {
    expect(
      payloadSchema.validate({ ref: ` ${'🌳'.repeat(99)} ` }).error
    ).toBeUndefined()
  })

  test('rejects a reference over 99 characters, rather than cutting it (BMD-1175)', () => {
    const { error } = payloadSchema.validate({ ref: 'x'.repeat(100) })
    expect(error.message).toMatch(/must be 99 characters or fewer/)
  })

  test('rejects a drop-down choice over 99 characters (BMD-1175)', () => {
    const { error } = payloadSchema.validate({ condition: 'c'.repeat(100) })
    expect(error.message).toMatch(/must be 99 characters or fewer/)
  })

  test.each([
    ['empty', ''],
    ['whitespace only', '   '],
    ['null', null]
  ])('rejects a %s habitat reference', (_label, ref) => {
    expect(payloadSchema.validate({ ref }).error).toBeDefined()
  })

  test('rejects a habitat reference holding characters that are not valid UTF-8', () => {
    const { error } = payloadSchema.validate({ ref: 'B-A\uFFFD' })
    expect(error.message).toMatch(/not valid UTF-8/)
  })

  test('rejects a habitat reference holding a lone surrogate, which has no UTF-8 form', () => {
    const { error } = payloadSchema.validate({ ref: 'B-A\uD800' })
    expect(error.message).toMatch(/not valid UTF-8/)
  })

  test('accepts a comment, including null and blank', () => {
    expect(payloadSchema.validate({ comment: 'A note' }).error).toBeUndefined()
    expect(payloadSchema.validate({ comment: null }).error).toBeUndefined()
    expect(payloadSchema.validate({ comment: '' }).error).toBeUndefined()
    expect(payloadSchema.validate({ comment: '  kept  ' }).value.comment).toBe(
      'kept'
    )
  })

  test('accepts a comment of exactly 999 characters, counting an emoji as one', () => {
    expect(
      payloadSchema.validate({ comment: 'a'.repeat(MAX_COMMENT_LENGTH) }).error
    ).toBeUndefined()
    expect(
      payloadSchema.validate({ comment: '🌳'.repeat(MAX_COMMENT_LENGTH) }).error
    ).toBeUndefined()
  })

  // A browser sends a textarea's line break as CRLF, which is stored as the
  // one LF character it is, so the limit is not quietly two characters short
  // of itself for every line break in the comment.
  test('accepts 999 characters whose line break was submitted as CRLF', () => {
    expect(
      payloadSchema.validate({
        comment: `${'a'.repeat(MAX_COMMENT_LENGTH - 2)}\r\na`
      }).error
    ).toBeUndefined()
  })

  test('rejects a comment of 1000 characters', () => {
    const { error } = payloadSchema.validate({
      comment: 'a'.repeat(MAX_COMMENT_LENGTH + 1)
    })
    expect(error.message).toMatch(/longer than 999/)
  })

  test('rejects a comment that is not valid UTF-8', () => {
    expect(
      payloadSchema.validate({ comment: 'note \uFFFD' }).error.message
    ).toMatch(/not valid UTF-8/)
    expect(
      payloadSchema.validate({ comment: 'note \uD800' }).error.message
    ).toMatch(/not valid UTF-8/)
  })

  test('rejects unknown keys to stop the frontend silently leaking new fields', () => {
    expect(
      payloadSchema.validate({
        habitatType: 'Ditches',
        somethingNew: 'value'
      }).error
    ).toBeDefined()
  })
})

describe('#updateFeature — project with a post-intervention document', () => {
  const PI_HABITAT_ID = 'ee0e8400-e29b-41d4-a716-446655440005'

  // The post-intervention document joins back to the baseline on `ref`, so this
  // row describes the same parcel as sampleHabitat.
  function projectRowWithPostIntervention() {
    const projectRow = makeProject()
    projectRow.project.postIntervention = {
      habitats: [
        {
          featureId: PI_HABITAT_ID,
          ref: '1',
          retentionCategory: 'Retained',
          area: 10_000,
          sizeSquareMetres: 10_000,
          units: 4,
          status: 'Complete',
          baseline: {
            type: 'Modified grassland',
            broadType: 'Grassland',
            condition: 'Poor'
          },
          proposed: {
            type: 'Modified grassland',
            broadType: 'Grassland',
            condition: 'Poor',
            advanceYears: 0,
            delayYears: 0
          }
        }
      ],
      trees: [],
      hedgerows: [],
      watercourses: [],
      units: { totalUnits: 4, habitatsTotal: 4 }
    }
    return projectRow
  }

  test('hands the re-derived post-intervention document to the same write', async () => {
    const drizzle = makeTxDrizzle(projectRowWithPostIntervention())

    await updateFeature.handler(
      {
        drizzle,
        auth: AUTH,
        logger: { warn: vi.fn() },
        params: { projectId: PROJECT_ID, featureId: HABITAT_ID },
        payload: {
          broadType: 'Grassland',
          habitatType: 'Other neutral grassland',
          condition: 'Good'
        }
      },
      {}
    )

    const [, , params] = setProjectFeature.mock.calls[0]
    expect(params.documentKey).toBe('baseline')
    expect(params.postIntervention.habitats[0].baseline).toMatchObject({
      type: 'Other neutral grassland',
      condition: 'Good'
    })
    // Retained, so the parcel delivers what the edited baseline holds.
    expect(params.postIntervention.units.habitatsNetUnitChange).toBe(0)
    expect(
      params.postIntervention.tradingRules.areaHabitats.habitatTypes
    ).toEqual([
      expect.objectContaining({
        habitatType: 'Grassland - Other neutral grassland',
        netUnitChange: 0
      })
    ])
  })

  test('renames the feature, the post-intervention row joined to it, and both geometry rows', async () => {
    const drizzle = makeTxDrizzle(projectRowWithPostIntervention())

    const result = await updateFeature.handler(
      {
        drizzle,
        auth: AUTH,
        logger: { warn: vi.fn() },
        params: { projectId: PROJECT_ID, featureId: HABITAT_ID },
        payload: {
          ref: 'B-A1',
          broadType: 'Grassland',
          habitatType: 'Modified grassland',
          condition: 'Poor'
        }
      },
      {}
    )

    expect(result.feature.ref).toBe('B-A1')
    const [, , params] = setProjectFeature.mock.calls[0]
    expect(params.feature.ref).toBe('B-A1')
    expect(params.postIntervention.habitats[0].ref).toBe('B-A1')
    expect(drizzle._tx.update).toHaveBeenCalledTimes(2)
    expect(drizzle._updateSet.mock.calls).toEqual([
      [{ ref: 'B-A1' }],
      [{ ref: 'B-A1' }]
    ])
  })

  test('throws 422 HABITAT_REF_IN_USE when renaming onto another habitat’s reference', async () => {
    const drizzle = makeTxDrizzle(
      makeProject([
        sampleHabitat,
        { ...sampleHabitat, featureId: UNKNOWN_FEATURE_ID, ref: '2' }
      ])
    )

    await expect(
      updateFeature.handler(
        {
          drizzle,
          auth: AUTH,
          params: { projectId: PROJECT_ID, featureId: HABITAT_ID },
          payload: {
            ref: '2',
            broadType: 'Grassland',
            habitatType: 'Modified grassland',
            condition: 'Poor'
          }
        },
        {}
      )
    ).rejects.toMatchObject({
      output: { statusCode: 422, payload: { code: 'HABITAT_REF_IN_USE' } }
    })
    expect(setProjectFeature).not.toHaveBeenCalled()
  })

  test('touches no geometry row when the reference is unchanged', async () => {
    const drizzle = makeTxDrizzle(projectRowWithPostIntervention())

    await updateFeature.handler(
      {
        drizzle,
        auth: AUTH,
        logger: { warn: vi.fn() },
        params: { projectId: PROJECT_ID, featureId: HABITAT_ID },
        payload: {
          broadType: 'Grassland',
          habitatType: 'Other neutral grassland',
          condition: 'Good'
        }
      },
      {}
    )

    expect(drizzle._tx.update).not.toHaveBeenCalled()
  })

  test('sends nothing extra when the project has no post-intervention document', async () => {
    const drizzle = makeTxDrizzle(makeProject())

    await updateFeature.handler(
      {
        drizzle,
        auth: AUTH,
        params: { projectId: PROJECT_ID, featureId: HABITAT_ID },
        payload: {
          broadType: 'Grassland',
          habitatType: 'Other neutral grassland',
          condition: 'Good'
        }
      },
      {}
    )

    const [, , params] = setProjectFeature.mock.calls[0]
    expect(params.postIntervention).toBeNull()
  })
})

describe('#updatePostInterventionFeatureRef — renaming a retained habitat (BMD-1180)', () => {
  const PI_HABITAT_ID = 'ee0e8400-e29b-41d4-a716-446655440005'

  // A Retained post-intervention row joined to sampleHabitat by its ref.
  function projectRowWithRetainedRow(row = {}) {
    const projectRow = makeProject()
    projectRow.project.postIntervention = {
      habitats: [
        {
          featureId: PI_HABITAT_ID,
          ref: '1',
          retentionCategory: 'Retained',
          area: 10_000,
          sizeSquareMetres: 10_000,
          units: 4,
          status: 'Complete',
          baseline: {
            type: 'Modified grassland',
            broadType: 'Grassland',
            condition: 'Poor'
          },
          proposed: {
            type: 'Modified grassland',
            broadType: 'Grassland',
            condition: 'Poor',
            advanceYears: 0,
            delayYears: 0
          },
          ...row
        }
      ],
      trees: [],
      hedgerows: [],
      watercourses: [],
      units: { totalUnits: 4, habitatsTotal: 4 }
    }
    return projectRow
  }

  function renameRequest(drizzle, ref = 'P-1', featureId = PI_HABITAT_ID) {
    return {
      drizzle,
      auth: AUTH,
      logger: { warn: vi.fn() },
      params: { projectId: PROJECT_ID, featureId },
      payload: { ref }
    }
  }

  test('is a PUT at /projects/{projectId}/post-intervention/features/{featureId}', () => {
    expect(updatePostInterventionFeatureRef.method).toBe('PUT')
    expect(updatePostInterventionFeatureRef.path).toBe(
      '/projects/{projectId}/post-intervention/features/{featureId}'
    )
    expect(updatePostInterventionFeatureRef.options.auth).toBe('defra-jwt')
  })

  test('renames the baseline parcel, the retained row and both geometry rows', async () => {
    const drizzle = makeTxDrizzle(projectRowWithRetainedRow())

    const result = await updatePostInterventionFeatureRef.handler(
      renameRequest(drizzle),
      {}
    )

    expect(result).toEqual({
      type: 'habitat',
      feature: expect.objectContaining({ featureId: PI_HABITAT_ID, ref: 'P-1' })
    })
    const [, projectId, params] = setProjectFeature.mock.calls[0]
    expect(projectId).toBe(PROJECT_ID)
    expect(params).toMatchObject({
      documentKey: 'baseline',
      layer: 'habitats',
      index: 0,
      feature: { featureId: HABITAT_ID, ref: 'P-1' },
      actorId: 'test-user-001'
    })
    expect(params.postIntervention.habitats[0].ref).toBe('P-1')
    expect(drizzle._updateSet.mock.calls).toEqual([
      [{ ref: 'P-1' }],
      [{ ref: 'P-1' }]
    ])
  })

  test('renames only the row, and its geometry row, when it is linked to its parent by id', async () => {
    const drizzle = makeTxDrizzle(
      projectRowWithRetainedRow({ parentFeatureId: HABITAT_ID })
    )

    await updatePostInterventionFeatureRef.handler(renameRequest(drizzle), {})

    const [, , params] = setProjectFeature.mock.calls[0]
    expect(params).toMatchObject({
      documentKey: 'postIntervention',
      layer: 'habitats',
      index: 0,
      feature: { featureId: PI_HABITAT_ID, ref: 'P-1' },
      unitsTotals: { totalUnits: 4, habitatsTotal: 4 },
      postIntervention: null
    })
    expect(drizzle._updateSet.mock.calls).toEqual([[{ ref: 'P-1' }]])
  })

  test('touches no geometry row when the reference is unchanged', async () => {
    const drizzle = makeTxDrizzle(projectRowWithRetainedRow())

    await updatePostInterventionFeatureRef.handler(
      renameRequest(drizzle, ' 1 '),
      {}
    )

    expect(drizzle._tx.update).not.toHaveBeenCalled()
  })

  test('throws 400 for a habitat that is not Retained, and saves nothing', async () => {
    const drizzle = makeTxDrizzle(
      projectRowWithRetainedRow({ retentionCategory: 'Enhanced' })
    )

    await expect(
      updatePostInterventionFeatureRef.handler(renameRequest(drizzle), {})
    ).rejects.toMatchObject({ isBoom: true, output: { statusCode: 400 } })
    expect(setProjectFeature).not.toHaveBeenCalled()
  })

  test('throws 422 HABITAT_REF_IN_USE for a reference another baseline habitat carries, and saves nothing', async () => {
    const projectRow = projectRowWithRetainedRow()
    projectRow.project.baseline.habitats.push({
      ...sampleHabitat,
      featureId: UNKNOWN_FEATURE_ID,
      ref: 'A2'
    })
    const drizzle = makeTxDrizzle(projectRow)

    await expect(
      updatePostInterventionFeatureRef.handler(renameRequest(drizzle, 'A2'), {})
    ).rejects.toMatchObject({
      isBoom: true,
      output: {
        statusCode: 422,
        payload: { code: 'HABITAT_REF_IN_USE' }
      }
    })
    expect(setProjectFeature).not.toHaveBeenCalled()
  })

  test('throws 404 when the project does not exist', async () => {
    const drizzle = makeTxDrizzle(null)

    await expect(
      updatePostInterventionFeatureRef.handler(renameRequest(drizzle), {})
    ).rejects.toMatchObject({ isBoom: true, output: { statusCode: 404 } })
  })

  test('throws 404 when no post-intervention row has the id', async () => {
    const drizzle = makeTxDrizzle(projectRowWithRetainedRow())

    await expect(
      updatePostInterventionFeatureRef.handler(
        renameRequest(drizzle, 'P-1', UNKNOWN_FEATURE_ID),
        {}
      )
    ).rejects.toMatchObject({ isBoom: true, output: { statusCode: 404 } })
  })

  test('throws 409 when SELECT ... FOR UPDATE times out on a concurrent edit', async () => {
    const lockError = drizzleLockTimeout()
    const drizzle = makeTxDrizzle(projectRowWithRetainedRow(), { lockError })

    await expect(
      updatePostInterventionFeatureRef.handler(renameRequest(drizzle), {})
    ).rejects.toMatchObject({ isBoom: true, output: { statusCode: 409 } })
  })

  test('passes on an error that is not a lock timeout', async () => {
    const drizzle = makeTxDrizzle(projectRowWithRetainedRow(), {
      lockError: new Error('connection lost')
    })

    await expect(
      updatePostInterventionFeatureRef.handler(renameRequest(drizzle), {})
    ).rejects.toThrow('connection lost')
  })
})

describe('updatePostInterventionFeatureRef validation', () => {
  const payloadSchema =
    updatePostInterventionFeatureRef.options.validate.payload

  test('accepts a reference, trimmed', () => {
    expect(payloadSchema.validate({ ref: '  P-1  ' })).toEqual({
      value: { ref: 'P-1' }
    })
  })

  test('requires a reference', () => {
    expect(payloadSchema.validate({}).error).toBeDefined()
  })

  test.each([
    ['blank', ''],
    ['whitespace-only', '   '],
    ['not valid UTF-8', 'A\uFFFD1'],
    ['a lone surrogate', 'A\uD8001']
  ])('rejects a reference that is %s', (_label, ref) => {
    expect(payloadSchema.validate({ ref }).error).toBeDefined()
  })

  test('rejects any other attribute: nothing else on a Retained habitat is editable', () => {
    expect(
      payloadSchema.validate({ ref: 'P-1', condition: 'Good' }).error
    ).toBeDefined()
  })
})
