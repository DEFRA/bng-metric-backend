import { describe, test, expect, vi, beforeEach } from 'vitest'
import {
  calculateEnhancedWatercoursePostIntervention,
  calculateWatercourseBaseline
} from 'bng-library/metric'
import { validateCreatedWatercourseEdit } from './created-watercourse-edit.js'
import { applyFeatureUpdate } from '../utilities/features/apply-feature-update.js'
import { updatePostInterventionWatercourse } from './habitats.js'
import { setProjectFeature } from '../db/persist-project.js'
import { postInterventionWatercourseSchema } from '../validation/post-intervention/project-post-intervention-schema.js'
import { enrichPostInterventionDocumentWithUnits } from '../utilities/enrichment/post-intervention/enrich-post-intervention-units.js'
import { postInterventionEnrichOptions } from '../utilities/enrichment/post-intervention/post-intervention-enrich-options.js'

vi.mock('../db/persist-project.js', () => ({ setProjectFeature: vi.fn() }))
vi.mock('../db/feature-geometry-refs.js', () => ({ setGeometryRefs: vi.fn() }))

const featureId = 'cccccccc-cccc-cccc-cccc-cccccccccccc'
const projectId = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d'
// The baseline watercourse and the Enhanced one differ in length, so a price
// that read one length for both would show.
const SIZE_METRES = 500
const LENGTH_KM = 0.5
const PROPOSED_METRES = 400
const PROPOSED_KM = 0.4

// BMD-1047: an Enhanced Culvert in Poor condition, enhanced to Ditches, linked
// by ref to its baseline watercourse. A Low distinctiveness baseline may move
// to any Medium distinctiveness watercourse (BMD-820 AC10).
const baseline = { type: 'Culvert', condition: 'Poor' }
const baselineWatercourse = {
  featureId: 'dddddddd-dddd-dddd-dddd-dddddddddddd',
  ref: 'WC-1',
  sizeMetres: SIZE_METRES,
  ...baseline
}
const feature = {
  featureId,
  ref: 'WC-1',
  retentionCategory: 'Enhanced',
  sizeMetres: PROPOSED_METRES,
  units: 1,
  status: 'Complete',
  baseline,
  proposed: {
    type: 'Ditches',
    condition: 'Moderate',
    strategicSignificance: 'Low',
    watercourseEncroachment: 'No Encroachment',
    riparianEncroachment: 'No Encroachment/No Encroachment',
    advanceYears: 0,
    delayYears: 0
  }
}
const edits = {
  ref: 'WC-1',
  habitatType: 'Canals',
  condition: 'Good',
  strategicSignificance: 'High',
  watercourseEncroachment: 'Minor',
  riparianEncroachment: 'Minor/No Encroachment',
  advanceYears: 0,
  delayYears: 2
}

function update(overrides = {}, stored = feature) {
  const watercourses = [baselineWatercourse]
  return applyFeatureUpdate(
    {
      baseline: { watercourses },
      postIntervention: { watercourses: [stored] }
    },
    {
      featureId,
      edits: validateCreatedWatercourseEdit(stored, {
        ...edits,
        ...overrides
      }),
      documentKey: 'postIntervention',
      expectedType: 'watercourse',
      baseline: { watercourses }
    }
  )
}

function request(payload, stored = feature) {
  const row = {
    project: {
      baseline: { watercourses: [baselineWatercourse] },
      postIntervention: { watercourses: [stored] }
    }
  }
  const tx = {
    execute: vi.fn(),
    select: () => ({
      from: () => ({
        where: () => ({ for: () => ({ limit: async () => [row] }) })
      })
    })
  }
  return {
    params: { projectId, featureId },
    payload,
    auth: { credentials: { sub: 'test-user' } },
    drizzle: { transaction: (fn) => fn(tx) }
  }
}

const refused = {
  output: {
    statusCode: 422,
    payload: { code: 'ENHANCEMENT_NOT_VALID', rule: 'offered-enhancement' }
  }
}

// The refusal validateCreatedWatercourseEdit throws, as the route returns it.
function refusal(stored, overrides) {
  try {
    validateCreatedWatercourseEdit(stored, { ...edits, ...overrides })
  } catch (error) {
    return error
  }
  return null
}

beforeEach(() => vi.clearAllMocks())

describe('BMD-1047 Enhanced watercourse edits', () => {
  test('AC12 Scenario A: a complete edit saves its values and the enhanced units against the baseline length', () => {
    const result = update()
    expect(result.status).toBe('ok')
    const expected = calculateEnhancedWatercoursePostIntervention(
      LENGTH_KM,
      PROPOSED_KM,
      'Culvert',
      'Canals',
      'Poor',
      'Good',
      {
        watercourseEncroachment: 'Minor',
        riparianEncroachment: 'Minor/No Encroachment',
        advanceYears: 0,
        delayYears: 2,
        strategicSignificance: 'High'
      }
    )
    expect(expected.units).toBeGreaterThan(0)
    expect(result.feature).toMatchObject({
      ref: 'WC-1',
      retentionCategory: 'Enhanced',
      status: 'Complete',
      units: expected.units,
      baseline,
      proposed: {
        type: 'Canals',
        condition: 'Good',
        strategicSignificance: 'High',
        watercourseEncroachment: 'Minor',
        riparianEncroachment: 'Minor/No Encroachment',
        advanceYears: 0,
        delayYears: 2,
        difficulty: expected.difficulty
      }
    })
    // A distinctiveness uplift from Culvert is a fixed 10 years.
    expect(result.feature.proposed.standardTimeToTargetCondition).toContain(
      '10'
    )
    expect(result.unitsTotals.watercoursesTotal).toBe(expected.units)
    expect(
      postInterventionWatercourseSchema.validate(result.feature).error
    ).toBeUndefined()
  })

  test.each([
    ['strategic significance', { strategicSignificance: null }],
    ['target condition', { condition: null }],
    ['habitat type', { habitatType: null, condition: null }],
    ['watercourse encroachment', { watercourseEncroachment: null }],
    ['riparian encroachment', { riparianEncroachment: null }],
    ['advance', { advanceYears: null }],
    ['delay', { delayYears: null }]
  ])(
    'AC12 Scenario B: a blank %s saves zero units and Incomplete',
    (_field, overrides) => {
      const result = update(overrides)
      expect(result.status).toBe('ok')
      expect(result.feature).toMatchObject({
        status: 'Incomplete',
        units: 0,
        retentionCategory: 'Enhanced'
      })
    }
  )

  test('a Medium baseline keeps its habitat type and moves to a better condition', () => {
    const ditches = {
      ...feature,
      baseline: { type: 'Ditches', condition: 'Moderate' },
      proposed: { ...feature.proposed, type: 'Ditches', condition: 'Good' }
    }
    expect(
      validateCreatedWatercourseEdit(ditches, {
        ...edits,
        habitatType: 'Ditches',
        condition: 'Fairly Good'
      })
    ).toMatchObject({ habitatType: 'Ditches', condition: 'Fairly Good' })
  })

  test.each([
    ['a Medium baseline moved to another habitat type', 'Ditches', 'Canals'],
    ['a Medium baseline kept at its own condition', 'Ditches', 'Ditches']
  ])(
    'refuses %s as an invalid enhancement',
    (_case, baselineType, habitatType) => {
      const stored = {
        ...feature,
        baseline: { type: baselineType, condition: 'Moderate' }
      }
      expect(
        refusal(stored, { habitatType, condition: 'Moderate' })
      ).toMatchObject(refused)
    }
  )

  test('refuses Culvert as the enhanced habitat type', () => {
    expect(
      refusal(feature, { habitatType: 'Culvert', condition: 'Poor' })
    ).toMatchObject(refused)
  })

  // The PO's ruling (BMD-1046 testing): a stored choice the list does not
  // offer is cleared on the edit page, so it is never sent back. Unlike an
  // Enhanced hedgerow's, a resent one is refused, not kept.
  test('refuses a stored habitat type and condition its baseline no longer offers, sent back unchanged', () => {
    const stored = {
      ...feature,
      baseline: { type: 'Ditches', condition: 'Good' },
      proposed: { ...feature.proposed, type: 'Ditches', condition: 'Good' }
    }
    expect(
      refusal(stored, { habitatType: 'Ditches', condition: 'Good' })
    ).toMatchObject(refused)
  })

  test('an omitted habitat type and condition keep the stored ones, unchecked', () => {
    const { habitatType: _type, condition: _condition, ...rest } = edits
    expect(
      validateCreatedWatercourseEdit(feature, { ...rest, ref: 'WC-1 renamed' })
    ).toMatchObject({ habitatType: 'Ditches', condition: 'Moderate' })
  })

  test('the encroachment lists are not restricted by the enhancement rules', async () => {
    const saved = await updatePostInterventionWatercourse.handler(
      request({
        ...edits,
        watercourseEncroachment: 'Major',
        riparianEncroachment: 'Major/Major'
      })
    )
    expect(saved).toMatchObject({
      status: 'Complete',
      proposed: {
        watercourseEncroachment: 'Major',
        riparianEncroachment: 'Major/Major'
      }
    })
  })

  test('the route saves an edit and returns the saved watercourse', async () => {
    const saved = await updatePostInterventionWatercourse.handler(
      request(edits)
    )
    expect(saved).toMatchObject({
      status: 'Complete',
      proposed: { type: 'Canals', condition: 'Good' }
    })
    expect(setProjectFeature).toHaveBeenCalledWith(
      expect.anything(),
      projectId,
      expect.objectContaining({ feature: saved })
    )
  })

  test('the route refuses an invalid enhancement and writes nothing', async () => {
    await expect(
      updatePostInterventionWatercourse.handler(
        request({ ...edits, habitatType: 'Culvert', condition: 'Poor' })
      )
    ).rejects.toMatchObject(refused)
    expect(setProjectFeature).not.toHaveBeenCalled()
  })

  test('a Created watercourse still chooses from the creation list', () => {
    expect(
      validateCreatedWatercourseEdit(
        { ...feature, retentionCategory: 'Created' },
        { ...edits, habitatType: 'Culvert', condition: 'Poor' }
      )
    ).toMatchObject({ habitatType: 'Culvert' })
  })

  test('a rename is priced against the baseline it was renamed from, and records that parent', () => {
    const { units } = update().feature
    const result = update({ ref: 'WC-1 renamed' })
    expect(result.status).toBe('ok')
    expect(result.feature).toMatchObject({
      ref: 'WC-1 renamed',
      status: 'Complete',
      parentFeatureId: baselineWatercourse.featureId,
      units
    })
    // Saving it again, now by its parent, keeps the units.
    const again = update({ ref: 'WC-1 renamed' }, result.feature)
    expect(again.feature.units).toBe(units)
  })

  test('a BNG Service template watercourse that names no parent is priced by its new ref when renamed', () => {
    // A template row that names no parent finds none by its old ref, so the
    // baseline watercourse carrying its old ref must not price the rename.
    const template = { ...feature, templateTable: 'Watercourses' }
    const watercourses = [baselineWatercourse]
    const result = applyFeatureUpdate(
      {
        baseline: { watercourses },
        postIntervention: { template: 'bng-service', watercourses: [template] }
      },
      {
        featureId,
        edits: { ...edits, ref: 'WC-1 renamed' },
        documentKey: 'postIntervention',
        expectedType: 'watercourse',
        baseline: { watercourses }
      }
    )
    expect(result.status).toBe('ok')
    // A template watercourse edit re-derives the post-intervention document,
    // which prices the renamed row as an upload would: matched to no baseline,
    // it is Incomplete with no units.
    expect(result.feature).toMatchObject({
      ref: 'WC-1 renamed',
      units: null,
      status: 'Incomplete'
    })
    expect(result.feature).not.toHaveProperty('parentFeatureId')
  })
})

describe('the watercourse enhancement unit loss error after an edit', () => {
  const NO_ENCROACHMENT = {
    watercourseEncroachment: 'No Encroachment',
    riparianEncroachment: 'No Encroachment/No Encroachment'
  }
  const MAJOR_ENCROACHMENT = {
    watercourseEncroachment: 'Major',
    riparianEncroachment: 'Major/Major'
  }
  const PARENT_ID = '11111111-1111-4111-8111-111111111111'
  const RETAINED_ID = '22222222-2222-4222-8222-000000000001'
  const ENHANCED_ID = '22222222-2222-4222-8222-000000000002'
  const PARENT_METRES = 100
  const PARENT_KM = 0.1
  const RETAINED_METRES = 40
  const ENHANCED_METRES = 90
  const ditches = {
    type: 'Ditches',
    condition: 'Moderate',
    strategicSignificance: 'Low',
    ...NO_ENCROACHMENT
  }
  const parent = {
    featureId: PARENT_ID,
    ref: 'R001',
    sizeMetres: PARENT_METRES,
    ...ditches,
    units: calculateWatercourseBaseline(
      PARENT_KM,
      'Ditches',
      'Moderate',
      NO_ENCROACHMENT.watercourseEncroachment,
      NO_ENCROACHMENT.riparianEncroachment
    ).units,
    status: 'Complete'
  }

  function part(id, retentionCategory, sizeMetres, proposed) {
    return {
      featureId: id,
      parentFeatureId: PARENT_ID,
      templateTable: 'Watercourses',
      ref: 'R001',
      retentionCategory,
      properties: {},
      sizeMetres,
      units: null,
      status: 'Incomplete',
      baseline: { ...ditches },
      proposed
    }
  }

  /**
   * A BNG Service template watercourse kept 40 m of its 100 m baseline and
   * re-meandered the rest into 90 m, imported with the given encroachment.
   */
  function importSplit(encroachment) {
    const baselineDocument = { watercourses: [parent] }
    const postIntervention = {
      template: 'bng-service',
      habitats: [],
      hedgerows: [],
      watercourses: [
        part(RETAINED_ID, 'Retained', RETAINED_METRES, { ...ditches }),
        part(ENHANCED_ID, 'Enhanced', ENHANCED_METRES, {
          ...ditches,
          condition: 'Good',
          advanceYears: 0,
          delayYears: 0,
          ...encroachment
        })
      ]
    }
    enrichPostInterventionDocumentWithUnits(
      postIntervention,
      undefined,
      postInterventionEnrichOptions(baselineDocument)
    )
    return { baselineDocument, postIntervention }
  }

  /**
   * A legacy watercourse: the whole 100 m baseline enhanced, matched by ref,
   * imported with the given encroachment.
   */
  function importLegacy(encroachment) {
    const baselineDocument = { watercourses: [parent] }
    const enhanced = part(ENHANCED_ID, 'Enhanced', PARENT_METRES, {
      ...ditches,
      condition: 'Good',
      advanceYears: 0,
      delayYears: 0,
      ...encroachment
    })
    delete enhanced.parentFeatureId
    delete enhanced.templateTable
    const postIntervention = {
      habitats: [],
      hedgerows: [],
      watercourses: [enhanced]
    }
    enrichPostInterventionDocumentWithUnits(
      postIntervention,
      undefined,
      postInterventionEnrichOptions(baselineDocument)
    )
    return { baselineDocument, postIntervention }
  }

  function editEncroachment(imported, encroachment) {
    const { baselineDocument, postIntervention } = imported
    const stored = postIntervention.watercourses.find(
      (watercourse) => watercourse.featureId === ENHANCED_ID
    )
    return applyFeatureUpdate(
      { baseline: baselineDocument, postIntervention },
      {
        featureId: ENHANCED_ID,
        edits: validateCreatedWatercourseEdit(stored, {
          ref: 'R001',
          habitatType: 'Ditches',
          condition: 'Good',
          strategicSignificance: 'Low',
          advanceYears: 0,
          delayYears: 0,
          ...encroachment
        }),
        documentKey: 'postIntervention',
        expectedType: 'watercourse',
        baseline: baselineDocument
      }
    )
  }

  test('an edit that lifts the units above the baseline clears it', () => {
    const imported = importSplit(MAJOR_ENCROACHMENT)
    expect(imported.postIntervention.watercourses[1].enhancementUnitLoss).toBe(
      true
    )

    const result = editEncroachment(imported, NO_ENCROACHMENT)

    expect(result.status).toBe('ok')
    expect(result.feature.status).toBe('Complete')
    expect(result.feature.enhancementUnitLoss).toBe(false)
  })

  test('an edit that takes the units below the baseline raises it', () => {
    const imported = importSplit(NO_ENCROACHMENT)
    expect(imported.postIntervention.watercourses[1].enhancementUnitLoss).toBe(
      false
    )

    const result = editEncroachment(imported, MAJOR_ENCROACHMENT)

    expect(result.status).toBe('ok')
    expect(result.feature.status).toBe('Complete')
    expect(result.feature.enhancementUnitLoss).toBe(true)
  })

  describe('on a legacy watercourse, which an edit re-prices alone', () => {
    test('an edit that lifts the units above the baseline clears it', () => {
      const imported = importLegacy(MAJOR_ENCROACHMENT)
      expect(
        imported.postIntervention.watercourses[0].enhancementUnitLoss
      ).toBe(true)

      const result = editEncroachment(imported, NO_ENCROACHMENT)

      expect(result.status).toBe('ok')
      expect(result.feature.status).toBe('Complete')
      expect(result.feature.units).toBeGreaterThan(parent.units)
      expect(result.feature.enhancementUnitLoss).toBe(false)
    })

    test('an edit that takes the units below the baseline raises it', () => {
      const imported = importLegacy(NO_ENCROACHMENT)
      expect(
        imported.postIntervention.watercourses[0].enhancementUnitLoss
      ).toBe(false)

      const result = editEncroachment(imported, MAJOR_ENCROACHMENT)

      expect(result.status).toBe('ok')
      expect(result.feature.status).toBe('Complete')
      expect(result.feature.units).toBeLessThan(parent.units)
      expect(result.feature.enhancementUnitLoss).toBe(true)
    })

    test('an edit that makes a rejected enhancement valid, with a loss, raises it', () => {
      const imported = importLegacy(MAJOR_ENCROACHMENT)
      const [stored] = imported.postIntervention.watercourses
      // As an import leaves an enhancement that broke a rule.
      stored.invalidEnhancement = 'medium-watercourse'
      stored.status = 'Incomplete'
      stored.units = null
      stored.enhancementUnitLoss = false

      const result = editEncroachment(imported, MAJOR_ENCROACHMENT)

      expect(result.status).toBe('ok')
      expect(result.feature).not.toHaveProperty('invalidEnhancement')
      expect(result.feature.status).toBe('Complete')
      expect(result.feature.units).toBeLessThan(parent.units)
      expect(result.feature.enhancementUnitLoss).toBe(true)
    })

    test('an edit that leaves the units uncalculated clears it', () => {
      const imported = importLegacy(MAJOR_ENCROACHMENT)

      const result = editEncroachment(imported, {
        ...MAJOR_ENCROACHMENT,
        riparianEncroachment: null
      })

      expect(result.status).toBe('ok')
      expect(result.feature).toMatchObject({ status: 'Incomplete', units: 0 })
      expect(result.feature.enhancementUnitLoss).toBe(false)
    })
  })
})
