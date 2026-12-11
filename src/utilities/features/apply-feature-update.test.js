import { describe, test, expect, vi } from 'vitest'

import { watercourseTradingRuleStatuses } from '../project/watercourse-trading-rule-statuses.js'
import { APPLY_RESULT, applyFeatureUpdate } from './apply-feature-update.js'

const HABITAT_ID = 'aa0e8400-e29b-41d4-a716-446655440001'
const HEDGEROW_ID = 'bb0e8400-e29b-41d4-a716-446655440002'
const WATERCOURSE_ID = 'cc0e8400-e29b-41d4-a716-446655440003'

function projectFixture() {
  return {
    name: 'Fixture',
    baseline: {
      habitats: [
        {
          featureId: HABITAT_ID,
          ref: 'A1',
          type: 'Modified grassland',
          broadType: 'Grassland',
          condition: 'Poor',
          sizeSquareMetres: 10_000,
          units: 4
        }
      ],
      hedgerows: [
        {
          featureId: HEDGEROW_ID,
          ref: 'H1',
          type: null,
          condition: null,
          sizeMetres: 1000
        }
      ],
      watercourses: [],
      units: {
        totalUnits: 4,
        habitatsTotal: 4,
        verticalHabitatsTotal: 0,
        hedgerowsTotal: 0,
        watercoursesTotal: 0
      }
    }
  }
}

const LOW_STRATEGIC_SIGNIFICANCE =
  'Area/compensation not in local strategy/ no local strategy'

describe('applyFeatureUpdate — habitat dispatch', () => {
  test('recomputes derived fields and writes them under canonical keys', () => {
    const result = applyFeatureUpdate(projectFixture(), {
      featureId: HABITAT_ID,
      edits: {
        broadType: 'Grassland',
        habitatType: 'Other neutral grassland',
        condition: 'Good'
      }
    })

    expect(result.status).toBe(APPLY_RESULT.OK)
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
    // The canonical key is `units` — guard against the BMD-480 regression
    // where the area route wrote `habitatUnits` instead.
    expect(result.feature.habitatUnits).toBeUndefined()
    // Surgical-write locators used by persist-project.js.
    expect(result.layer).toBe('habitats')
    expect(result.index).toBe(0)
    expect(result.unitsTotals).toEqual(result.project.baseline.units)
  })

  test('refreshes baseline.units totals so the habitat-list summary stays in sync', () => {
    const result = applyFeatureUpdate(projectFixture(), {
      featureId: HABITAT_ID,
      edits: {
        broadType: 'Grassland',
        habitatType: 'Other neutral grassland',
        condition: 'Good'
      }
    })
    expect(result.project.baseline.units).toEqual({
      totalUnits: 12,
      habitatsTotal: 12,
      verticalHabitatsTotal: 0,
      hedgerowsTotal: 0,
      watercoursesTotal: 0,
      treesTotal: 0,
      treesUrbanTotal: 0,
      treesRuralTotal: 0
    })
  })

  test('preserves non-edited fields on the feature', () => {
    const result = applyFeatureUpdate(projectFixture(), {
      featureId: HABITAT_ID,
      edits: {
        broadType: 'Grassland',
        habitatType: 'Other neutral grassland',
        condition: 'Good'
      }
    })
    expect(result.feature.ref).toBe('A1')
    expect(result.feature.sizeSquareMetres).toBe(10_000)
  })

  test('does not mutate the input project', () => {
    const project = projectFixture()
    const before = JSON.stringify(project)
    applyFeatureUpdate(project, {
      featureId: HABITAT_ID,
      edits: {
        broadType: 'Grassland',
        habitatType: 'Other neutral grassland',
        condition: 'Good'
      }
    })
    expect(JSON.stringify(project)).toBe(before)
  })

  test('treats whitespace-only edit strings as null', () => {
    const result = applyFeatureUpdate(projectFixture(), {
      featureId: HABITAT_ID,
      edits: {
        broadType: '   ',
        habitatType: 'Lowland meadows',
        condition: 'Good'
      }
    })

    expect(result.status).toBe(APPLY_RESULT.OK)
    expect(result.feature.broadType).toBeNull()
  })

  test('passes through a non-string, non-null edit value unchanged', () => {
    const result = applyFeatureUpdate(projectFixture(), {
      featureId: HABITAT_ID,
      edits: {
        broadType: 42,
        habitatType: 'Lowland meadows',
        condition: 'Good'
      }
    })

    expect(result.status).toBe(APPLY_RESULT.OK)
    expect(result.feature.broadType).toBe(42)
  })

  test('handles a habitat feature with no sizeSquareMetres property', () => {
    const project = projectFixture()
    delete project.baseline.habitats[0].sizeSquareMetres

    const result = applyFeatureUpdate(project, {
      featureId: HABITAT_ID,
      edits: {
        broadType: 'Grassland',
        habitatType: 'Other neutral grassland',
        condition: 'Good'
      }
    })

    expect(result.status).toBe(APPLY_RESULT.OK)
    expect(result.feature.units).toBeDefined()
  })

  test('handles a hedgerow feature with no sizeMetres property', () => {
    const project = projectFixture()
    delete project.baseline.hedgerows[0].sizeMetres

    const result = applyFeatureUpdate(project, {
      featureId: HEDGEROW_ID,
      edits: { habitatType: 'Native hedgerow', condition: 'Good' }
    })

    expect(result.status).toBe(APPLY_RESULT.OK)
    expect(result.feature.units).toBeDefined()
  })
})

describe('applyFeatureUpdate — hedgerow dispatch', () => {
  test('persists hedgerow shape under canonical keys', () => {
    const result = applyFeatureUpdate(projectFixture(), {
      featureId: HEDGEROW_ID,
      edits: {
        habitatType: 'Native hedgerow',
        condition: 'Good'
      }
    })
    expect(result.status).toBe(APPLY_RESULT.OK)
    expect(result.type).toBe('hedgerow')
    expect(result.layer).toBe('hedgerows')
    // 1 km × Low (2) × Good (3) × 1 SS = 6 units. Pins the wiring from the
    // helper through `recomputeHedgerow` to the engine.
    expect(result.feature).toMatchObject({
      featureId: HEDGEROW_ID,
      type: 'Native hedgerow',
      condition: 'Good',
      distinctiveness: 'Low',
      distinctivenessScore: 2,
      conditionScore: 3,
      units: 6,
      status: 'Complete'
    })
    expect(result.feature.broadType).toBeUndefined()
  })

  test('updates the hedgerows layer, not habitats', () => {
    const result = applyFeatureUpdate(projectFixture(), {
      featureId: HEDGEROW_ID,
      edits: { habitatType: 'Native hedgerow', condition: 'Good' }
    })
    expect(result.project.baseline.hedgerows[0].type).toBe('Native hedgerow')
    expect(result.project.baseline.habitats[0].type).toBe('Modified grassland')
  })
})

describe('applyFeatureUpdate — error outcomes', () => {
  test('returns FEATURE_NOT_FOUND when the featureId is absent', () => {
    const result = applyFeatureUpdate(projectFixture(), {
      featureId: '99999999-9999-9999-9999-999999999999',
      edits: { habitatType: null, condition: null }
    })
    expect(result.status).toBe(APPLY_RESULT.FEATURE_NOT_FOUND)
  })

  test('returns FEATURE_NOT_FOUND when the project has no baseline', () => {
    const result = applyFeatureUpdate(
      { name: 'Bare' },
      { featureId: HABITAT_ID, edits: {} }
    )
    expect(result.status).toBe(APPLY_RESULT.FEATURE_NOT_FOUND)
  })

  test('returns FEATURE_WRONG_TYPE when expectedType differs from the data', () => {
    const result = applyFeatureUpdate(projectFixture(), {
      featureId: HEDGEROW_ID,
      edits: { habitatType: 'X', condition: 'Y' },
      expectedType: 'habitat'
    })
    expect(result.status).toBe(APPLY_RESULT.FEATURE_WRONG_TYPE)
    expect(result.type).toBe('hedgerow')
  })

  test('accepts the matching expectedType', () => {
    const result = applyFeatureUpdate(projectFixture(), {
      featureId: HABITAT_ID,
      edits: {
        broadType: 'Grassland',
        habitatType: 'Other neutral grassland',
        condition: 'Good'
      },
      expectedType: 'habitat'
    })
    expect(result.status).toBe(APPLY_RESULT.OK)
  })

  test('returns UNSUPPORTED_TYPE for a post-intervention watercourse featureId', () => {
    // Post-intervention watercourse editing is out of scope for BMD-597 — the
    // baseline path is supported (see the watercourse dispatch suite below).
    const project = postInterventionProjectFixture()
    project.postIntervention.watercourses = [
      {
        featureId: WATERCOURSE_ID,
        ref: 'W1',
        sizeMetres: 1000,
        proposed: { type: 'Other rivers and streams' }
      }
    ]
    const result = applyFeatureUpdate(project, {
      featureId: WATERCOURSE_ID,
      edits: { habitatType: 'Other rivers and streams', condition: 'Moderate' },
      documentKey: 'postIntervention'
    })
    expect(result.status).toBe(APPLY_RESULT.UNSUPPORTED_TYPE)
    expect(result.type).toBe('watercourse')
  })
})

describe('applyFeatureUpdate — watercourse dispatch', () => {
  function watercourseProjectFixture() {
    const project = projectFixture()
    project.baseline.watercourses = [
      {
        featureId: WATERCOURSE_ID,
        ref: 'W1',
        type: null,
        condition: null,
        watercourseEncroachment: null,
        riparianEncroachment: null,
        sizeMetres: 1000
      }
    ]
    return project
  }

  test('persists the watercourse shape, encroachments and units when Complete', () => {
    const result = applyFeatureUpdate(watercourseProjectFixture(), {
      featureId: WATERCOURSE_ID,
      edits: {
        habitatType: 'Ditches',
        condition: 'Moderate',
        watercourseEncroachment: 'Minor',
        riparianEncroachment: 'Minor/Minor'
      }
    })
    expect(result.status).toBe(APPLY_RESULT.OK)
    expect(result.type).toBe('watercourse')
    expect(result.layer).toBe('watercourses')
    // Medium (4) × Moderate (2) × 1 km × 0.8 × 0.95 = 6.08
    expect(result.feature).toMatchObject({
      type: 'Ditches',
      condition: 'Moderate',
      watercourseEncroachment: 'Minor',
      riparianEncroachment: 'Minor/Minor',
      distinctiveness: 'Medium',
      distinctivenessScore: 4,
      units: 6.08,
      status: 'Complete'
    })
    expect(result.unitsTotals.watercoursesTotal).toBe(6.08)
  })

  test('saves null units and Incomplete when an encroachment is unselected (Scenario B)', () => {
    const result = applyFeatureUpdate(watercourseProjectFixture(), {
      featureId: WATERCOURSE_ID,
      edits: {
        habitatType: 'Ditches',
        condition: 'Moderate',
        watercourseEncroachment: 'Minor',
        riparianEncroachment: ''
      }
    })
    expect(result.status).toBe(APPLY_RESULT.OK)
    expect(result.feature).toMatchObject({
      type: 'Ditches',
      condition: 'Moderate',
      watercourseEncroachment: 'Minor',
      riparianEncroachment: null,
      distinctiveness: 'Medium',
      units: null,
      status: 'Incomplete'
    })
    expect(result.unitsTotals.watercoursesTotal).toBe(0)
  })

  test('handles a watercourse feature with no sizeMetres property', () => {
    const project = watercourseProjectFixture()
    delete project.baseline.watercourses[0].sizeMetres

    const result = applyFeatureUpdate(project, {
      featureId: WATERCOURSE_ID,
      edits: {
        habitatType: 'Ditches',
        condition: 'Moderate',
        watercourseEncroachment: 'Minor',
        riparianEncroachment: 'Minor/Minor'
      }
    })

    // No size → cannot compute units, but the row still saves as Incomplete
    // with its distinctiveness resolved.
    expect(result.status).toBe(APPLY_RESULT.OK)
    expect(result.feature).toMatchObject({
      distinctiveness: 'Medium',
      units: null,
      status: 'Incomplete'
    })
  })

  test('offers the culvert encroachment values and computes units for a culvert', () => {
    const result = applyFeatureUpdate(watercourseProjectFixture(), {
      featureId: WATERCOURSE_ID,
      edits: {
        habitatType: 'Culvert',
        condition: 'Poor',
        watercourseEncroachment: 'N/A - Culvert',
        riparianEncroachment: 'N/A - Culvert'
      }
    })
    expect(result.status).toBe(APPLY_RESULT.OK)
    // Low (2) × Poor (1) × 1 km × 0.68 × 1 = 1.36
    expect(result.feature).toMatchObject({
      type: 'Culvert',
      distinctiveness: 'Low',
      units: 1.36,
      status: 'Complete'
    })
  })
})

describe('applyFeatureUpdate — out-of-scope distinctiveness', () => {
  function watercourseProjectFixture() {
    const project = projectFixture()
    project.baseline.watercourses = [
      {
        featureId: WATERCOURSE_ID,
        ref: 'W1',
        type: null,
        condition: null,
        watercourseEncroachment: null,
        riparianEncroachment: null,
        sizeMetres: 1000
      }
    ]
    return project
  }

  test('rejects a V.High area habitat and persists nothing', () => {
    const project = projectFixture()
    const before = JSON.stringify(project)
    const result = applyFeatureUpdate(project, {
      featureId: HABITAT_ID,
      edits: {
        broadType: 'Grassland',
        habitatType: 'Lowland meadows',
        condition: 'Good'
      }
    })
    expect(result.status).toBe(APPLY_RESULT.OUT_OF_SCOPE)
    expect(result.type).toBe('habitat')
    expect(result.distinctiveness).toBe('V.High')
    expect(result.feature).toBeUndefined()
    // Nothing is written back to the project.
    expect(JSON.stringify(project)).toBe(before)
  })

  test('rejects a High hedgerow', () => {
    const result = applyFeatureUpdate(projectFixture(), {
      featureId: HEDGEROW_ID,
      edits: {
        habitatType: 'Species-rich native hedgerow with trees',
        condition: 'Good'
      }
    })
    expect(result.status).toBe(APPLY_RESULT.OUT_OF_SCOPE)
    expect(result.type).toBe('hedgerow')
    expect(result.distinctiveness).toBe('High')
  })

  test('rejects a High watercourse', () => {
    const result = applyFeatureUpdate(watercourseProjectFixture(), {
      featureId: WATERCOURSE_ID,
      edits: {
        habitatType: 'Other rivers and streams',
        condition: 'Moderate',
        watercourseEncroachment: 'Minor',
        riparianEncroachment: 'Minor/Minor'
      }
    })
    expect(result.status).toBe(APPLY_RESULT.OUT_OF_SCOPE)
    expect(result.type).toBe('watercourse')
    expect(result.distinctiveness).toBe('High')
  })
})

function postInterventionProjectFixture() {
  return {
    name: 'PI Fixture',
    baseline: {
      units: {
        totalUnits: 10,
        habitatsTotal: 6,
        verticalHabitatsTotal: 0,
        hedgerowsTotal: 2,
        watercoursesTotal: 1,
        treesTotal: 1,
        treesUrbanTotal: 1,
        treesRuralTotal: 0
      }
    },
    postIntervention: {
      habitats: [
        {
          featureId: HABITAT_ID,
          ref: 'H1-1',
          retentionCategory: 'Retained',
          area: 10_000,
          sizeSquareMetres: 10_000,
          units: null,
          status: 'Incomplete',
          baseline: {
            type: 'Modified grassland',
            broadType: 'Grassland',
            condition: 'Moderate',
            conditionScore: null,
            distinctiveness: null,
            distinctivenessScore: null
          },
          proposed: {
            type: 'Modified grassland',
            broadType: 'Grassland',
            condition: 'Poor',
            conditionScore: null,
            distinctiveness: null,
            distinctivenessScore: null,
            advanceYears: 0,
            delayYears: 0
          }
        }
      ],
      hedgerows: [
        {
          featureId: HEDGEROW_ID,
          ref: 'HW1',
          retentionCategory: 'Retained',
          sizeMetres: 500,
          units: null,
          status: 'Incomplete',
          baseline: {
            type: 'Species-rich native hedgerow',
            condition: 'Moderate',
            conditionScore: null,
            distinctiveness: null,
            distinctivenessScore: null
          },
          proposed: {
            type: null,
            condition: null,
            conditionScore: null,
            distinctiveness: null,
            distinctivenessScore: null,
            advanceYears: 0,
            delayYears: 0
          }
        }
      ],
      watercourses: [],
      units: {
        totalUnits: 0,
        habitatsTotal: 0,
        verticalHabitatsTotal: 0,
        hedgerowsTotal: 0,
        watercoursesTotal: 0
      }
    }
  }
}

/**
 * A post-intervention project whose single parcel is Enhanced, so an edit to the
 * proposed habitat moves units between habitat types — the case the trading
 * rules have to recompute for. The stored baseline carries the parcel's
 * baseline units, which is where the trading rules read them from.
 */
function enhancedProjectFixture() {
  return {
    name: 'Enhanced PI Fixture',
    baseline: {
      habitats: [
        {
          featureId: HABITAT_ID,
          ref: 'H1-1',
          type: 'Modified grassland',
          broadType: 'Grassland',
          units: 3
        }
      ],
      units: { totalUnits: 3, habitatsTotal: 3 }
    },
    postIntervention: {
      habitats: [
        {
          featureId: HABITAT_ID,
          ref: 'H1-1',
          retentionCategory: 'Enhanced',
          area: 10_000,
          sizeSquareMetres: 10_000,
          units: null,
          status: 'Incomplete',
          baseline: {
            type: 'Modified grassland',
            broadType: 'Grassland',
            condition: 'Poor'
          },
          proposed: {
            type: 'Modified grassland',
            broadType: 'Grassland',
            condition: 'Moderate',
            // Enhancement needs a valid Proposed Strategic Significance, otherwise the
            // edit prices it at zero (BMD-1051).
            strategicSignificance:
              'Area/compensation not in local strategy/ no local strategy',
            advanceYears: 0,
            delayYears: 0
          }
        }
      ],
      trees: [],
      hedgerows: [],
      watercourses: [],
      units: {}
    }
  }
}

describe('applyFeatureUpdate — postIntervention documentKey', () => {
  test('writes edits into the proposed sub-object, not top-level fields', () => {
    const result = applyFeatureUpdate(postInterventionProjectFixture(), {
      featureId: HABITAT_ID,
      edits: {
        broadType: 'Grassland',
        habitatType: 'Lowland meadows',
        condition: 'Good'
      },
      documentKey: 'postIntervention'
    })

    expect(result.status).toBe(APPLY_RESULT.OK)
    const feature = result.feature
    // proposed side should be updated
    expect(feature.proposed.type).toBe('Lowland meadows')
    expect(feature.proposed.broadType).toBe('Grassland')
    expect(feature.proposed.condition).toBe('Good')
    expect(typeof feature.proposed.distinctiveness).toBe('string')
    expect(typeof feature.proposed.conditionScore).toBe('number')
    // top-level units and status should be updated
    expect(typeof feature.units).toBe('number')
    expect(feature.status).toBe('Complete')
    // top-level type/condition should NOT be set
    expect(feature).not.toHaveProperty('type')
    expect(feature).not.toHaveProperty('condition')
    expect(feature).not.toHaveProperty('distinctiveness')
  })

  test('enriches baseline sub-object with informational scores', () => {
    const result = applyFeatureUpdate(postInterventionProjectFixture(), {
      featureId: HABITAT_ID,
      edits: {
        broadType: 'Grassland',
        habitatType: 'Lowland meadows',
        condition: 'Good'
      },
      documentKey: 'postIntervention'
    })

    expect(result.feature.baseline.type).toBe('Modified grassland')
    expect(result.feature.baseline.condition).toBe('Moderate')
    expect(result.feature.baseline.distinctiveness).toBeTruthy()
    expect(typeof result.feature.baseline.conditionScore).toBe('number')
  })

  test('refreshes postIntervention.units totals', () => {
    const result = applyFeatureUpdate(postInterventionProjectFixture(), {
      featureId: HABITAT_ID,
      edits: {
        broadType: 'Grassland',
        habitatType: 'Lowland meadows',
        condition: 'Good'
      },
      documentKey: 'postIntervention'
    })

    expect(result.project.postIntervention.units.habitatsTotal).toBeGreaterThan(
      0
    )
    expect(result.unitsTotals).toEqual(result.project.postIntervention.units)
    expect(result.unitsTotals).toEqual(
      expect.objectContaining({
        habitatsNetUnitChange:
          result.project.postIntervention.units.habitatsTotal - 7,
        habitatsNetUnitChangePercentage:
          ((result.project.postIntervention.units.habitatsTotal - 7) / 7) * 100,
        hedgerowsNetUnitChange: -2,
        hedgerowsNetUnitChangePercentage: -100,
        watercoursesNetUnitChange: -1,
        watercoursesNetUnitChangePercentage: -100
      })
    )
  })

  test('refreshes postIntervention.tradingRules after an edit', () => {
    // Enhancement delivers into the proposed habitat, so re-typing the parcel
    // moves its units between bands: the Low baseline habitat keeps its deficit
    // and the new Medium habitat takes the delivered units.
    const result = applyFeatureUpdate(enhancedProjectFixture(), {
      featureId: HABITAT_ID,
      edits: {
        broadType: 'Grassland',
        habitatType: 'Other neutral grassland',
        condition: 'Moderate'
      },
      documentKey: 'postIntervention'
    })

    const { areaHabitats } = result.project.postIntervention.tradingRules
    expect(areaHabitats.habitatTypes).toEqual([
      expect.objectContaining({
        habitatType: 'Grassland - Modified grassland',
        distinctiveness: 'Low',
        netUnitChange: -3
      }),
      expect.objectContaining({
        habitatType: 'Grassland - Other neutral grassland',
        broadHabitat: 'Grassland',
        distinctiveness: 'Medium'
      })
    ])
    expect(areaHabitats.medium.surplus).toBeGreaterThan(0)
    expect(areaHabitats.low.netUnitChange).toBe(-3)
    expect(result.tradingRules).toEqual(
      result.project.postIntervention.tradingRules
    )
  })

  // BMD-1051 — an edit re-prices the feature with its stored strategic
  // significance. A stored Medium (imported before Medium was rejected, say)
  // is nulled and priced at zero, and the request logger hears about it.
  test('warns through the request logger when the stored strategic significance is invalid', () => {
    const project = enhancedProjectFixture()
    project.postIntervention.habitats[0].proposed.strategicSignificance =
      'Location ecologically desirable but not in local strategy'
    const logger = { warn: vi.fn() }

    const result = applyFeatureUpdate(project, {
      featureId: HABITAT_ID,
      edits: {
        broadType: 'Grassland',
        habitatType: 'Other neutral grassland',
        condition: 'Moderate'
      },
      documentKey: 'postIntervention',
      logger
    })

    expect(result.status).toBe(APPLY_RESULT.OK)
    expect(result.feature.units).toBeNull()
    expect(result.feature.status).toBe('Incomplete')
    expect(result.feature.proposed.strategicSignificance).toBeNull()
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'strategic-significance-invalid',
        featureId: HABITAT_ID,
        ref: 'H1-1',
        reason: 'medium'
      }),
      expect.stringContaining('invalid proposed strategic significance')
    )
  })

  test('re-typing an enhanced parcel into a Low habitat empties the Medium band', () => {
    const result = applyFeatureUpdate(enhancedProjectFixture(), {
      featureId: HABITAT_ID,
      edits: {
        broadType: 'Urban',
        habitatType: 'Allotments',
        condition: 'Moderate'
      },
      documentKey: 'postIntervention'
    })

    const { areaHabitats } = result.project.postIntervention.tradingRules
    expect(areaHabitats.medium.broadHabitats).toEqual([])
    expect(areaHabitats.medium.surplus).toBe(0)
    expect(areaHabitats.low.cumulativeAvailability).toBe(
      areaHabitats.low.netUnitChange
    )
  })

  test('writes hedgerow type into proposed.type, not a top-level field', () => {
    const result = applyFeatureUpdate(postInterventionProjectFixture(), {
      featureId: HEDGEROW_ID,
      edits: {
        habitatType: 'Native hedgerow',
        condition: 'Good'
      },
      documentKey: 'postIntervention'
    })

    expect(result.status).toBe(APPLY_RESULT.OK)
    expect(result.type).toBe('hedgerow')
    expect(result.feature.proposed.type).toBe('Native hedgerow')
    expect(result.feature.proposed.condition).toBe('Good')
    expect(result.feature).not.toHaveProperty('type')
    expect(result.feature).not.toHaveProperty('condition')
  })

  test('refreshes the hedgerow trading rules when a created hedgerow is re-typed', () => {
    // A created hedgerow delivers into its proposed type, so re-typing it moves
    // its units between bands. The stored baseline hedgerow is what it nets
    // against.
    const project = postInterventionProjectFixture()
    project.baseline.hedgerows = [{ type: 'Native hedgerow', units: 2 }]
    project.postIntervention.hedgerows[0].retentionCategory = 'Created'
    project.postIntervention.hedgerows[0].proposed.strategicSignificance =
      LOW_STRATEGIC_SIGNIFICANCE

    const asMedium = applyFeatureUpdate(project, {
      featureId: HEDGEROW_ID,
      edits: { habitatType: 'Native hedgerow with trees', condition: 'Good' },
      documentKey: 'postIntervention'
    })
    const mediumRules = asMedium.project.postIntervention.tradingRules.hedgerows
    const delivered = asMedium.feature.units
    expect(delivered).toBeGreaterThan(0)
    expect(mediumRules.medium.netUnitChange).toBe(delivered)
    expect(mediumRules.low.netUnitChange).toBe(-2)
    expect(asMedium.tradingRules.hedgerows).toEqual(mediumRules)

    const asLow = applyFeatureUpdate(asMedium.project, {
      featureId: HEDGEROW_ID,
      edits: { habitatType: 'Line of trees', condition: 'Good' },
      documentKey: 'postIntervention'
    })
    const lowRules = asLow.project.postIntervention.tradingRules.hedgerows
    expect(lowRules.medium.netUnitChange).toBe(0)
    expect(lowRules.habitatTypes.map((habitat) => habitat.habitatType)).toEqual(
      ['Line of trees', 'Native hedgerow']
    )
    expect(lowRules.low.netUnitChange).toBeCloseTo(asLow.feature.units - 2, 12)
  })
})

describe('applyFeatureUpdate — baseline edit with a post-intervention document', () => {
  const PI_HABITAT_ID = 'dd0e8400-e29b-41d4-a716-446655440004'
  const ONE_HECTARE = 10_000

  // The post-intervention document keeps its own copy of the baseline (the
  // Baseline * GeoPackage columns), joined back to the baseline document on
  // `ref` — the two documents assign featureIds independently.
  function projectWithPostInterventionFixture() {
    return {
      name: 'Baseline edit fixture',
      baseline: {
        habitats: [
          {
            featureId: HABITAT_ID,
            ref: 'A1',
            type: 'Modified grassland',
            broadType: 'Grassland',
            condition: 'Poor',
            area: ONE_HECTARE,
            sizeSquareMetres: ONE_HECTARE,
            units: 2,
            status: 'Complete'
          }
        ],
        trees: [],
        hedgerows: [],
        watercourses: [],
        units: {
          totalUnits: 2,
          habitatsTotal: 2,
          verticalHabitatsTotal: 0,
          hedgerowsTotal: 0,
          watercoursesTotal: 0
        }
      },
      postIntervention: {
        habitats: [
          {
            featureId: PI_HABITAT_ID,
            ref: 'A1',
            retentionCategory: 'Retained',
            area: ONE_HECTARE,
            sizeSquareMetres: ONE_HECTARE,
            units: 2,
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
        units: { totalUnits: 2, habitatsTotal: 2 }
      }
    }
  }

  const RETYPE_EDIT = {
    broadType: 'Grassland',
    habitatType: 'Other neutral grassland',
    condition: 'Good'
  }

  test('keeps a hedgerow rejected for its strategic significance unpriced when edited', () => {
    // BMD-1051. A post-intervention hedgerow edit is priced through the
    // hedgerow enrichment, so a created hedgerow rejected on import (Medium,
    // here) stays nulled at null units and Incomplete after a type or
    // condition edit, rather than coming back priced.
    const project = postInterventionProjectFixture()
    const hedgerow = project.postIntervention.hedgerows[0]
    hedgerow.retentionCategory = 'Created'
    hedgerow.proposed.strategicSignificance =
      'Location ecologically desirable but not in local strategy'

    const result = applyFeatureUpdate(project, {
      featureId: HEDGEROW_ID,
      edits: { habitatType: 'Native hedgerow with trees', condition: 'Good' },
      documentKey: 'postIntervention'
    })

    expect(result.feature).toMatchObject({ units: null, status: 'Incomplete' })
    expect(result.feature.proposed).toMatchObject({
      type: 'Native hedgerow with trees',
      condition: 'Good',
      strategicSignificance: null,
      rejectedStrategicSignificance:
        'Location ecologically desirable but not in local strategy'
    })
  })

  test('prices a created hedgerow edit with its creation multipliers', () => {
    // The baseline calculator priced a post-intervention hedgerow edit as if
    // the hedgerow already existed. Through the enrichment, a created hedgerow
    // takes its time to target and difficulty, and its strategic significance.
    const project = postInterventionProjectFixture()
    const hedgerow = project.postIntervention.hedgerows[0]
    hedgerow.retentionCategory = 'Created'
    hedgerow.proposed.strategicSignificance = LOW_STRATEGIC_SIGNIFICANCE

    const result = applyFeatureUpdate(project, {
      featureId: HEDGEROW_ID,
      edits: { habitatType: 'Native hedgerow with trees', condition: 'Good' },
      documentKey: 'postIntervention'
    })

    expect(result.feature.status).toBe('Complete')
    expect(result.feature.proposed.timeMultiplier).toBeLessThan(1)
    expect(result.feature.proposed.strategicSignificanceCategory).toBe('Low')
  })
  test('brings the post-intervention copy of the baseline with the edit', () => {
    const result = applyFeatureUpdate(projectWithPostInterventionFixture(), {
      featureId: HABITAT_ID,
      edits: RETYPE_EDIT
    })

    const [habitat] = result.postIntervention.habitats
    expect(habitat.baseline).toMatchObject({
      type: 'Other neutral grassland',
      broadType: 'Grassland',
      condition: 'Good'
    })
    // Retained, so the proposed side was a copy of the baseline and moves too.
    expect(habitat.proposed).toMatchObject({
      type: 'Other neutral grassland',
      condition: 'Good'
    })
  })

  test('recomputes the trading-rules figures against the edited baseline', () => {
    const result = applyFeatureUpdate(projectWithPostInterventionFixture(), {
      featureId: HABITAT_ID,
      edits: RETYPE_EDIT
    })

    const { areaHabitats } = result.postIntervention.tradingRules
    // The Low-band habitat the stored figures were measured against is gone:
    // both sides of the comparison now name the habitat the user chose.
    expect(areaHabitats.habitatTypes).toEqual([
      expect.objectContaining({
        habitatType: 'Grassland - Other neutral grassland',
        distinctiveness: 'Medium',
        // A Retained parcel delivers exactly what the baseline holds, so it
        // nets out — only true once both sides were re-derived together.
        netUnitChange: 0
      })
    ])
    expect(areaHabitats.medium.deficit).toBe(0)
  })

  test('recomputes the post-intervention units and net unit change', () => {
    const result = applyFeatureUpdate(projectWithPostInterventionFixture(), {
      featureId: HABITAT_ID,
      edits: RETYPE_EDIT
    })

    expect(result.postIntervention.units.habitatsTotal).toBe(
      result.unitsTotals.habitatsTotal
    )
    expect(result.postIntervention.units.habitatsNetUnitChange).toBe(0)
    expect(result.postIntervention.units.habitatsNetUnitChangePercentage).toBe(
      0
    )
  })

  test('re-prices a stored Medium or blank on an edit to another feature, keeping the value', () => {
    // BMD-1051. A project saved before invalid values were rejected priced
    // Medium at ×1.10 and blank as Low. An edit to any baseline feature
    // re-derives the whole post-intervention document, so A2 and A3 are
    // re-priced though only A1 was edited: nulled, null units, Incomplete,
    // with the rejected value kept.
    const project = projectWithPostInterventionFixture()
    const MEDIUM = 'Location ecologically desirable but not in local strategy'
    for (const ref of ['A2', 'A3']) {
      project.baseline.habitats.push({
        ...project.baseline.habitats[0],
        featureId: `baseline-${ref}`,
        ref
      })
    }
    for (const [ref, strategicSignificance] of [
      ['A2', MEDIUM],
      ['A3', '']
    ]) {
      project.postIntervention.habitats.push({
        ...project.postIntervention.habitats[0],
        featureId: `post-intervention-${ref}`,
        ref,
        retentionCategory: 'Enhanced',
        units: 3,
        proposed: {
          ...project.postIntervention.habitats[0].proposed,
          condition: 'Good',
          strategicSignificance
        }
      })
    }

    const result = applyFeatureUpdate(project, {
      featureId: HABITAT_ID,
      edits: RETYPE_EDIT
    })

    const byRef = Object.fromEntries(
      result.postIntervention.habitats.map((h) => [h.ref, h])
    )
    for (const [ref, rejected] of [
      ['A2', MEDIUM],
      ['A3', null]
    ]) {
      expect(byRef[ref]).toMatchObject({ units: null, status: 'Incomplete' })
      expect(byRef[ref].proposed).toMatchObject({
        strategicSignificance: null,
        rejectedStrategicSignificance: rejected
      })
    }
    expect(byRef.A1.status).toBe('Complete')
  })

  test('leaves the caller’s stored document untouched', () => {
    const project = projectWithPostInterventionFixture()
    const stored = structuredClone(project.postIntervention)

    const result = applyFeatureUpdate(project, {
      featureId: HABITAT_ID,
      edits: RETYPE_EDIT
    })

    expect(project.postIntervention).toEqual(stored)
    expect(result.project.postIntervention).toBe(result.postIntervention)
  })

  test('editing a baseline watercourse changes the watercourse trading-rules status', () => {
    // A post-intervention watercourse cannot be edited here. The watercourse
    // edit that moves the figures is a baseline edit: it re-derives the
    // post-intervention document, including tradingRules.watercourses. The
    // stored figures say the Medium band is in deficit; the retained ditch
    // cancels, so the status must leave Not met.
    const project = projectWithPostInterventionFixture()
    const ditch = {
      type: 'Ditches',
      condition: 'Poor',
      watercourseEncroachment: 'Minor',
      riparianEncroachment: 'Minor/Minor'
    }
    project.baseline.watercourses = [
      {
        featureId: WATERCOURSE_ID,
        ref: 'W1',
        sizeMetres: 1000,
        ...ditch
      }
    ]
    project.postIntervention.watercourses = [
      {
        featureId: 'ee0e8400-e29b-41d4-a716-446655440005',
        ref: 'W1',
        retentionCategory: 'Retained',
        sizeMetres: 1000,
        baseline: { ...ditch },
        proposed: { ...ditch, advanceYears: 0, delayYears: 0 }
      }
    ]
    project.postIntervention.tradingRules = {
      watercourses: {
        habitats: [],
        medium: { surplus: 0, deficit: -4 },
        low: { netUnitChange: 0, cumulativeAvailability: -4 }
      }
    }

    expect(
      watercourseTradingRuleStatuses(project.postIntervention, project.baseline)
        .overall
    ).toBe('Not met')

    const result = applyFeatureUpdate(project, {
      featureId: WATERCOURSE_ID,
      edits: { habitatType: 'Ditches', condition: 'Good', ...ditch }
    })

    expect(result.status).toBe(APPLY_RESULT.OK)
    expect(result.type).toBe('watercourse')
    expect(
      watercourseTradingRuleStatuses(
        result.postIntervention,
        result.project.baseline
      ).overall
    ).toBe('Met')
  })

  test('returns no post-intervention document when the project has none', () => {
    const result = applyFeatureUpdate(projectFixture(), {
      featureId: HABITAT_ID,
      edits: RETYPE_EDIT
    })

    expect(result.postIntervention).toBeNull()
    expect(result.project.postIntervention).toBeUndefined()
  })

  test('does not re-derive on a post-intervention edit', () => {
    // That edit is already recomputing the document it belongs to.
    const result = applyFeatureUpdate(postInterventionProjectFixture(), {
      featureId: HABITAT_ID,
      edits: {
        broadType: 'Grassland',
        habitatType: 'Lowland meadows',
        condition: 'Good'
      },
      documentKey: 'postIntervention'
    })

    expect(result.postIntervention).toBeNull()
  })

  test('warns about a Retained row with no baseline feature to match', () => {
    const project = projectWithPostInterventionFixture()
    project.postIntervention.habitats[0].ref = 'Z9'
    const logger = { warn: vi.fn() }

    applyFeatureUpdate(project, {
      featureId: HABITAT_ID,
      edits: RETYPE_EDIT,
      logger
    })

    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('Z9'))
  })
})

describe('applyFeatureUpdate — a baseline ref shared by two features', () => {
  const SECOND_HABITAT_ID = 'ff0e8400-e29b-41d4-a716-446655440006'
  const PI_HABITAT_ID = 'dd0e8400-e29b-41d4-a716-446655440007'
  const ONE_HECTARE = 10_000

  function areaHabitat(featureId, overrides) {
    return {
      featureId,
      ref: 'A1',
      type: 'Modified grassland',
      broadType: 'Grassland',
      condition: 'Poor',
      area: ONE_HECTARE,
      sizeSquareMetres: ONE_HECTARE,
      units: 2,
      status: 'Complete',
      ...overrides
    }
  }

  // Both parcels carry ref A1 — legitimate in the metric where parcels combine
  // or split. The post-intervention row's imported baseline values name the
  // grassland one.
  function sharedRefProjectFixture() {
    return {
      name: 'Shared ref fixture',
      baseline: {
        habitats: [
          areaHabitat(HABITAT_ID),
          areaHabitat(SECOND_HABITAT_ID, {
            type: 'Allotments',
            broadType: 'Urban'
          })
        ],
        trees: [],
        hedgerows: [],
        watercourses: [],
        units: {
          totalUnits: 4,
          habitatsTotal: 4,
          verticalHabitatsTotal: 0,
          hedgerowsTotal: 0,
          watercoursesTotal: 0
        }
      },
      postIntervention: {
        habitats: [
          {
            featureId: PI_HABITAT_ID,
            ref: 'A1',
            retentionCategory: 'Retained',
            area: ONE_HECTARE,
            sizeSquareMetres: ONE_HECTARE,
            units: 2,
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
        units: { totalUnits: 2, habitatsTotal: 2 }
      }
    }
  }

  test('follows the parcel the edit moved, not the other one sharing its ref', () => {
    // Only resolvable against the PRE-edit baseline: after the edit, the parcel
    // the row describes no longer carries the values the row imported.
    const logger = { warn: vi.fn() }

    const result = applyFeatureUpdate(sharedRefProjectFixture(), {
      featureId: HABITAT_ID,
      edits: {
        broadType: 'Grassland',
        habitatType: 'Other neutral grassland',
        condition: 'Good'
      },
      logger
    })

    expect(result.postIntervention.habitats[0].baseline).toMatchObject({
      type: 'Other neutral grassland',
      broadType: 'Grassland',
      condition: 'Good'
    })
    expect(logger.warn).not.toHaveBeenCalled()
  })

  test('leaves the row alone when the edit was to the other parcel', () => {
    const result = applyFeatureUpdate(sharedRefProjectFixture(), {
      featureId: SECOND_HABITAT_ID,
      edits: {
        broadType: 'Urban',
        habitatType: 'Vacant/derelict land/bareground',
        condition: 'Poor'
      }
    })

    // The row named the grassland parcel, which this edit did not touch.
    expect(result.postIntervention.habitats[0].baseline).toMatchObject({
      type: 'Modified grassland',
      condition: 'Poor'
    })
  })
})

describe('applyFeatureUpdate — enhancement rules', () => {
  /** The enhanced parcel as an import that broke a rule leaves it. */
  function rejectedOnImportFixture() {
    const project = enhancedProjectFixture()
    project.baseline.habitats[0].condition = 'Poor'
    const [habitat] = project.postIntervention.habitats
    habitat.invalidEnhancement = 'low-area'
    for (const field of Object.keys(habitat.proposed)) {
      habitat.proposed[field] = null
    }
    return project
  }

  test('refuses an edit that leaves an invalid enhancement, and changes nothing', () => {
    const project = enhancedProjectFixture()
    const before = JSON.stringify(project)

    const result = applyFeatureUpdate(project, {
      featureId: HABITAT_ID,
      edits: {
        broadType: 'Grassland',
        habitatType: 'Modified grassland',
        condition: 'Poor'
      },
      documentKey: 'postIntervention'
    })

    expect(result).toEqual({
      status: APPLY_RESULT.INVALID_ENHANCEMENT,
      type: 'habitat',
      rule: 'low-area'
    })
    expect(JSON.stringify(project)).toBe(before)
  })

  test('accepts a valid enhancement, and removes the rule its import broke', () => {
    const result = applyFeatureUpdate(rejectedOnImportFixture(), {
      featureId: HABITAT_ID,
      edits: {
        broadType: 'Grassland',
        habitatType: 'Other neutral grassland',
        condition: 'Moderate'
      },
      documentKey: 'postIntervention'
    })

    expect(result.status).toBe(APPLY_RESULT.OK)
    expect(result.feature).not.toHaveProperty('invalidEnhancement')
    expect(result.feature.proposed.type).toBe('Other neutral grassland')
    expect(result.project.postIntervention.habitats[0]).not.toHaveProperty(
      'invalidEnhancement'
    )
  })

  test('does not check a feature that is not enhanced', () => {
    const project = enhancedProjectFixture()
    project.postIntervention.habitats[0].retentionCategory = 'Created'

    const result = applyFeatureUpdate(project, {
      featureId: HABITAT_ID,
      edits: {
        broadType: 'Grassland',
        habitatType: 'Modified grassland',
        condition: 'Poor'
      },
      documentKey: 'postIntervention'
    })

    expect(result.status).toBe(APPLY_RESULT.OK)
  })

  test('keeps the rule an import broke through a baseline edit', () => {
    const result = applyFeatureUpdate(rejectedOnImportFixture(), {
      featureId: HABITAT_ID,
      edits: {
        broadType: 'Grassland',
        habitatType: 'Modified grassland',
        condition: 'Moderate'
      }
    })

    expect(result.status).toBe(APPLY_RESULT.OK)
    const [habitat] = result.postIntervention.habitats
    expect(habitat.baseline.condition).toBe('Moderate')
    expect(habitat.invalidEnhancement).toBe('low-area')
  })
})

describe('applyFeatureUpdate — editing the habitat reference (BMD-1061)', () => {
  const PI_HABITAT_ID = 'ee0e8400-e29b-41d4-a716-446655440005'
  const KEEP_HABITAT = {
    broadType: 'Grassland',
    habitatType: 'Modified grassland',
    condition: 'Poor'
  }

  function projectWithPostIntervention() {
    const project = projectFixture()
    project.postIntervention = {
      habitats: [
        {
          featureId: PI_HABITAT_ID,
          ref: 'A1',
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
    return project
  }

  test('saves a new reference on a baseline area habitat', () => {
    const result = applyFeatureUpdate(projectFixture(), {
      featureId: HABITAT_ID,
      edits: { ...KEEP_HABITAT, ref: 'B-A1' }
    })

    expect(result.status).toBe(APPLY_RESULT.OK)
    expect(result.feature.ref).toBe('B-A1')
    expect(result.project.baseline.habitats[0].ref).toBe('B-A1')
  })

  test('saves a new reference on a baseline hedgerow', () => {
    const result = applyFeatureUpdate(projectFixture(), {
      featureId: HEDGEROW_ID,
      edits: { habitatType: null, condition: null, ref: 'B-H1' }
    })

    expect(result.feature.ref).toBe('B-H1')
  })

  test('keeps the stored reference when the edit does not send one', () => {
    const result = applyFeatureUpdate(projectFixture(), {
      featureId: HABITAT_ID,
      edits: KEEP_HABITAT
    })

    expect(result.feature.ref).toBe('A1')
  })

  test('trims the reference, as an import does (BMD-1058)', () => {
    const result = applyFeatureUpdate(projectFixture(), {
      featureId: HABITAT_ID,
      edits: { ...KEEP_HABITAT, ref: `  ${'x'.repeat(99)}  ` }
    })

    expect(result.feature.ref).toBe('x'.repeat(99))
  })

  test('keeps the stored reference when the edit sends a blank one', () => {
    // The route refuses a blank ref; the apply step still never stores one.
    const result = applyFeatureUpdate(projectFixture(), {
      featureId: HABITAT_ID,
      edits: { ...KEEP_HABITAT, ref: '   ' }
    })

    expect(result.feature.ref).toBe('A1')
  })

  test('renames the post-intervention row joined to the renamed baseline habitat', () => {
    const result = applyFeatureUpdate(projectWithPostIntervention(), {
      featureId: HABITAT_ID,
      edits: { ...KEEP_HABITAT, ref: 'B-A1' }
    })

    expect(result.postIntervention.habitats[0].ref).toBe('B-A1')
  })

  test('refuses to rename onto a reference another area habitat carries', () => {
    const project = projectFixture()
    project.baseline.habitats.push({
      featureId: 'ff0e8400-e29b-41d4-a716-446655440006',
      ref: 'A2'
    })

    const result = applyFeatureUpdate(project, {
      featureId: HABITAT_ID,
      edits: { ...KEEP_HABITAT, ref: 'A2' }
    })

    expect(result).toEqual({
      status: APPLY_RESULT.REF_IN_USE,
      type: 'habitat',
      ref: 'A2'
    })
  })

  test('refuses to rename a hedgerow onto a watercourse’s reference', () => {
    const project = projectFixture()
    project.baseline.watercourses.push({
      featureId: WATERCOURSE_ID,
      ref: 'W1'
    })

    const result = applyFeatureUpdate(project, {
      featureId: HEDGEROW_ID,
      edits: { habitatType: null, condition: null, ref: 'W1' }
    })

    expect(result.status).toBe(APPLY_RESULT.REF_IN_USE)
  })

  test('lets a BNG Service template baseline rename onto a reference another habitat carries (BMD-1180 AC7)', () => {
    const project = projectFixture()
    project.baseline.template = { name: 'BNG Service', version: '1.0' }
    project.baseline.habitats.push({
      featureId: 'ff0e8400-e29b-41d4-a716-446655440006',
      ref: 'A2'
    })

    const result = applyFeatureUpdate(project, {
      featureId: HABITAT_ID,
      edits: { ...KEEP_HABITAT, ref: 'A2' }
    })

    expect(result.status).toBe(APPLY_RESULT.OK)
    expect(result.feature.ref).toBe('A2')
  })

  test('lets a BNG Service template hedgerow take a watercourse’s reference', () => {
    const project = projectFixture()
    project.baseline.template = { name: 'BNG Service', version: '1.0' }
    project.baseline.watercourses.push({
      featureId: WATERCOURSE_ID,
      ref: 'W1'
    })

    const result = applyFeatureUpdate(project, {
      featureId: HEDGEROW_ID,
      edits: { habitatType: null, condition: null, ref: 'W1' }
    })

    expect(result.status).toBe(APPLY_RESULT.OK)
  })

  test('saves a reference an import already shared when the edit keeps it', () => {
    const project = projectFixture()
    project.baseline.habitats.push({
      featureId: 'ff0e8400-e29b-41d4-a716-446655440006',
      ref: 'A1'
    })

    const result = applyFeatureUpdate(project, {
      featureId: HABITAT_ID,
      edits: { ...KEEP_HABITAT, ref: 'A1' }
    })

    expect(result.status).toBe(APPLY_RESULT.OK)
  })

  test('ignores a reference sent with a post-intervention edit', () => {
    const project = projectWithPostIntervention()
    const result = applyFeatureUpdate(project, {
      featureId: PI_HABITAT_ID,
      documentKey: 'postIntervention',
      edits: { ...KEEP_HABITAT, ref: 'P-A1' }
    })

    expect(result.status).toBe(APPLY_RESULT.OK)
    expect(result.feature.ref).toBe('A1')
  })
})

describe('applyFeatureUpdate — a BNG Service template upload’s lost habitats (BMD-1083)', () => {
  const PARENT_ID = 'dd0e8400-e29b-41d4-a716-446655440004'
  const CHILD_ID = 'ee0e8400-e29b-41d4-a716-446655440005'
  const NO_LOCAL_STRATEGY =
    'Area/compensation not in local strategy/ no local strategy'

  /** A parcel lost to a creation of another type, linked to it. */
  function templateProject({ template = true, lostHabitats } = {}) {
    const parent = {
      featureId: PARENT_ID,
      ref: 'H1',
      type: 'Modified grassland',
      broadType: 'Grassland',
      condition: 'Moderate',
      sizeSquareMetres: 10_000,
      units: 4
    }
    return {
      name: 'Template fixture',
      baseline: { habitats: [parent], units: {} },
      postIntervention: {
        habitats: [
          {
            featureId: CHILD_ID,
            parentFeatureId: PARENT_ID,
            ref: 'H1',
            retentionCategory: 'Created',
            area: 10_000,
            sizeSquareMetres: 10_000,
            units: null,
            status: 'Incomplete',
            baseline: {
              type: 'Modified grassland',
              broadType: 'Grassland',
              condition: 'Moderate'
            },
            proposed: {
              type: 'Other neutral grassland',
              broadType: 'Grassland',
              condition: 'Moderate',
              strategicSignificance: NO_LOCAL_STRATEGY,
              advanceYears: 0,
              delayYears: 0
            }
          }
        ],
        trees: [],
        hedgerows: [],
        watercourses: [],
        units: {},
        ...(template
          ? { template: { name: 'bng-service', version: '1.0' } }
          : {}),
        ...(lostHabitats ? { lostHabitats } : {})
      }
    }
  }

  // Its parent's own type, in a lower condition, 30+ years in advance: the
  // parent recorded as getting worse, as the guide's steps ask.
  const retype = (project) =>
    applyFeatureUpdate(project, {
      featureId: CHILD_ID,
      // The Created area edit page's whole form (BMD-1048).
      edits: {
        ref: 'H1',
        broadType: 'Grassland',
        habitatType: 'Modified grassland',
        condition: 'Poor',
        strategicSignificance: 'Low',
        advanceYears: '30+',
        delayYears: 0
      },
      documentKey: 'postIntervention'
    })

  test('works them out again when an edit changes a creation’s type to its parent’s', () => {
    const result = retype(
      templateProject({
        lostHabitats: [
          {
            layer: 'habitats',
            featureId: PARENT_ID,
            outcome: 'lost',
            recreatedAs: []
          }
        ]
      })
    )

    expect(result.status).toBe(APPLY_RESULT.OK)
    expect(result.project.postIntervention.lostHabitats).toEqual([
      expect.objectContaining({
        featureId: PARENT_ID,
        outcome: 'lostAndRecreated',
        recreatedAs: [CHILD_ID]
      })
    ])
  })

  test.each([
    ['a template upload gives it none', true, undefined],
    ['a legacy upload finds it by the old ref', false, PARENT_ID]
  ])(
    'renaming a Created area that names no parent, whose old ref a baseline parcel shares: %s (BMD-1086)',
    (_, template, parentFeatureId) => {
      const project = templateProject({ template })
      delete project.postIntervention.habitats[0].parentFeatureId

      const result = applyFeatureUpdate(project, {
        featureId: CHILD_ID,
        // The Created area edit page's whole form (BMD-1048).
        edits: {
          ref: 'H1 renamed',
          broadType: 'Grassland',
          habitatType: 'Other neutral grassland',
          condition: 'Moderate',
          strategicSignificance: 'Low',
          advanceYears: 0,
          delayYears: 0
        },
        documentKey: 'postIntervention'
      })

      expect(result.status).toBe(APPLY_RESULT.OK)
      expect(result.feature).toMatchObject({
        ref: 'H1 renamed',
        referenceEdited: true
      })
      expect(result.feature.parentFeatureId).toBe(parentFeatureId)
    }
  )

  test('gives a template upload saved before they were recorded its lost habitats', () => {
    const result = retype(templateProject())

    expect(result.lostHabitats).toEqual([
      expect.objectContaining({
        featureId: PARENT_ID,
        outcome: 'lostAndRecreated'
      })
    ])
  })

  test('refreshes the parent’s baseline outcomes with them, all of it lost to a creation of another type', () => {
    const result = retype(templateProject())

    expect(result.baselineOutcomes).toEqual([
      {
        layer: 'habitats',
        featureId: PARENT_ID,
        retained: { sizeSquareMetres: 0, units: 0 },
        enhanced: { sizeSquareMetres: 0, units: 0 },
        lost: { sizeSquareMetres: 10_000, units: 4 }
      }
    ])
    expect(result.project.postIntervention.baselineOutcomes).toEqual(
      result.baselineOutcomes
    )
  })

  test('keeps a parent lost and re-created when an edit saves its creation’s habitat in the short form', () => {
    const project = templateProject()
    // As imported: both sides carry the metric's prefixed label.
    project.baseline.habitats[0].type = 'Grassland - Modified grassland'
    Object.assign(project.postIntervention.habitats[0].proposed, {
      type: 'Grassland - Modified grassland',
      condition: 'Poor'
    })

    const result = retype(project)

    expect(result.feature.proposed.type).toBe('Modified grassland')
    expect(result.lostHabitats).toEqual([
      expect.objectContaining({
        featureId: PARENT_ID,
        outcome: 'lostAndRecreated',
        recreatedAs: [CHILD_ID]
      })
    ])
  })

  // An edit giving a Created area its parent's own type makes it the parent
  // getting worse, held to the guide's steps: a lower condition and 30+ years
  // in advance, unless it is put back after a delay.
  describe('an edit to its parent’s own type', () => {
    const edit = (project, overrides) =>
      applyFeatureUpdate(project, {
        featureId: CHILD_ID,
        edits: {
          ref: 'H1',
          broadType: 'Grassland',
          habitatType: 'Modified grassland',
          condition: 'Poor',
          strategicSignificance: 'Low',
          advanceYears: '30+',
          delayYears: 0,
          ...overrides
        },
        documentKey: 'postIntervention'
      })

    test.each([
      [
        'in its parent’s condition',
        { condition: 'Moderate' },
        'degrade-worse-condition'
      ],
      [
        'in a better condition',
        { condition: 'Good' },
        'degrade-worse-condition'
      ],
      [
        'fewer than 30+ years in advance',
        { advanceYears: 5 },
        'degrade-advance-30-plus'
      ]
    ])(
      'refuses one %s, with no delay, and saves nothing',
      (_, overrides, rule) => {
        const project = templateProject()
        const before = structuredClone(project)

        const result = edit(project, overrides)

        expect(result).toEqual({
          status: APPLY_RESULT.INVALID_DEGRADE,
          type: 'habitat',
          rule
        })
        expect(project).toEqual(before)
      }
    )

    test.each([
      ['30 years in advance', { advanceYears: 30 }],
      [
        'its parent’s condition, put back after a delay',
        { condition: 'Moderate', advanceYears: 0, delayYears: 2 }
      ],
      [
        'another habitat type, in its parent’s condition',
        {
          habitatType: 'Other neutral grassland',
          condition: 'Moderate',
          advanceYears: 0
        }
      ]
    ])('saves %s', (_, overrides) => {
      const result = edit(templateProject(), overrides)

      expect(result.status).toBe(APPLY_RESULT.OK)
    })

    // A legacy file links no row to its parent; a legacy edit that finds one
    // by its ref is not a degrade the file recorded, so it is not held.
    test('holds a template upload’s area to the steps, but not a legacy upload’s', () => {
      const parentsCondition = { condition: 'Moderate' }

      expect(edit(templateProject(), parentsCondition).status).toBe(
        APPLY_RESULT.INVALID_DEGRADE
      )
      expect(
        edit(templateProject({ template: false }), parentsCondition).status
      ).toBe(APPLY_RESULT.OK)
    })

    test('saves a new name for one already in its parent’s condition, as a baseline edit can leave it', () => {
      const project = templateProject()
      Object.assign(project.postIntervention.habitats[0].proposed, {
        type: 'Modified grassland',
        condition: 'Moderate',
        advanceYears: 0
      })

      const result = edit(project, {
        ref: 'H1 renamed',
        condition: 'Moderate',
        advanceYears: 0
      })

      expect(result.status).toBe(APPLY_RESULT.OK)
      expect(result.feature.ref).toBe('H1 renamed')
    })
  })

  test('gives a legacy upload, which has none, none', () => {
    const result = retype(templateProject({ template: false }))

    expect(result.status).toBe(APPLY_RESULT.OK)
    expect(result.project.postIntervention).not.toHaveProperty('lostHabitats')
    expect(result.project.postIntervention).not.toHaveProperty(
      'baselineOutcomes'
    )
    expect(result.baselineOutcomes).toBeUndefined()
  })
})

describe('applyFeatureUpdate — a hedgerow or vertical area habitat Created in its parent’s own type', () => {
  const PARENT_ID = 'aa0e8400-e29b-41d4-a716-446655440010'
  const CHILD_ID = 'cc0e8400-e29b-41d4-a716-446655440011'
  const TEMPLATE = { template: { name: 'bng-service', version: '1.0' } }
  const EMPTY_LAYERS = {
    habitats: [],
    trees: [],
    hedgerows: [],
    watercourses: [],
    verticalHabitats: []
  }

  /** HG1, a Native hedgerow in Good condition, recorded as lost and Created again in Poor, 30+ years in advance. */
  function hedgerowProject() {
    const side = { type: 'Native hedgerow' }
    return {
      baseline: {
        ...EMPTY_LAYERS,
        hedgerows: [
          {
            featureId: PARENT_ID,
            ref: 'HG1',
            ...side,
            condition: 'Good',
            sizeMetres: 100
          }
        ]
      },
      postIntervention: {
        ...EMPTY_LAYERS,
        hedgerows: [
          {
            featureId: CHILD_ID,
            parentFeatureId: PARENT_ID,
            ref: 'HG1',
            retentionCategory: 'Created',
            sizeMetres: 100,
            baseline: { ...side, condition: 'Good' },
            proposed: {
              ...side,
              condition: 'Poor',
              advanceYears: 30,
              delayYears: 0
            }
          }
        ],
        ...TEMPLATE
      }
    }
  }

  const editHedgerow = (project, overrides) =>
    applyFeatureUpdate(project, {
      featureId: CHILD_ID,
      documentKey: 'postIntervention',
      expectedType: 'hedgerow',
      edits: {
        ref: 'HG1',
        habitatType: 'Native hedgerow',
        condition: 'Poor',
        strategicSignificance: 'Low',
        advanceYears: '30+',
        delayYears: 0,
        ...overrides
      }
    })

  test.each([
    [
      'in its parent’s condition',
      { condition: 'Good' },
      'degrade-worse-condition'
    ],
    [
      'fewer than 30+ years in advance',
      { advanceYears: 5 },
      'degrade-advance-30-plus'
    ]
  ])(
    'refuses a hedgerow edit leaving it %s, with no delay, and saves nothing',
    (_, overrides, rule) => {
      const project = hedgerowProject()
      const before = structuredClone(project)

      const result = editHedgerow(project, overrides)

      expect(result).toEqual({
        status: APPLY_RESULT.INVALID_DEGRADE,
        type: 'hedgerow',
        rule
      })
      expect(project).toEqual(before)
    }
  )

  test.each([
    ['in a lower condition, 30+ years in advance', {}],
    [
      'in its parent’s condition, put back after a delay',
      { condition: 'Good', advanceYears: 0, delayYears: 2 }
    ]
  ])('saves a hedgerow edit leaving it %s', (_, overrides) => {
    const result = editHedgerow(hedgerowProject(), overrides)

    expect(result.status).toBe(APPLY_RESULT.OK)
    expect(result.feature.proposed.type).toBe('Native hedgerow')
  })

  // A post-intervention vertical area habitat has no edit page or route: it
  // is refused before any rule, so the steps hold it on upload alone
  // (lineage-rules.js).
  test('does not edit a Created post-intervention vertical area habitat, so only its upload is held to the steps', () => {
    const wall = {
      broadType: 'Urban',
      type: 'Facade-bound green wall'
    }
    const project = {
      baseline: {
        ...EMPTY_LAYERS,
        verticalHabitats: [
          {
            featureId: PARENT_ID,
            ref: 'V1',
            ...wall,
            condition: 'Moderate',
            sizeSquareMetres: 400
          }
        ]
      },
      postIntervention: {
        ...EMPTY_LAYERS,
        verticalHabitats: [
          {
            featureId: CHILD_ID,
            parentFeatureId: PARENT_ID,
            ref: 'V1',
            retentionCategory: 'Created',
            sizeSquareMetres: 400,
            baseline: { ...wall, condition: 'Moderate' },
            proposed: {
              ...wall,
              condition: 'Poor',
              advanceYears: 30,
              delayYears: 0
            }
          }
        ],
        ...TEMPLATE
      }
    }

    const result = applyFeatureUpdate(project, {
      featureId: CHILD_ID,
      documentKey: 'postIntervention',
      edits: {
        ref: 'V1',
        broadType: 'Urban',
        habitatType: 'Facade-bound green wall',
        condition: 'Moderate',
        strategicSignificance: 'Low',
        advanceYears: 0,
        delayYears: 0
      }
    })

    expect(result).toEqual({
      status: APPLY_RESULT.UNSUPPORTED_TYPE,
      type: 'verticalHabitat'
    })
  })
})

describe('applyFeatureUpdate — individual trees (BMD-1112)', () => {
  const TREE_ID = 'ee0e8400-e29b-41d4-a716-446655440005'

  // A Small tree point standing for 3 trees: 41 m² each by the Metric's
  // per-size reference area, so 123 m², and 0.0492 units in Poor condition.
  function projectWithTree(overrides = {}) {
    const project = projectFixture()
    project.baseline.trees = [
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
    return project
  }

  // What the details page submits for a tree: its broad habitat, which is not
  // editable, its habitat type and its condition.
  function treeEdits(edits) {
    return {
      broadType: 'Individual trees',
      habitatType: 'Urban tree',
      condition: 'Poor',
      ...edits
    }
  }

  test('saves a trimmed comment, leaving the size class, count and area alone', () => {
    const result = applyFeatureUpdate(projectWithTree(), {
      featureId: TREE_ID,
      edits: treeEdits({ comment: '  A note  kept  ' })
    })

    expect(result.status).toBe(APPLY_RESULT.OK)
    expect(result.type).toBe('tree')
    expect(result.layer).toBe('trees')
    expect(result.feature).toMatchObject({
      comment: 'A note  kept',
      treeSize: 'Small',
      count: 3,
      sizeSquareMetres: 123,
      units: 0.0492,
      status: 'Complete'
    })
  })

  test('stores a blank comment as no comment, removing the imported one', () => {
    const result = applyFeatureUpdate(projectWithTree(), {
      featureId: TREE_ID,
      edits: treeEdits({ comment: ' \n\t ' })
    })

    expect(result.status).toBe(APPLY_RESULT.OK)
    expect(result.feature.comment).toBeNull()
  })

  test('leaves the stored comment alone when the edit does not send one', () => {
    const result = applyFeatureUpdate(projectWithTree(), {
      featureId: TREE_ID,
      edits: treeEdits({})
    })

    expect(result.status).toBe(APPLY_RESULT.OK)
    expect(result.feature.comment).toBe('Imported tree note')
  })

  test('recomputes the tree units and the urban total when the condition changes', () => {
    const result = applyFeatureUpdate(projectWithTree(), {
      featureId: TREE_ID,
      edits: treeEdits({ condition: 'Moderate' })
    })

    expect(result.feature).toMatchObject({
      condition: 'Moderate',
      distinctiveness: 'Medium',
      units: 0.0984,
      status: 'Complete'
    })
    expect(result.project.baseline.units).toMatchObject({
      treesTotal: 0.0984,
      treesUrbanTotal: 0.0984,
      treesRuralTotal: 0,
      // Trees carry their own total rather than joining habitatsTotal.
      habitatsTotal: 4
    })
    expect(result.project.baseline.units.totalUnits).toBeCloseTo(4.0984, 10)
  })

  // A tree imported without a readable "Rural or Urban" column has no habitat
  // type, so it is Incomplete. Its comment must still be editable: the page
  // submits the blank type back unchanged, which is not a type change.
  test('saves a comment on a tree with no urban/rural type, leaving it Incomplete', () => {
    const result = applyFeatureUpdate(
      projectWithTree({ type: null, units: null, status: 'Incomplete' }),
      {
        featureId: TREE_ID,
        edits: treeEdits({
          habitatType: '',
          condition: '',
          comment: 'Size class missing from the survey'
        })
      }
    )

    expect(result.status).toBe(APPLY_RESULT.OK)
    expect(result.feature).toMatchObject({
      type: null,
      comment: 'Size class missing from the survey',
      status: 'Incomplete'
    })
  })

  // The baseline's size summary, with the tree's 123 m² in the urban split,
  // beside 1000 m² of parcels and 10 m² of vertical area habitats.
  function withHabitatSizes(project) {
    project.baseline.habitatSizes = {
      areaHabitats: { totalSquareMetres: 1133 },
      hedgerows: { totalMetres: 0 },
      watercourses: { totalMetres: 0 },
      trees: {
        totalSquareMetres: 123,
        urbanSquareMetres: 123,
        ruralSquareMetres: 0
      },
      verticalHabitats: { totalSquareMetres: 10 },
      site: { totalSquareMetres: 1000 }
    }
    return project
  }

  test('moves a tree from urban to rural, re-pricing it and its urban and rural totals (BMD-1172)', () => {
    const result = applyFeatureUpdate(withHabitatSizes(projectWithTree()), {
      featureId: TREE_ID,
      edits: treeEdits({ habitatType: 'Rural tree' })
    })

    expect(result.status).toBe(APPLY_RESULT.OK)
    expect(result.feature).toMatchObject({
      type: 'Rural tree',
      broadType: 'Individual trees',
      sizeSquareMetres: 123,
      units: 0.0492,
      status: 'Complete'
    })
    expect(result.project.baseline.units).toMatchObject({
      treesTotal: 0.0492,
      treesUrbanTotal: 0,
      treesRuralTotal: 0.0492
    })
  })

  test('moves the tree between the urban and rural sizes, leaving the totals alone (BMD-1172)', () => {
    const project = withHabitatSizes(projectWithTree())
    const stored = structuredClone(project.baseline.habitatSizes)

    const result = applyFeatureUpdate(project, {
      featureId: TREE_ID,
      edits: treeEdits({ habitatType: 'Rural tree' })
    })

    const refreshed = {
      ...stored,
      trees: {
        totalSquareMetres: 123,
        urbanSquareMetres: 0,
        ruralSquareMetres: 123
      }
    }
    expect(result.habitatSizes).toEqual(refreshed)
    expect(result.project.baseline.habitatSizes).toEqual(refreshed)
    // The stored project is not mutated.
    expect(project.baseline.habitatSizes).toEqual(stored)
  })

  test('leaves the habitat sizes as stored on an edit that keeps the tree type', () => {
    const project = withHabitatSizes(projectWithTree())
    const stored = structuredClone(project.baseline.habitatSizes)

    const result = applyFeatureUpdate(project, {
      featureId: TREE_ID,
      edits: treeEdits({ condition: 'Moderate', comment: 'Pollarded' })
    })

    expect(result.status).toBe(APPLY_RESULT.OK)
    expect(result.habitatSizes).toBeUndefined()
    expect(result.project.baseline.habitatSizes).toEqual(stored)
  })

  // The schema allows a summary with no site. A tree edit cannot change a
  // tree's area, so only the urban and rural split is replaced: the area
  // habitats' total is never worked out again from parts that are missing.
  test('replaces only the urban and rural split, on a summary with no site', () => {
    const project = withHabitatSizes(projectWithTree())
    delete project.baseline.habitatSizes.site

    const result = applyFeatureUpdate(project, {
      featureId: TREE_ID,
      edits: treeEdits({ habitatType: 'Rural tree' })
    })

    expect(result.habitatSizes.areaHabitats).toEqual({
      totalSquareMetres: 1133
    })
    expect(result.habitatSizes.site).toBeUndefined()
    expect(result.habitatSizes.trees).toEqual({
      totalSquareMetres: 123,
      urbanSquareMetres: 0,
      ruralSquareMetres: 123
    })
  })

  test('gives a tree with no urban/rural type one (BMD-1172)', () => {
    const result = applyFeatureUpdate(
      withHabitatSizes(
        projectWithTree({ type: null, units: null, status: 'Incomplete' })
      ),
      {
        featureId: TREE_ID,
        edits: treeEdits({ habitatType: 'Rural tree' })
      }
    )

    expect(result.status).toBe(APPLY_RESULT.OK)
    expect(result.feature).toMatchObject({
      type: 'Rural tree',
      units: 0.0492,
      status: 'Complete'
    })
    expect(result.habitatSizes.trees).toEqual({
      totalSquareMetres: 123,
      urbanSquareMetres: 0,
      ruralSquareMetres: 123
    })
  })

  test('leaves the habitat sizes alone for a baseline saved without them', () => {
    const result = applyFeatureUpdate(projectWithTree(), {
      featureId: TREE_ID,
      edits: treeEdits({ habitatType: 'Rural tree' })
    })

    expect(result.status).toBe(APPLY_RESULT.OK)
    expect(result.habitatSizes).toBeUndefined()
    expect(result.project.baseline.habitatSizes).toBeUndefined()
  })

  test.each([
    ['a habitat type that is not a tree', 'Modified grassland'],
    ['no habitat type', '']
  ])('turns away a change of a tree to %s', (_label, habitatType) => {
    const result = applyFeatureUpdate(projectWithTree(), {
      featureId: TREE_ID,
      edits: treeEdits({ habitatType })
    })

    expect(result).toEqual({
      status: APPLY_RESULT.UNSUPPORTED_TYPE,
      type: 'tree'
    })
  })

  test('turns away an edit that would make a tree another broad habitat', () => {
    const result = applyFeatureUpdate(projectWithTree(), {
      featureId: TREE_ID,
      edits: treeEdits({
        broadType: 'Grassland',
        habitatType: 'Modified grassland'
      })
    })

    expect(result).toEqual({
      status: APPLY_RESULT.UNSUPPORTED_TYPE,
      type: 'tree'
    })
  })

  // After intervention a tree takes the Created edit's complete payload, not
  // the baseline page's dropdowns and comment.
  test('does not take the baseline tree edit on a post-intervention tree', () => {
    const project = projectWithTree()
    project.postIntervention = {
      habitats: [],
      trees: [{ ...project.baseline.trees[0], featureId: TREE_ID }],
      hedgerows: [],
      watercourses: [],
      units: { totalUnits: 0 }
    }

    const result = applyFeatureUpdate(project, {
      featureId: TREE_ID,
      documentKey: 'postIntervention',
      edits: treeEdits({ comment: 'nope' })
    })

    expect(result).toEqual({
      status: APPLY_RESULT.UNSUPPORTED_TYPE,
      type: 'tree'
    })
  })
})

describe('applyFeatureUpdate — Created post-intervention trees', () => {
  const TREE_ID = 'ee0e8400-e29b-41d4-a716-446655440005'

  // A Small rural tree newly planted, standing for 3 trees: 123 m².
  function projectWithCreatedTree(overrides = {}) {
    const project = projectFixture()
    project.postIntervention = {
      habitats: [],
      trees: [
        {
          featureId: TREE_ID,
          ref: 'T026',
          retentionCategory: 'Created',
          count: 3,
          sizeSquareMetres: 123,
          area: 123,
          units: 0.0345,
          status: 'Complete',
          baseline: {},
          proposed: {
            type: 'Rural tree',
            broadType: 'Individual trees',
            treeSize: 'Small',
            condition: 'Poor',
            strategicSignificance: 'Low',
            advanceYears: 0,
            delayYears: 0,
            sizeSquareMetres: 123,
            area: 123
          },
          ...overrides
        }
      ],
      hedgerows: [],
      watercourses: [],
      habitatSizes: {
        areaHabitats: { totalSquareMetres: 1123 },
        hedgerows: { totalMetres: 0 },
        watercourses: { totalMetres: 0 },
        trees: {
          totalSquareMetres: 123,
          urbanSquareMetres: 0,
          ruralSquareMetres: 123
        },
        site: { totalSquareMetres: 1000 }
      },
      units: { totalUnits: 0.0345 }
    }
    return project
  }

  // What the Created edit page submits for a tree.
  function createdTreeEdits(edits) {
    return {
      ref: 'T026',
      broadType: 'Individual trees',
      habitatType: 'Rural tree',
      condition: 'Poor',
      strategicSignificance: 'Low',
      advanceYears: 0,
      delayYears: 0,
      ...edits
    }
  }

  function editCreatedTree(edits, project = projectWithCreatedTree()) {
    return applyFeatureUpdate(project, {
      featureId: TREE_ID,
      documentKey: 'postIntervention',
      expectedType: 'tree',
      edits: createdTreeEdits(edits)
    })
  }

  test('prices a new target condition as a creation, at its planted size', () => {
    const result = editCreatedTree({ condition: 'Moderate' })

    expect(result.status).toBe(APPLY_RESULT.OK)
    expect(result.layer).toBe('trees')
    expect(result.feature).toMatchObject({
      featureId: TREE_ID,
      count: 3,
      sizeSquareMetres: 123,
      status: 'Complete',
      proposed: {
        broadType: 'Individual trees',
        type: 'Rural tree',
        treeSize: 'Small',
        condition: 'Moderate'
      }
    })
    // 0.0123 ha x 4 x 2 x the 27-year multiplier, as the Metric prices it.
    expect(result.feature.units).toBeCloseTo(0.0376, 4)
    expect(result.unitsTotals.treesTotal).toBeCloseTo(0.0376, 4)
  })

  test('prices the edited timing', () => {
    const result = editCreatedTree({ advanceYears: 2 })

    expect(result.feature.proposed.advanceYears).toBe(2)
    expect(result.feature.units).toBeCloseTo(0.037, 4)
  })

  test('moves a tree from rural to urban, and between the urban and rural sizes', () => {
    const result = editCreatedTree({ habitatType: 'Urban tree' })

    expect(result.status).toBe(APPLY_RESULT.OK)
    expect(result.feature.proposed.type).toBe('Urban tree')
    expect(result.habitatSizes.trees).toEqual({
      totalSquareMetres: 123,
      urbanSquareMetres: 123,
      ruralSquareMetres: 0
    })
    expect(result.habitatSizes.areaHabitats.totalSquareMetres).toBe(1123)
    expect(result.project.postIntervention.habitatSizes).toEqual(
      result.habitatSizes
    )
  })

  test('renames the tree, recording the rename so a baseline edit leaves it alone', () => {
    const result = editCreatedTree({ ref: '  T026-new  ' })

    expect(result.status).toBe(APPLY_RESULT.OK)
    expect(result.feature).toMatchObject({
      ref: 'T026-new',
      referenceEdited: true,
      parentFeatureId: null
    })
  })

  test('leaves the habitat sizes as stored on an edit that keeps the tree type', () => {
    const result = editCreatedTree({ condition: 'Moderate' })

    expect(result.habitatSizes).toBeUndefined()
  })

  test('saves zero units, Incomplete, when the target condition is left blank', () => {
    const result = editCreatedTree({ condition: null })

    expect(result.status).toBe(APPLY_RESULT.OK)
    expect(result.feature).toMatchObject({ units: 0, status: 'Incomplete' })
  })

  // As on the baseline: a tree is an Urban tree or a Rural tree.
  test('turns away an edit that leaves the habitat type blank', () => {
    const result = editCreatedTree({ habitatType: null })

    expect(result).toEqual({
      status: APPLY_RESULT.UNSUPPORTED_TYPE,
      type: 'tree'
    })
  })

  test('turns away an edit that would make a tree another broad habitat', () => {
    const project = projectWithCreatedTree()
    const result = editCreatedTree(
      { broadType: 'Grassland', habitatType: 'Modified grassland' },
      project
    )

    expect(result).toEqual({
      status: APPLY_RESULT.UNSUPPORTED_TYPE,
      type: 'tree'
    })
    expect(project.postIntervention.trees[0].proposed.type).toBe('Rural tree')
  })

  test('turns away an edit to a habitat type that is not a tree', () => {
    const result = editCreatedTree({ habitatType: 'Modified grassland' })

    expect(result).toEqual({
      status: APPLY_RESULT.UNSUPPORTED_TYPE,
      type: 'tree'
    })
  })

  test('turns away the edit for a Retained tree', () => {
    const result = editCreatedTree(
      {},
      projectWithCreatedTree({ retentionCategory: 'Retained' })
    )

    expect(result).toEqual({
      status: APPLY_RESULT.UNSUPPORTED_TYPE,
      type: 'tree'
    })
  })
})

describe('applyFeatureUpdate — an Existing tree Created over its baseline tree', () => {
  const TREE_ID = 'ee0e8400-e29b-41d4-a716-446655440008'
  const PARENT_ID = 'ee0e8400-e29b-41d4-a716-446655440009'

  // T001, a Medium rural tree in Moderate condition, recorded as lost and as
  // a tree Created in Poor condition, 30+ years in advance: Category
  // Existing, linked to its baseline tree. An edit must leave it in a lower
  // condition and 30+ years in advance, or put back after a delay, as the
  // guide's steps for a tree whose condition gets worse ask; while it keeps
  // its parent's setting, its parent is lost and re-created by it.
  function projectWithExistingCreatedTree() {
    const project = projectFixture()
    const side = {
      type: 'Rural tree',
      broadType: 'Individual trees',
      treeSize: 'Medium',
      sizeSquareMetres: 163,
      area: 163
    }
    project.baseline.trees = [
      {
        featureId: PARENT_ID,
        ref: 'T001',
        ...side,
        condition: 'Moderate',
        strategicSignificance: 'Low'
      }
    ]
    project.postIntervention = {
      habitats: [],
      trees: [
        {
          featureId: TREE_ID,
          ref: 'T001',
          retentionCategory: 'Created',
          parentFeatureId: PARENT_ID,
          properties: { Category: 'Existing' },
          sizeSquareMetres: 163,
          area: 163,
          units: 0.0652,
          status: 'Complete',
          baseline: { ...side, condition: 'Moderate' },
          proposed: {
            ...side,
            condition: 'Poor',
            strategicSignificance: 'Low',
            advanceYears: 30,
            delayYears: 0
          }
        }
      ],
      hedgerows: [],
      watercourses: [],
      habitatSizes: {
        areaHabitats: { totalSquareMetres: 1163 },
        hedgerows: { totalMetres: 0 },
        watercourses: { totalMetres: 0 },
        trees: {
          totalSquareMetres: 163,
          urbanSquareMetres: 0,
          ruralSquareMetres: 163
        },
        site: { totalSquareMetres: 1000 }
      },
      units: { totalUnits: 0.0652 },
      template: { name: 'bng-service', version: '1.0' },
      // None yet, so each edit's outcome is worked out afresh.
      lostHabitats: []
    }
    return project
  }

  /** The baseline tree, lost, and re-created by the tree in its setting. */
  const PARENT_RECREATED = {
    layer: 'trees',
    featureId: PARENT_ID,
    ref: 'T001',
    type: 'Rural tree',
    outcome: 'lostAndRecreated',
    lostSizeSquareMetres: 163,
    lostTreeCount: 1,
    recreatedAs: [TREE_ID]
  }
  /** The baseline tree once the Created tree moves to the other setting. */
  const PARENT_LOST = { ...PARENT_RECREATED, outcome: 'lost', recreatedAs: [] }

  const lostTrees = (result) =>
    result.lostHabitats.filter((lost) => lost.layer === 'trees')

  function editExistingCreatedTree(edits) {
    return applyFeatureUpdate(projectWithExistingCreatedTree(), {
      featureId: TREE_ID,
      documentKey: 'postIntervention',
      expectedType: 'tree',
      edits: {
        ref: 'T001',
        broadType: 'Individual trees',
        habitatType: 'Rural tree',
        condition: 'Poor',
        strategicSignificance: 'Low',
        advanceYears: '30+',
        delayYears: 0,
        ...edits
      }
    })
  }

  test.each([
    [
      'its baseline condition',
      { condition: 'Moderate' },
      'degrade-worse-condition'
    ],
    ['a better condition', { condition: 'Good' }, 'degrade-worse-condition'],
    [
      'fewer than 30+ years in advance',
      { advanceYears: 5 },
      'degrade-advance-30-plus'
    ]
  ])('refuses %s, with no delay, and saves nothing', (_, edits, rule) => {
    const project = projectWithExistingCreatedTree()
    const before = structuredClone(project)

    const result = applyFeatureUpdate(project, {
      featureId: TREE_ID,
      documentKey: 'postIntervention',
      expectedType: 'tree',
      edits: {
        ref: 'T001',
        broadType: 'Individual trees',
        habitatType: 'Rural tree',
        condition: 'Poor',
        strategicSignificance: 'Low',
        advanceYears: '30+',
        delayYears: 0,
        ...edits
      }
    })

    expect(result).toEqual({
      status: APPLY_RESULT.INVALID_DEGRADE,
      type: 'tree',
      rule
    })
    expect(project).toEqual(before)
  })

  // 0.0163 ha x Medium distinctiveness 4 x Moderate's 2; Moderate is 27 years
  // to target, which a 5-year delay makes 32, at 0.965 a year.
  test('saves its baseline condition when it is put back after a delay, priced for the delay', () => {
    const result = editExistingCreatedTree({
      condition: 'Moderate',
      advanceYears: 0,
      delayYears: 5
    })

    expect(result.status).toBe(APPLY_RESULT.OK)
    expect(lostTrees(result)).toEqual([PARENT_RECREATED])
    expect(result.feature.proposed).toMatchObject({
      condition: 'Moderate',
      delayYears: 5
    })
    expect(result.feature.units).toBeCloseTo(0.1304 * 0.965 ** 32, 4)
  })

  // "30+" is 30 years, as the import parses it, so 30 meets the step as the
  // upload reads it too (lineage-rules.test.js).
  test.each([
    ['30', 30],
    ['"30+"', '30+']
  ])('saves %s years in advance in a lower condition', (_, advanceYears) => {
    const result = editExistingCreatedTree({ advanceYears })

    expect(result.status).toBe(APPLY_RESULT.OK)
    expect(result.feature.proposed.advanceYears).toBe(30)
  })

  test('saves a move to the other setting', () => {
    const result = editExistingCreatedTree({ habitatType: 'Urban tree' })

    expect(result.status).toBe(APPLY_RESULT.OK)
    expect(lostTrees(result)).toEqual([PARENT_LOST])
    expect(result.feature.proposed.type).toBe('Urban tree')
    expect(result.habitatSizes.trees).toEqual({
      totalSquareMetres: 163,
      urbanSquareMetres: 163,
      ruralSquareMetres: 0
    })
  })

  test('refuses a move to the other setting in its baseline condition: it is still its baseline tree', () => {
    const result = editExistingCreatedTree({
      habitatType: 'Urban tree',
      condition: 'Moderate'
    })

    expect(result.status).toBe(APPLY_RESULT.INVALID_DEGRADE)
    expect(result.rule).toBe('degrade-worse-condition')
  })

  test('saves a new name for a tree its baseline tree’s edit has left in the same condition', () => {
    const project = projectWithExistingCreatedTree()
    project.postIntervention.trees[0].proposed.condition = 'Moderate'

    const result = applyFeatureUpdate(project, {
      featureId: TREE_ID,
      documentKey: 'postIntervention',
      expectedType: 'tree',
      edits: {
        ref: 'T001-renamed',
        broadType: 'Individual trees',
        habitatType: 'Rural tree',
        condition: 'Moderate',
        strategicSignificance: 'Low',
        advanceYears: '30+',
        delayYears: 0
      }
    })

    expect(result.status).toBe(APPLY_RESULT.OK)
    expect(result.feature.ref).toBe('T001-renamed')
  })

  test('does not hold a Newly Planted tree linked to its baseline tree to the steps: it is planting', () => {
    const project = projectWithExistingCreatedTree()
    project.postIntervention.trees[0].properties = { Category: 'Newly Planted' }

    const result = applyFeatureUpdate(project, {
      featureId: TREE_ID,
      documentKey: 'postIntervention',
      expectedType: 'tree',
      edits: {
        ref: 'T001',
        broadType: 'Individual trees',
        habitatType: 'Rural tree',
        condition: 'Good',
        strategicSignificance: 'Low',
        advanceYears: 5,
        delayYears: 0
      }
    })

    expect(result.status).toBe(APPLY_RESULT.OK)
    expect(result.feature.proposed.condition).toBe('Good')
  })

  test('saves a cleared condition, leaving the tree Incomplete with no units', () => {
    const result = editExistingCreatedTree({ condition: '' })

    expect(result.status).toBe(APPLY_RESULT.OK)
    expect(lostTrees(result)).toEqual([PARENT_RECREATED])
    expect(result.feature.proposed.condition).toBeNull()
    expect(result.feature.status).toBe('Incomplete')
    expect(result.feature.units ?? 0).toBe(0)
  })
})

describe('applyFeatureUpdate — Enhanced post-intervention trees', () => {
  const TREE_ID = 'ee0e8400-e29b-41d4-a716-446655440006'
  const PARENT_ID = 'ee0e8400-e29b-41d4-a716-446655440007'

  // A Small urban tree in Poor condition, kept and enhanced: 41 m², its size,
  // type and setting its baseline tree's.
  function projectWithEnhancedTree(overrides = {}) {
    const project = projectFixture()
    const side = {
      area: 41,
      type: 'Urban tree',
      treeSize: 'Small',
      broadType: 'Individual trees',
      sizeSquareMetres: 41
    }
    project.postIntervention = {
      habitats: [],
      trees: [
        {
          featureId: TREE_ID,
          ref: 'T001',
          retentionCategory: 'Enhanced',
          parentFeatureId: PARENT_ID,
          count: null,
          sizeSquareMetres: 41,
          area: 41,
          units: 0.0309,
          status: 'Complete',
          baseline: {
            ...side,
            condition: 'Poor',
            strategicSignificance: 'Low'
          },
          proposed: {
            ...side,
            condition: 'Good',
            strategicSignificance: 'High',
            advanceYears: 0,
            delayYears: 0
          },
          ...overrides
        }
      ],
      hedgerows: [],
      watercourses: [],
      habitatSizes: {
        areaHabitats: { totalSquareMetres: 1041 },
        hedgerows: { totalMetres: 0 },
        watercourses: { totalMetres: 0 },
        trees: {
          totalSquareMetres: 41,
          urbanSquareMetres: 41,
          ruralSquareMetres: 0
        },
        site: { totalSquareMetres: 1000 }
      },
      units: { totalUnits: 0.0309 }
    }
    return project
  }

  // What the edit page submits for an Enhanced tree.
  function enhancedTreeEdits(edits) {
    return {
      ref: 'T001',
      broadType: 'Individual trees',
      habitatType: 'Urban tree',
      condition: 'Good',
      strategicSignificance: 'High',
      advanceYears: 0,
      delayYears: 0,
      ...edits
    }
  }

  function editEnhancedTree(edits, project = projectWithEnhancedTree()) {
    return applyFeatureUpdate(project, {
      featureId: TREE_ID,
      documentKey: 'postIntervention',
      expectedType: 'tree',
      edits: enhancedTreeEdits(edits)
    })
  }

  test('prices the target condition as an enhancement of its baseline tree, as the Metric does', () => {
    const result = editEnhancedTree({})

    expect(result.status).toBe(APPLY_RESULT.OK)
    expect(result.feature).toMatchObject({
      featureId: TREE_ID,
      retentionCategory: 'Enhanced',
      sizeSquareMetres: 41,
      status: 'Complete',
      proposed: {
        type: 'Urban tree',
        treeSize: 'Small',
        condition: 'Good',
        strategicSignificance: 'High'
      }
    })
    // 0.0041 ha x [(4 x 3 - 4 x 1) x the 30+ year multiplier + 4 x 1] x 1.15
    expect(result.feature.units).toBeCloseTo(0.0309, 4)
  })

  test('re-prices a nearer target condition and the edited timing', () => {
    const atGood = editEnhancedTree({ strategicSignificance: 'Low' })
    const atModerate = editEnhancedTree({
      condition: 'Moderate',
      strategicSignificance: 'Low'
    })
    const inAdvance = editEnhancedTree({
      condition: 'Moderate',
      strategicSignificance: 'Low',
      advanceYears: 5
    })

    expect(atModerate.status).toBe(APPLY_RESULT.OK)
    expect(atModerate.feature.proposed.condition).toBe('Moderate')
    expect(atModerate.feature.units).toBeLessThan(atGood.feature.units)
    expect(inAdvance.feature.proposed.advanceYears).toBe(5)
    expect(inAdvance.feature.units).toBeGreaterThan(atModerate.feature.units)
  })

  test('turns away a target condition no better than the baseline one, leaving the tree as stored', () => {
    const project = projectWithEnhancedTree()
    const result = editEnhancedTree({ condition: 'Poor' }, project)

    expect(result).toEqual({
      status: APPLY_RESULT.INVALID_ENHANCEMENT,
      type: 'tree',
      rule: 'tree-better-condition'
    })
    expect(project.postIntervention.trees[0].proposed.condition).toBe('Good')
  })

  test('saves a blank target condition Incomplete with zero units', () => {
    const result = editEnhancedTree({ condition: null })

    expect(result.status).toBe(APPLY_RESULT.OK)
    expect(result.feature.status).toBe('Incomplete')
    expect(result.feature.units).toBe(0)
  })

  test('drops the rule its import broke once the edit gives it a valid condition', () => {
    const result = editEnhancedTree(
      {},
      projectWithEnhancedTree({ invalidEnhancement: 'tree-better-condition' })
    )

    expect(result.status).toBe(APPLY_RESULT.OK)
    expect(result.feature).not.toHaveProperty('invalidEnhancement')
  })

  test('renames the tree, keeping its parent', () => {
    const result = editEnhancedTree({ ref: 'T001-enhanced' })

    expect(result.status).toBe(APPLY_RESULT.OK)
    expect(result.feature).toMatchObject({
      ref: 'T001-enhanced',
      referenceEdited: true,
      parentFeatureId: PARENT_ID
    })
  })

  test('leaves the habitat sizes as stored', () => {
    const result = editEnhancedTree({ condition: 'Moderate' })

    expect(result.habitatSizes).toBeUndefined()
  })

  // Its baseline tree's size class cleared (BMD-1117): a re-derive gives the
  // Enhanced tree no size class, on either side, and leaves it its area.
  function projectWithUnsizedEnhancedTree() {
    const project = projectWithEnhancedTree()
    const [tree] = project.postIntervention.trees
    tree.baseline.treeSize = null
    tree.proposed.treeSize = null
    return project
  }

  const derivedValues = ({ proposed }) => ({
    distinctiveness: proposed.distinctiveness,
    distinctivenessScore: proposed.distinctivenessScore,
    difficulty: proposed.difficulty,
    finalTimeToTargetCondition: proposed.finalTimeToTargetCondition,
    strategicSignificanceCategory: proposed.strategicSignificanceCategory,
    strategicSignificanceScore: proposed.strategicSignificanceScore
  })

  test('saves an Enhanced tree whose baseline tree has no size class Incomplete with zero units, keeping its area and derived values', () => {
    const sized = editEnhancedTree({ condition: 'Moderate' })
    const result = editEnhancedTree(
      { condition: 'Moderate' },
      projectWithUnsizedEnhancedTree()
    )

    expect(result.status).toBe(APPLY_RESULT.OK)
    expect(result.feature).toMatchObject({
      sizeSquareMetres: 41,
      area: 41,
      units: 0,
      status: 'Incomplete',
      proposed: { treeSize: null, condition: 'Moderate', area: 41 }
    })
    expect(derivedValues(result.feature)).toEqual(derivedValues(sized.feature))
    expect(result.feature.proposed.distinctiveness).toBe('Medium')
  })

  test('still turns away a target condition no better than the baseline one when the tree has no size class', () => {
    const project = projectWithUnsizedEnhancedTree()
    const result = editEnhancedTree({ condition: 'Poor' }, project)

    expect(result).toEqual({
      status: APPLY_RESULT.INVALID_ENHANCEMENT,
      type: 'tree',
      rule: 'tree-better-condition'
    })
    expect(project.postIntervention.trees[0].proposed.condition).toBe('Good')
  })
})

describe('applyFeatureUpdate — vertical area habitats', () => {
  const WALL_ID = 'dd0e8400-e29b-41d4-a716-446655440004'

  function projectWithWall() {
    const project = projectFixture()
    project.baseline.verticalHabitats = [
      {
        featureId: WALL_ID,
        ref: 'V001',
        type: 'Facade-bound green wall',
        broadType: 'Urban',
        condition: 'Poor',
        sizeSquareMetres: 400,
        units: 0.08
      }
    ]
    return project
  }

  test('edits one as an area habitat, priced on its typed area', () => {
    const result = applyFeatureUpdate(projectWithWall(), {
      featureId: WALL_ID,
      edits: {
        broadType: 'Urban',
        habitatType: 'Ground based green wall',
        condition: 'Moderate'
      }
    })

    expect(result.status).toBe(APPLY_RESULT.OK)
    expect(result.type).toBe('verticalHabitat')
    expect(result.layer).toBe('verticalHabitats')
    expect(result.feature).toMatchObject({
      featureId: WALL_ID,
      broadType: 'Urban',
      type: 'Ground based green wall',
      condition: 'Moderate',
      sizeSquareMetres: 400,
      // 0.04 ha × Low (2) × Moderate (2) × strategic significance (1)
      units: 0.16,
      status: 'Complete'
    })
    expect(result.project.baseline.units).toMatchObject({
      habitatsTotal: 4.16,
      verticalHabitatsTotal: 0.16
    })
  })

  test('turns away another broad habitat with the habitat type left blank', () => {
    const result = applyFeatureUpdate(projectWithWall(), {
      featureId: WALL_ID,
      edits: { broadType: 'Grassland', habitatType: '', condition: '' }
    })

    expect(result).toEqual({
      status: APPLY_RESULT.UNSUPPORTED_TYPE,
      type: 'verticalHabitat'
    })
  })

  test('keeps a vertical broad habitat with the habitat type left blank, as Incomplete', () => {
    const result = applyFeatureUpdate(projectWithWall(), {
      featureId: WALL_ID,
      edits: {
        broadType: 'Intertidal hard structures',
        habitatType: '',
        condition: ''
      }
    })

    expect(result.status).toBe(APPLY_RESULT.OK)
    expect(result.feature).toMatchObject({
      broadType: 'Intertidal hard structures',
      type: null,
      status: 'Incomplete'
    })
  })

  test('turns away an edit to a habitat the Metric does not count by vertical area', () => {
    const result = applyFeatureUpdate(projectWithWall(), {
      featureId: WALL_ID,
      edits: {
        broadType: 'Grassland',
        habitatType: 'Modified grassland',
        condition: 'Poor'
      }
    })

    expect(result).toEqual({
      status: APPLY_RESULT.UNSUPPORTED_TYPE,
      type: 'verticalHabitat'
    })
  })
})

describe('applyFeatureUpdate — a BNG Service template upload’s file ids', () => {
  const PARENT_ID = 'dd0e8400-e29b-41d4-a716-446655440014'
  const CHILD_ID = 'ee0e8400-e29b-41d4-a716-446655440015'
  const FILE_PARENT_UUID = '5fdcf691-8d65-50aa-aa03-aac3f95a38a9'

  /** A parcel and the creation that names it, each carrying the file's id. */
  function templateProject() {
    return {
      name: 'Template ids fixture',
      baseline: {
        habitats: [
          {
            featureId: PARENT_ID,
            featureUuid: FILE_PARENT_UUID,
            ref: 'H1',
            type: 'Modified grassland',
            broadType: 'Grassland',
            condition: 'Moderate',
            sizeSquareMetres: 10_000,
            units: 4,
            properties: { feature_uuid: FILE_PARENT_UUID }
          }
        ],
        units: {}
      },
      postIntervention: {
        habitats: [
          {
            featureId: CHILD_ID,
            parentFeatureId: PARENT_ID,
            parentUuid: FILE_PARENT_UUID,
            ref: 'H1',
            retentionCategory: 'Created',
            area: 10_000,
            sizeSquareMetres: 10_000,
            units: null,
            status: 'Incomplete',
            baseline: {
              type: 'Modified grassland',
              broadType: 'Grassland',
              condition: 'Moderate'
            },
            proposed: {
              type: 'Other neutral grassland',
              broadType: 'Grassland',
              condition: 'Moderate',
              strategicSignificance: 'Low',
              advanceYears: 0,
              delayYears: 0
            },
            properties: { parent_uuid: FILE_PARENT_UUID }
          }
        ],
        trees: [],
        hedgerows: [],
        watercourses: [],
        units: {},
        template: { name: 'bng-service', version: '1.0' }
      }
    }
  }

  test('keeps a post-intervention feature’s parentUuid through an edit', () => {
    const result = applyFeatureUpdate(templateProject(), {
      featureId: CHILD_ID,
      edits: {
        broadType: 'Grassland',
        habitatType: 'Other neutral grassland',
        condition: 'Poor'
      },
      documentKey: 'postIntervention'
    })

    expect(result.status).toBe(APPLY_RESULT.OK)
    expect(result.feature).toMatchObject({
      parentFeatureId: PARENT_ID,
      parentUuid: FILE_PARENT_UUID
    })
  })

  test('keeps a baseline feature’s featureUuid, and its children’s parentUuid, through a baseline edit', () => {
    const result = applyFeatureUpdate(templateProject(), {
      featureId: PARENT_ID,
      edits: {
        broadType: 'Grassland',
        habitatType: 'Modified grassland',
        condition: 'Good'
      },
      documentKey: 'baseline'
    })

    expect(result.status).toBe(APPLY_RESULT.OK)
    expect(result.feature.featureUuid).toBe(FILE_PARENT_UUID)
    expect(result.project.postIntervention.habitats[0]).toMatchObject({
      parentFeatureId: PARENT_ID,
      parentUuid: FILE_PARENT_UUID
    })
  })
})

describe('applyFeatureUpdate — orange flags (BMD-822)', () => {
  test('derives a baseline habitat flag from the edited condition', () => {
    const result = applyFeatureUpdate(projectFixture(), {
      featureId: HABITAT_ID,
      edits: {
        broadType: 'Grassland',
        habitatType: 'Other neutral grassland',
        condition: 'Fairly Good'
      }
    })

    expect(result.status).toBe(APPLY_RESULT.OK)
    expect(result.feature.orangeFlags).toEqual(['FLAG7'])
  })

  test('drops a flag the edited values no longer raise', () => {
    const project = projectFixture()
    project.baseline.habitats[0].orangeFlags = ['FLAG7']

    const result = applyFeatureUpdate(project, {
      featureId: HABITAT_ID,
      edits: {
        broadType: 'Grassland',
        habitatType: 'Other neutral grassland',
        condition: 'Good'
      }
    })

    expect(result.feature.orangeFlags).toEqual([])
  })

  test('derives a post-intervention flag from the edited proposed side', () => {
    const result = applyFeatureUpdate(enhancedProjectFixture(), {
      featureId: HABITAT_ID,
      edits: {
        broadType: 'Grassland',
        habitatType: 'Other neutral grassland',
        condition: 'Fairly Good'
      },
      documentKey: 'postIntervention'
    })

    expect(result.status).toBe(APPLY_RESULT.OK)
    expect(result.feature.orangeFlags).toEqual(['FLAG7'])
  })

  test('raises no timing flag from a standard time an unpriced edit replaced', () => {
    // Priced before the edit with a ">30" standard time and a delay, so a
    // standard time left over from that pricing would raise FLAG9.
    const project = enhancedProjectFixture()
    const habitat = project.postIntervention.habitats[0]
    habitat.units = 5
    habitat.status = 'Complete'
    Object.assign(habitat.proposed, {
      delayYears: 5,
      standardTimeToTargetCondition: '>30'
    })

    // The engine cannot price this enhancement, so the edit saves it
    // Incomplete.
    const result = applyFeatureUpdate(project, {
      featureId: HABITAT_ID,
      edits: {
        broadType: 'Urban',
        habitatType: 'Vegetated garden',
        condition: 'Moderate'
      },
      documentKey: 'postIntervention'
    })

    expect(result.status).toBe(APPLY_RESULT.OK)
    expect(result.feature.status).toBe('Incomplete')
    expect(result.feature.proposed.standardTimeToTargetCondition).toBeNull()
    expect(result.feature.orangeFlags).toEqual(['FLAG8'])
  })
})

describe('applyFeatureUpdate — a baseline save re-evaluates its habitat’s orange flags (BMD-1209)', () => {
  const NEIGHBOUR_ID = 'aa0e8400-e29b-41d4-a716-446655440011'
  const GRASSLAND_EDIT = {
    broadType: 'Grassland',
    habitatType: 'Modified grassland'
  }
  const FOOTPRINT_EDIT = {
    broadType: 'Watercourse footprint',
    habitatType: 'Watercourse footprint'
  }

  /**
   * A baseline-only project: the parcel under edit, a neighbour already
   * flagged for its "Fairly Good" condition, a hedgerow and a ditch.
   */
  function baselineOnlyProject() {
    const project = projectFixture()
    project.baseline.habitats.push({
      featureId: NEIGHBOUR_ID,
      ref: 'A2',
      type: 'Other neutral grassland',
      broadType: 'Grassland',
      condition: 'Fairly Good',
      sizeSquareMetres: 10_000,
      units: 8,
      orangeFlags: ['FLAG7']
    })
    project.baseline.watercourses.push({
      featureId: WATERCOURSE_ID,
      ref: 'W1',
      type: 'Ditches',
      condition: 'Poor',
      sizeMetres: 500,
      orangeFlags: []
    })
    return project
  }

  function save(project, featureId, edits) {
    const result = applyFeatureUpdate(project, { featureId, edits })
    expect(result.status).toBe(APPLY_RESULT.OK)
    return result
  }

  test.each(['Fairly Good', 'Fairly Poor'])(
    'saves FLAG7 on an area habitat saved in %s condition (AC2)',
    (condition) => {
      const result = save(baselineOnlyProject(), HABITAT_ID, {
        ...GRASSLAND_EDIT,
        condition
      })

      expect(result.feature.orangeFlags).toEqual(['FLAG7'])
    }
  )

  test.each(['Fairly Good', 'Fairly Poor'])(
    'saves FLAG7 on a ditch saved in %s condition (AC2)',
    (condition) => {
      const result = save(baselineOnlyProject(), WATERCOURSE_ID, {
        habitatType: 'Ditches',
        condition
      })

      expect(result.layer).toBe('watercourses')
      expect(result.feature.orangeFlags).toEqual(['FLAG7'])
    }
  )

  test('saves FLAG10 on an area habitat saved as a watercourse footprint (AC3)', () => {
    const result = save(baselineOnlyProject(), HABITAT_ID, {
      ...FOOTPRINT_EDIT,
      condition: 'N/A - Other'
    })

    expect(result.feature).toMatchObject({
      type: 'Watercourse footprint',
      status: 'Complete',
      orangeFlags: ['FLAG10']
    })
  })

  test('saves every flag that applies, in code order (AC1)', () => {
    const result = save(baselineOnlyProject(), HABITAT_ID, {
      ...FOOTPRINT_EDIT,
      condition: 'Fairly Good'
    })

    expect(result.feature.orangeFlags).toEqual(['FLAG7', 'FLAG10'])
  })

  test('removes the flags held before the save when none applies (AC4)', () => {
    const project = baselineOnlyProject()
    project.baseline.habitats[0].orangeFlags = ['FLAG7', 'FLAG10']

    const result = save(project, HABITAT_ID, {
      ...GRASSLAND_EDIT,
      condition: 'Good'
    })

    expect(result.feature.orangeFlags).toEqual([])
  })

  test('re-evaluates on a save that changes no value', () => {
    // Stored flags that the stored values do not raise, as on a habitat whose
    // flags were never worked out: the save puts them right.
    const project = baselineOnlyProject()
    project.baseline.habitats[1].orangeFlags = []

    const result = save(project, NEIGHBOUR_ID, {
      broadType: 'Grassland',
      habitatType: 'Other neutral grassland',
      condition: 'Fairly Good'
    })

    expect(result.feature.orangeFlags).toEqual(['FLAG7'])
  })

  test('re-evaluates on a save that changes the reference only', () => {
    const project = baselineOnlyProject()
    delete project.baseline.habitats[1].orangeFlags

    const result = save(project, NEIGHBOUR_ID, {
      ref: 'A2 renamed',
      broadType: 'Grassland',
      habitatType: 'Other neutral grassland',
      condition: 'Fairly Good'
    })

    expect(result.feature).toMatchObject({
      ref: 'A2 renamed',
      orangeFlags: ['FLAG7']
    })
  })

  test('never flags a baseline hedgerow', () => {
    const result = save(baselineOnlyProject(), HEDGEROW_ID, {
      habitatType: 'Native hedgerow',
      condition: 'Good'
    })

    expect(result.layer).toBe('hedgerows')
    expect(result.feature.orangeFlags).toEqual([])
  })

  test('leaves every other habitat’s flags as they were (AC1)', () => {
    const project = baselineOnlyProject()
    const neighbour = structuredClone(project.baseline.habitats[1])
    const ditch = structuredClone(project.baseline.watercourses[0])
    const hedgerow = structuredClone(project.baseline.hedgerows[0])

    const result = save(project, HABITAT_ID, {
      ...GRASSLAND_EDIT,
      condition: 'Fairly Poor'
    })

    expect(result.project.baseline.habitats[1]).toEqual(neighbour)
    expect(result.project.baseline.watercourses[0]).toEqual(ditch)
    // A hedgerow stored without the field is not given it by another
    // habitat's save.
    expect(result.project.baseline.hedgerows[0]).toEqual(hedgerow)
    expect(result.project.baseline.hedgerows[0]).not.toHaveProperty(
      'orangeFlags'
    )
  })

  test('does not let a flag change the units the save calculates (AC1)', () => {
    const flagged = save(baselineOnlyProject(), HABITAT_ID, {
      ...GRASSLAND_EDIT,
      condition: 'Fairly Good'
    })

    // 1 ha x Low distinctiveness (2) x Fairly Good (2.5) x 1 = 5, whatever
    // the flags say.
    expect(flagged.feature).toMatchObject({
      units: 5,
      status: 'Complete',
      orangeFlags: ['FLAG7']
    })
  })
})

describe('applyFeatureUpdate — a tree’s size class (BMD-1172)', () => {
  const PARENT_ID = 'ee0e8400-e29b-41d4-a716-446655440010'
  const KEPT_ID = 'ee0e8400-e29b-41d4-a716-446655440011'
  const PLANTED_ID = 'ee0e8400-e29b-41d4-a716-446655440012'
  const FELLED_ID = 'ee0e8400-e29b-41d4-a716-446655440013'
  const TEMPLATE = { name: 'bng-service', version: '1.0' }

  // T001, a Medium urban tree in Moderate condition (163 m²), Retained, and
  // T026, a Small urban tree newly planted (41 m²), in a BNG Service template
  // upload, beside 1000 m² of parcels.
  function templateProject({ template = TEMPLATE } = {}) {
    const project = projectFixture()
    const side = {
      type: 'Urban tree',
      broadType: 'Individual trees',
      treeSize: 'Medium',
      sizeSquareMetres: 163,
      area: 163
    }
    project.baseline.trees = [
      {
        featureId: PARENT_ID,
        ref: 'T001',
        ...side,
        condition: 'Moderate',
        strategicSignificance: 'Low',
        units: 0.1304,
        status: 'Complete'
      }
    ]
    project.baseline.habitatSizes = {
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
    project.postIntervention = {
      habitats: [],
      trees: [
        {
          featureId: KEPT_ID,
          ref: 'T001',
          retentionCategory: 'Retained',
          parentFeatureId: PARENT_ID,
          sizeSquareMetres: 163,
          area: 163,
          status: 'Complete',
          baseline: { ...side, condition: 'Moderate' },
          proposed: {
            ...side,
            condition: 'Moderate',
            strategicSignificance: 'Low'
          }
        },
        {
          featureId: PLANTED_ID,
          ref: 'T026',
          retentionCategory: 'Created',
          sizeSquareMetres: 41,
          area: 41,
          status: 'Complete',
          baseline: {},
          proposed: {
            type: 'Urban tree',
            broadType: 'Individual trees',
            treeSize: 'Small',
            condition: 'Poor',
            strategicSignificance: 'Low',
            advanceYears: 0,
            delayYears: 0,
            sizeSquareMetres: 41,
            area: 41
          }
        }
      ],
      hedgerows: [],
      watercourses: [],
      habitatSizes: {
        areaHabitats: { totalSquareMetres: 1204 },
        hedgerows: { totalMetres: 0 },
        watercourses: { totalMetres: 0 },
        trees: {
          totalSquareMetres: 204,
          urbanSquareMetres: 204,
          ruralSquareMetres: 0
        },
        site: { totalSquareMetres: 1000 }
      },
      units: { totalUnits: 0 },
      lostHabitats: []
    }
    if (template) {
      project.baseline.template = template
      project.postIntervention.template = template
    }
    return project
  }

  function editBaselineTree(edits, project = templateProject()) {
    return applyFeatureUpdate(project, {
      featureId: PARENT_ID,
      edits: {
        broadType: 'Individual trees',
        habitatType: 'Urban tree',
        condition: 'Moderate',
        ...edits
      }
    })
  }

  function editPostInterventionTree(featureId, edits, project) {
    return applyFeatureUpdate(project ?? templateProject(), {
      featureId,
      documentKey: 'postIntervention',
      expectedType: 'tree',
      edits: {
        ref: 'T026',
        broadType: 'Individual trees',
        habitatType: 'Urban tree',
        condition: 'Poor',
        strategicSignificance: 'Low',
        advanceYears: 0,
        delayYears: 0,
        ...edits
      }
    })
  }

  // BMD-1206: a baseline edit re-derives the post-intervention document, and
  // with it what each baseline habitat retains, enhances and loses, replacing
  // the figures saved before.
  describe('the baseline outcomes it replaces', () => {
    const STALE = {
      layer: 'trees',
      featureId: PARENT_ID,
      retained: { sizeSquareMetres: 1, units: 1 },
      enhanced: { sizeSquareMetres: 1, units: 1 },
      lost: { sizeSquareMetres: 1, units: 1 }
    }
    const withStaleOutcomes = () => {
      const project = templateProject()
      project.postIntervention.baselineOutcomes = [STALE]
      return project
    }
    const outcomeOf = (result) =>
      result.postIntervention.baselineOutcomes.find(
        (outcome) => outcome.featureId === PARENT_ID
      )

    test('gives a baseline tree resized to Large its new area and units, all retained', () => {
      const result = editBaselineTree(
        { treeSize: 'Large' },
        withStaleOutcomes()
      )

      const outcome = outcomeOf(result)
      expect(outcome.retained.sizeSquareMetres).toBe(366)
      // 0.0366 ha x Medium distinctiveness 4 x Moderate condition 2.
      expect(outcome.retained.units).toBeCloseTo(0.2928, 10)
      expect(outcome.enhanced).toEqual({ sizeSquareMetres: 0, units: 0 })
      expect(outcome.lost).toEqual({ sizeSquareMetres: 0, units: 0 })
      expect(result.project.postIntervention.baselineOutcomes).toEqual(
        result.postIntervention.baselineOutcomes
      )
    })

    test('gives a baseline tree whose condition changes its new units, all retained', () => {
      const result = editBaselineTree(
        { condition: 'Good' },
        withStaleOutcomes()
      )

      const outcome = outcomeOf(result)
      expect(outcome.retained.sizeSquareMetres).toBe(163)
      expect(outcome.retained.units).toBeCloseTo(result.feature.units, 10)
      // 0.0163 ha x Medium distinctiveness 4 x Good condition 3.
      expect(outcome.retained.units).toBeCloseTo(0.1956, 10)
    })

    test('refreshes them on a post-intervention tree edit, for the surgical write', () => {
      const result = editPostInterventionTree(
        PLANTED_ID,
        { treeSize: 'Medium' },
        withStaleOutcomes()
      )

      expect(result.status).toBe(APPLY_RESULT.OK)
      // The stale tree's figures are replaced.
      expect(
        result.baselineOutcomes.find(
          (outcome) => outcome.featureId === PARENT_ID
        )
      ).toEqual({
        layer: 'trees',
        featureId: PARENT_ID,
        retained: { sizeSquareMetres: 163, units: 0.1304 },
        enhanced: { sizeSquareMetres: 0, units: 0 },
        lost: { sizeSquareMetres: 0, units: 0 }
      })
    })
  })

  test('prices a baseline tree at its new size class’s area', () => {
    const result = editBaselineTree({ treeSize: 'Large' })

    expect(result.status).toBe(APPLY_RESULT.OK)
    expect(result.feature).toMatchObject({
      treeSize: 'Large',
      sizeSquareMetres: 366,
      area: 366,
      status: 'Complete'
    })
    // 0.0366 ha x Medium distinctiveness 4 x Moderate condition 2.
    expect(result.feature.units).toBeCloseTo(0.2928, 10)
    expect(result.unitsTotals.treesTotal).toBeCloseTo(0.2928, 10)
  })

  test('moves the baseline tree sizes and the area habitats total by the tree’s new area', () => {
    const project = templateProject()
    const stored = structuredClone(project.baseline.habitatSizes)

    const result = editBaselineTree({ treeSize: 'Large' }, project)

    const refreshed = {
      ...stored,
      areaHabitats: { totalSquareMetres: 1366 },
      trees: {
        totalSquareMetres: 366,
        urbanSquareMetres: 366,
        ruralSquareMetres: 0
      }
    }
    expect(result.habitatSizes).toEqual(refreshed)
    expect(result.project.baseline.habitatSizes).toEqual(refreshed)
    expect(project.baseline.habitatSizes).toEqual(stored)
  })

  test('gives the baseline tree’s Retained tree its new size class, and re-prices it', () => {
    const result = editBaselineTree({ treeSize: 'Large' })

    const kept = result.postIntervention.trees.find(
      (tree) => tree.featureId === KEPT_ID
    )
    expect(kept).toMatchObject({
      sizeSquareMetres: 366,
      baseline: { treeSize: 'Large', sizeSquareMetres: 366 },
      proposed: { treeSize: 'Large', sizeSquareMetres: 366 }
    })
    expect(kept.units).toBeCloseTo(0.2928, 10)
    expect(result.postIntervention.habitatSizes.trees).toEqual({
      totalSquareMetres: 407,
      urbanSquareMetres: 407,
      ruralSquareMetres: 0
    })
    expect(
      result.postIntervention.habitatSizes.areaHabitats.totalSquareMetres
    ).toBe(1407)
  })

  test('gives the baseline tree’s Enhanced tree its new size class, priced as the same enhancement at that area', () => {
    const project = templateProject()
    const kept = project.postIntervention.trees[0]
    kept.retentionCategory = 'Enhanced'
    Object.assign(kept.proposed, {
      condition: 'Good',
      advanceYears: 0,
      delayYears: 0
    })
    // Re-derived from its baseline tree before the edit, so its units are the
    // enhancement's at 163 m².
    const before = applyFeatureUpdate(project, {
      featureId: PARENT_ID,
      edits: {
        broadType: 'Individual trees',
        habitatType: 'Urban tree',
        condition: 'Moderate'
      }
    }).postIntervention.trees.find((tree) => tree.featureId === KEPT_ID)

    const result = editBaselineTree({ treeSize: 'Large' }, project)

    const enhanced = result.postIntervention.trees.find(
      (tree) => tree.featureId === KEPT_ID
    )
    expect(enhanced).toMatchObject({
      retentionCategory: 'Enhanced',
      sizeSquareMetres: 366,
      status: 'Complete',
      baseline: {
        treeSize: 'Large',
        sizeSquareMetres: 366,
        condition: 'Moderate'
      },
      proposed: {
        treeSize: 'Large',
        sizeSquareMetres: 366,
        condition: 'Good'
      }
    })
    expect(before.units).toBeGreaterThan(0)
    expect(enhanced.units).toBeCloseTo((before.units * 366) / 163, 10)
    expect(result.postIntervention.habitatSizes.trees).toEqual({
      totalSquareMetres: 407,
      urbanSquareMetres: 407,
      ruralSquareMetres: 0
    })
    expect(
      result.postIntervention.habitatSizes.areaHabitats.totalSquareMetres
    ).toBe(1407)
  })

  // A size decrease and a change of setting in one save: the area, the units,
  // the area habitats total and both the urban and rural sizes move at once.
  test.each(['Retained', 'Enhanced'])(
    'moves a baseline tree from Medium Urban to Small Rural, and its %s tree with it',
    (retentionCategory) => {
      const project = templateProject()
      const kept = project.postIntervention.trees[0]
      kept.retentionCategory = retentionCategory
      if (retentionCategory === 'Enhanced') {
        Object.assign(kept.proposed, {
          condition: 'Good',
          advanceYears: 0,
          delayYears: 0
        })
      }

      const result = editBaselineTree(
        { habitatType: 'Rural tree', treeSize: 'Small' },
        project
      )

      expect(result.status).toBe(APPLY_RESULT.OK)
      expect(result.feature).toMatchObject({
        type: 'Rural tree',
        treeSize: 'Small',
        sizeSquareMetres: 41,
        status: 'Complete'
      })
      // 0.0041 ha x Medium distinctiveness 4 x Moderate condition 2.
      expect(result.feature.units).toBeCloseTo(0.0328, 10)
      expect(result.habitatSizes).toMatchObject({
        areaHabitats: { totalSquareMetres: 1041 },
        trees: {
          totalSquareMetres: 41,
          urbanSquareMetres: 0,
          ruralSquareMetres: 41
        }
      })
      const child = result.postIntervention.trees.find(
        (tree) => tree.featureId === KEPT_ID
      )
      expect(child).toMatchObject({
        retentionCategory,
        sizeSquareMetres: 41,
        status: 'Complete',
        baseline: {
          type: 'Rural tree',
          treeSize: 'Small',
          sizeSquareMetres: 41
        },
        proposed: {
          type: 'Rural tree',
          treeSize: 'Small',
          sizeSquareMetres: 41
        }
      })
      expect(child.units).toBeGreaterThan(0)
      // The kept tree (41 m², now rural) beside T026 (41 m², urban).
      expect(result.postIntervention.habitatSizes).toMatchObject({
        areaHabitats: { totalSquareMetres: 1082 },
        trees: {
          totalSquareMetres: 82,
          urbanSquareMetres: 41,
          ruralSquareMetres: 41
        }
      })
    }
  )

  test('moves a Created tree from Medium Urban to Small Rural', () => {
    const project = templateProject()
    const planted = project.postIntervention.trees[1]
    Object.assign(planted, { sizeSquareMetres: 163, area: 163 })
    Object.assign(planted.proposed, {
      treeSize: 'Medium',
      sizeSquareMetres: 163,
      area: 163
    })
    project.postIntervention.habitatSizes.areaHabitats.totalSquareMetres = 1326
    project.postIntervention.habitatSizes.trees = {
      totalSquareMetres: 326,
      urbanSquareMetres: 326,
      ruralSquareMetres: 0
    }
    const mediumRural = editPostInterventionTree(
      PLANTED_ID,
      { habitatType: 'Rural tree' },
      structuredClone(project)
    )

    const result = editPostInterventionTree(
      PLANTED_ID,
      { habitatType: 'Rural tree', treeSize: 'Small' },
      project
    )

    expect(result.status).toBe(APPLY_RESULT.OK)
    expect(result.feature).toMatchObject({
      sizeSquareMetres: 41,
      area: 41,
      status: 'Complete',
      proposed: { type: 'Rural tree', treeSize: 'Small', sizeSquareMetres: 41 }
    })
    expect(mediumRural.feature.units).toBeGreaterThan(0)
    expect(result.feature.units).toBeCloseTo(
      (mediumRural.feature.units * 41) / 163,
      10
    )
    // T001 kept (163 m², urban) beside the planted tree (41 m², now rural).
    expect(result.habitatSizes).toMatchObject({
      areaHabitats: { totalSquareMetres: 1204 },
      trees: {
        totalSquareMetres: 204,
        urbanSquareMetres: 163,
        ruralSquareMetres: 41
      }
    })
  })

  test.each([
    ['its own size class', 'Medium'],
    ['its own size class in another case', 'medium']
  ])(
    'leaves the sizes alone for a baseline tree sent %s',
    (_label, treeSize) => {
      const result = editBaselineTree({ treeSize })

      expect(result.status).toBe(APPLY_RESULT.OK)
      expect(result.feature).toMatchObject({
        treeSize: 'Medium',
        sizeSquareMetres: 163
      })
      expect(result.habitatSizes).toBeUndefined()
    }
  )

  // A legacy tree point can stand for several trees, and its kept trees do
  // not take their baseline tree's size again.
  test('turns away a size change to a legacy upload’s tree', () => {
    const result = editBaselineTree(
      { treeSize: 'Large' },
      templateProject({ template: null })
    )

    expect(result).toEqual({
      status: APPLY_RESULT.UNSUPPORTED_TYPE,
      type: 'tree'
    })
  })

  // The Metric reads a stored " Medium " as Medium (bng-library trims it),
  // so sending back "Medium" is no change, and a legacy tree, which cannot
  // change size, still takes the edit.
  test('takes a legacy tree sent back its own size class, stored with spaces around it', () => {
    const project = templateProject({ template: null })
    project.baseline.trees[0].treeSize = ' Medium '

    const result = editBaselineTree(
      { treeSize: 'Medium', condition: 'Good' },
      project
    )

    expect(result.status).toBe(APPLY_RESULT.OK)
    expect(result.feature).toMatchObject({
      treeSize: ' Medium ',
      sizeSquareMetres: 163,
      condition: 'Good'
    })
  })

  test('turns away a size class sent with an area habitat edit', () => {
    const project = templateProject()

    const result = applyFeatureUpdate(project, {
      featureId: HABITAT_ID,
      edits: {
        broadType: 'Grassland',
        habitatType: 'Modified grassland',
        condition: 'Poor',
        treeSize: 'Large'
      }
    })

    expect(result).toEqual({
      status: APPLY_RESULT.UNSUPPORTED_TYPE,
      type: 'habitat'
    })
  })

  test('prices a Created tree at its new planted size class’s area', () => {
    const result = editPostInterventionTree(PLANTED_ID, { treeSize: 'Large' })

    expect(result.status).toBe(APPLY_RESULT.OK)
    expect(result.feature).toMatchObject({
      sizeSquareMetres: 366,
      area: 366,
      proposed: { treeSize: 'Large', sizeSquareMetres: 366, area: 366 }
    })
    const smaller = editPostInterventionTree(PLANTED_ID, {})
    expect(result.feature.units).toBeCloseTo(
      (smaller.feature.units * 366) / 41,
      10
    )
    expect(result.habitatSizes).toMatchObject({
      areaHabitats: { totalSquareMetres: 1529 },
      trees: {
        totalSquareMetres: 529,
        urbanSquareMetres: 529,
        ruralSquareMetres: 0
      }
    })
  })

  // BMD-1117 AC4 Scenario B: a baseline tree saved without a size class is
  // Incomplete with no units, but keeps its area, which still counts towards
  // the area totals.
  test.each([
    ['null', null],
    ['blank', '']
  ])(
    'saves a baseline tree sent a %s size class as Incomplete, keeping its area',
    (_label, treeSize) => {
      const result = editBaselineTree({ treeSize })

      expect(result.status).toBe(APPLY_RESULT.OK)
      expect(result.feature).toMatchObject({
        treeSize: null,
        sizeSquareMetres: 163,
        area: 163,
        type: 'Urban tree',
        condition: 'Moderate',
        units: null,
        status: 'Incomplete'
      })
      expect(result.habitatSizes).toBeUndefined()
    }
  )

  // The post-intervention document is re-derived from the edited baseline:
  // the cleared tree's Retained tree keeps its saved area, so it still counts
  // there as the baseline tree does in the baseline's totals.
  test('keeps the saved area on the Retained tree of a baseline tree whose size class is cleared', () => {
    const result = editBaselineTree({ treeSize: null })

    expect(result.status).toBe(APPLY_RESULT.OK)
    const child = result.postIntervention.trees.find(
      (tree) => tree.featureId === KEPT_ID
    )
    expect(child).toMatchObject({
      sizeSquareMetres: 163,
      area: 163,
      units: null,
      status: 'Incomplete',
      baseline: { treeSize: null, sizeSquareMetres: 163 },
      proposed: { treeSize: null, sizeSquareMetres: 163, area: 163 }
    })
    // The kept tree (163 m²) beside the planted tree (41 m²), as before.
    expect(result.postIntervention.habitatSizes).toMatchObject({
      areaHabitats: { totalSquareMetres: 1204 },
      trees: { totalSquareMetres: 204, urbanSquareMetres: 204 }
    })
  })

  test('keeps a baseline tree’s size class when the edit leaves it out', () => {
    const result = editBaselineTree({ condition: 'Good' })

    expect(result.feature).toMatchObject({
      treeSize: 'Medium',
      sizeSquareMetres: 163,
      status: 'Complete'
    })
  })

  test('turns away a legacy upload’s tree sent a blank size class', () => {
    const result = editBaselineTree(
      { treeSize: null },
      templateProject({ template: null })
    )

    expect(result).toEqual({
      status: APPLY_RESULT.UNSUPPORTED_TYPE,
      type: 'tree'
    })
  })

  // The values a Created tree's pricing derives from its type, condition and
  // strategic significance, which its size class does not move.
  const derivedValues = ({ proposed }) => ({
    distinctiveness: proposed.distinctiveness,
    distinctivenessScore: proposed.distinctivenessScore,
    difficulty: proposed.difficulty,
    finalTimeToTargetCondition: proposed.finalTimeToTargetCondition,
    strategicSignificanceCategory: proposed.strategicSignificanceCategory,
    strategicSignificanceScore: proposed.strategicSignificanceScore
  })

  // BMD-1129 AC4 Scenario B: zero units, as a Created area saved from its form
  // with an input left blank (BMD-1048 AC11).
  test('saves a Created tree sent no size class as Incomplete with zero units, keeping its area', () => {
    const result = editPostInterventionTree(PLANTED_ID, { treeSize: null })

    expect(result.status).toBe(APPLY_RESULT.OK)
    expect(result.feature).toMatchObject({
      sizeSquareMetres: 41,
      area: 41,
      units: 0,
      status: 'Incomplete',
      proposed: { treeSize: null, sizeSquareMetres: 41, area: 41 }
    })
    expect(result.habitatSizes).toBeUndefined()
  })

  // Sinan's BMD-1129 AC4b finding: the grid lost the cleared tree's
  // distinctiveness and strategic significance, which a later baseline edit
  // then brought back.
  test('keeps a cleared Created tree’s derived values, as a later baseline edit re-derives them', () => {
    const priced = editPostInterventionTree(PLANTED_ID, { treeSize: 'Small' })
    const cleared = editPostInterventionTree(PLANTED_ID, { treeSize: null })
    const rederived = editBaselineTree({ condition: 'Good' }, cleared.project)
    const planted = rederived.postIntervention.trees.find(
      (tree) => tree.featureId === PLANTED_ID
    )

    expect(derivedValues(cleared.feature)).toEqual(
      derivedValues(priced.feature)
    )
    expect(cleared.feature.proposed.distinctiveness).toBe('Medium')
    expect(cleared.feature.proposed.strategicSignificanceScore).toEqual(
      expect.any(Number)
    )
    expect(derivedValues(planted)).toEqual(derivedValues(cleared.feature))
  })

  // A baseline edit re-derives the post-intervention document: a Created tree
  // cleared before it stays unpriced, and its units are left out of the
  // totals worked out then.
  test('leaves a cleared Created tree out of the unit totals when a baseline edit re-derives them', () => {
    const cleared = editPostInterventionTree(PLANTED_ID, { treeSize: null })

    const result = editBaselineTree({ condition: 'Good' }, cleared.project)

    expect(result.status).toBe(APPLY_RESULT.OK)
    const { trees, units } = result.postIntervention
    const planted = trees.find((tree) => tree.featureId === PLANTED_ID)
    const kept = trees.find((tree) => tree.featureId === KEPT_ID)
    expect(planted).toMatchObject({
      sizeSquareMetres: 41,
      units: null,
      status: 'Incomplete'
    })
    expect(kept.units).toBeGreaterThan(0)
    expect(units.treesTotal).toBeCloseTo(kept.units, 10)
  })

  test('prices a Created tree again once a size class is chosen after it was cleared', () => {
    const cleared = editPostInterventionTree(PLANTED_ID, { treeSize: null })

    const result = editPostInterventionTree(
      PLANTED_ID,
      { treeSize: 'Small' },
      cleared.project
    )

    expect(result.feature).toMatchObject({
      sizeSquareMetres: 41,
      status: 'Complete',
      proposed: { treeSize: 'Small' }
    })
    expect(result.feature.units).toBeGreaterThan(0)
  })

  // A tree imported with no size class the Metric reads has no area, so it
  // is Incomplete and left out of the tree sizes. Choosing one prices it.
  test('prices a baseline tree imported with no size class, adding it to the habitat sizes', () => {
    const project = templateProject()
    Object.assign(project.baseline.trees[0], {
      treeSize: null,
      sizeSquareMetres: null,
      area: null,
      units: null,
      status: 'Incomplete'
    })
    project.baseline.habitatSizes.areaHabitats.totalSquareMetres = 1000
    project.baseline.habitatSizes.trees = {
      totalSquareMetres: 0,
      urbanSquareMetres: 0,
      ruralSquareMetres: 0
    }

    const result = editBaselineTree({ treeSize: 'Medium' }, project)

    expect(result.status).toBe(APPLY_RESULT.OK)
    expect(result.feature).toMatchObject({
      treeSize: 'Medium',
      sizeSquareMetres: 163,
      area: 163,
      status: 'Complete'
    })
    // 0.0163 ha x Medium distinctiveness 4 x Moderate condition 2.
    expect(result.feature.units).toBeCloseTo(0.1304, 10)
    expect(result.habitatSizes).toMatchObject({
      areaHabitats: { totalSquareMetres: 1163 },
      trees: {
        totalSquareMetres: 163,
        urbanSquareMetres: 163,
        ruralSquareMetres: 0
      }
    })
  })

  test('prices a Created tree imported with no size class, adding it to the habitat sizes', () => {
    const project = templateProject()
    const planted = project.postIntervention.trees[1]
    Object.assign(planted, {
      sizeSquareMetres: null,
      area: null,
      units: null,
      status: 'Incomplete'
    })
    Object.assign(planted.proposed, {
      treeSize: null,
      sizeSquareMetres: null,
      area: null
    })
    project.postIntervention.habitatSizes.areaHabitats.totalSquareMetres = 1163
    project.postIntervention.habitatSizes.trees = {
      totalSquareMetres: 163,
      urbanSquareMetres: 163,
      ruralSquareMetres: 0
    }

    const result = editPostInterventionTree(
      PLANTED_ID,
      { treeSize: 'Small' },
      project
    )

    expect(result.status).toBe(APPLY_RESULT.OK)
    expect(result.feature).toMatchObject({
      sizeSquareMetres: 41,
      area: 41,
      status: 'Complete',
      proposed: { treeSize: 'Small', sizeSquareMetres: 41 }
    })
    expect(result.feature.units).toBeGreaterThan(0)
    expect(result.habitatSizes).toMatchObject({
      areaHabitats: { totalSquareMetres: 1204 },
      trees: { totalSquareMetres: 204, urbanSquareMetres: 204 }
    })
  })

  // T026 planted where the felled tree T002 (Medium, Moderate) stood, linked
  // to it: a creation at its own size, beside its parent's baseline snapshot.
  function projectWithPlantedInPlaceOfFelled() {
    const project = templateProject()
    const felled = {
      featureId: FELLED_ID,
      ref: 'T002',
      type: 'Urban tree',
      broadType: 'Individual trees',
      treeSize: 'Medium',
      condition: 'Moderate',
      strategicSignificance: 'Low',
      sizeSquareMetres: 163,
      area: 163,
      status: 'Complete'
    }
    project.baseline.trees.push(felled)
    const planted = project.postIntervention.trees[1]
    planted.parentFeatureId = FELLED_ID
    planted.properties = { Category: 'Newly Planted' }
    planted.baseline = {
      type: 'Urban tree',
      broadType: 'Individual trees',
      treeSize: 'Medium',
      condition: 'Moderate',
      sizeSquareMetres: 163,
      area: 163
    }
    return project
  }

  const lossOf = (lostHabitats, featureId) =>
    lostHabitats.find((lost) => lost.featureId === featureId)

  test('prices a Created tree linked to a felled tree at its new size, keeping its parent’s snapshot', () => {
    const result = editPostInterventionTree(
      PLANTED_ID,
      { treeSize: 'Large' },
      projectWithPlantedInPlaceOfFelled()
    )

    expect(result.status).toBe(APPLY_RESULT.OK)
    expect(result.feature).toMatchObject({
      sizeSquareMetres: 366,
      baseline: { treeSize: 'Medium', sizeSquareMetres: 163 },
      proposed: { treeSize: 'Large', sizeSquareMetres: 366 }
    })
    expect(result.habitatSizes.trees.totalSquareMetres).toBe(529)
    // The felled tree is lost in full, whatever size is planted in its place.
    expect(lossOf(result.lostHabitats, FELLED_ID)).toMatchObject({
      lostSizeSquareMetres: 163,
      lostTreeCount: 1
    })
  })

  test('keeps the planted size when its felled parent’s size class is edited, moving the parent’s snapshot and loss', () => {
    const planted = editPostInterventionTree(
      PLANTED_ID,
      { treeSize: 'Large' },
      projectWithPlantedInPlaceOfFelled()
    )

    const result = applyFeatureUpdate(planted.project, {
      featureId: FELLED_ID,
      edits: {
        broadType: 'Individual trees',
        habitatType: 'Urban tree',
        condition: 'Moderate',
        treeSize: 'Very large'
      }
    })

    expect(result.status).toBe(APPLY_RESULT.OK)
    const rederived = result.postIntervention.trees.find(
      (tree) => tree.featureId === PLANTED_ID
    )
    expect(rederived).toMatchObject({
      sizeSquareMetres: 366,
      baseline: { treeSize: 'Very large', sizeSquareMetres: 765 },
      proposed: { treeSize: 'Large', sizeSquareMetres: 366 }
    })
    expect(rederived.units).toBeCloseTo(planted.feature.units, 10)
    expect(
      lossOf(result.postIntervention.lostHabitats, FELLED_ID)
    ).toMatchObject({ lostSizeSquareMetres: 765, lostTreeCount: 1 })
  })

  test('turns away a size change to a Retained or Enhanced tree, which keeps its baseline tree’s', () => {
    const project = templateProject()
    project.postIntervention.trees[0].retentionCategory = 'Enhanced'

    const result = editPostInterventionTree(
      KEPT_ID,
      { ref: 'T001', condition: 'Good', treeSize: 'Large' },
      project
    )

    expect(result).toEqual({
      status: APPLY_RESULT.UNSUPPORTED_TYPE,
      type: 'tree'
    })
  })
})
