import { describe, expect, test, vi } from 'vitest'
import { summariseUnitTypes } from '../../../services/report/unit-summary.js'

import {
  preserveCreatedParent,
  rederivePostInterventionFromBaseline,
  resyncPostInterventionBaselineSide
} from './resync-post-intervention-baseline.js'

import {
  makeAreaHabitat,
  makeHedgerow,
  makeWatercourse,
  makeLostHedgerow,
  makeLostWatercourse
} from './enrich-post-intervention-units.fixtures.js'

const MODIFIED_GRASSLAND = 'Modified grassland' // Grassland, Low
const NEUTRAL_GRASSLAND = 'Other neutral grassland' // Grassland, Medium
const ONE_HECTARE = 10_000

/**
 * @param {object} overrides
 * @returns {object} a baseline area habitat
 */
function baselineHabitat({
  featureId = 'baseline-1',
  ref = 'A1',
  type = MODIFIED_GRASSLAND,
  broadType = 'Grassland',
  condition = 'Poor',
  strategicSignificance = 'Low',
  units = 2
} = {}) {
  return {
    featureId,
    ref,
    type,
    broadType,
    condition,
    strategicSignificance,
    area: ONE_HECTARE,
    sizeSquareMetres: ONE_HECTARE,
    units,
    status: 'Complete'
  }
}

/**
 * @param {object} overrides
 * @returns {object} a post-intervention area habitat
 */
function postInterventionHabitat({
  featureId = 'pi-1',
  ref = 'A1',
  retentionCategory = 'Retained',
  baseline = {},
  proposed = {}
} = {}) {
  return {
    featureId,
    ref,
    retentionCategory,
    area: ONE_HECTARE,
    sizeSquareMetres: ONE_HECTARE,
    units: null,
    status: 'Incomplete',
    baseline: {
      type: MODIFIED_GRASSLAND,
      broadType: 'Grassland',
      condition: 'Poor',
      strategicSignificance: 'Low',
      ...baseline
    },
    proposed: {
      type: MODIFIED_GRASSLAND,
      broadType: 'Grassland',
      condition: 'Poor',
      strategicSignificance: 'Low',
      advanceYears: 0,
      delayYears: 0,
      ...proposed
    }
  }
}

describe('resyncPostInterventionBaselineSide', () => {
  test('copies the edited baseline identity onto the matching post-intervention row', () => {
    const postIntervention = { habitats: [postInterventionHabitat()] }

    const changed = resyncPostInterventionBaselineSide(postIntervention, {
      baseline: {
        habitats: [
          baselineHabitat({ type: NEUTRAL_GRASSLAND, condition: 'Good' })
        ]
      }
    })

    expect(changed).toBe(1)
    expect(postIntervention.habitats[0].baseline).toMatchObject({
      type: NEUTRAL_GRASSLAND,
      broadType: 'Grassland',
      condition: 'Good'
    })
  })

  test('moves a Retained row’s proposed copy with the baseline it was copied from', () => {
    // copyRetainedProposedFromBaseline filled the proposed side from baseline at
    // extract time, so the two must stay in step.
    const postIntervention = { habitats: [postInterventionHabitat()] }

    resyncPostInterventionBaselineSide(postIntervention, {
      baseline: {
        habitats: [
          baselineHabitat({ type: NEUTRAL_GRASSLAND, condition: 'Good' })
        ]
      }
    })

    expect(postIntervention.habitats[0].proposed).toMatchObject({
      type: NEUTRAL_GRASSLAND,
      condition: 'Good'
    })
  })

  test('leaves a Retained proposed value the GeoPackage supplied itself', () => {
    const postIntervention = {
      habitats: [
        postInterventionHabitat({
          proposed: { type: NEUTRAL_GRASSLAND, condition: 'Moderate' }
        })
      ]
    }

    resyncPostInterventionBaselineSide(postIntervention, {
      baseline: {
        habitats: [baselineHabitat({ type: 'Allotments', broadType: 'Urban' })]
      }
    })

    const [habitat] = postIntervention.habitats
    expect(habitat.baseline.type).toBe('Allotments')
    // Already diverged from the baseline copy, so it is the file's own value.
    expect(habitat.proposed.type).toBe(NEUTRAL_GRASSLAND)
    expect(habitat.proposed.condition).toBe('Moderate')
  })

  test('never touches the proposed side of a feature that is not Retained', () => {
    const postIntervention = {
      habitats: [
        postInterventionHabitat({
          retentionCategory: 'Enhanced',
          proposed: { condition: 'Poor' }
        })
      ]
    }

    resyncPostInterventionBaselineSide(postIntervention, {
      baseline: { habitats: [baselineHabitat({ condition: 'Good' })] }
    })

    const [habitat] = postIntervention.habitats
    expect(habitat.baseline.condition).toBe('Good')
    expect(habitat.proposed.condition).toBe('Poor')
  })

  test('leaves a row whose ref is blank as imported', () => {
    const postIntervention = {
      habitats: [postInterventionHabitat({ ref: '  ' })]
    }

    const changed = resyncPostInterventionBaselineSide(postIntervention, {
      baseline: {
        habitats: [baselineHabitat({ ref: null, type: NEUTRAL_GRASSLAND })]
      }
    })

    expect(changed).toBe(0)
    expect(postIntervention.habitats[0].baseline.type).toBe(MODIFIED_GRASSLAND)
  })

  // Before BMD-1175 a long ref was saved cut, and before BMD-1058 whole, so a
  // stored baseline ref can be longer than the post-intervention ref that
  // names it. They still match on their first 100 characters.
  test('matches a baseline ref saved whole to the post-intervention ref saved cut to 100 characters', () => {
    const postIntervention = {
      habitats: [postInterventionHabitat({ ref: 'A'.repeat(100) })]
    }

    const changed = resyncPostInterventionBaselineSide(postIntervention, {
      baseline: {
        habitats: [baselineHabitat({ ref: 'A'.repeat(101), condition: 'Good' })]
      }
    })

    expect(changed).toBe(1)
    expect(postIntervention.habitats[0].baseline.condition).toBe('Good')
  })

  test('only propagates fields the baseline document actually carries', () => {
    const postIntervention = { habitats: [postInterventionHabitat()] }
    const source = baselineHabitat({ type: NEUTRAL_GRASSLAND })
    delete source.strategicSignificance

    resyncPostInterventionBaselineSide(postIntervention, {
      baseline: { habitats: [source] }
    })

    expect(postIntervention.habitats[0].baseline.strategicSignificance).toBe(
      'Low'
    )
  })

  test('leaves the Low baseline significance of a row saved since BMD-1086, though its baseline was saved before as High', () => {
    // A baseline uploaded before BMD-1086 kept the file's High; a
    // post-intervention file uploaded since stores its baseline side as Low.
    // An edit cannot change significance, so the re-sync must not copy the
    // older High across, onto the baseline side or a Retained proposed copy.
    const postIntervention = { habitats: [postInterventionHabitat()] }

    const changed = resyncPostInterventionBaselineSide(postIntervention, {
      baseline: {
        habitats: [
          baselineHabitat({ strategicSignificance: 'High', condition: 'Good' })
        ]
      }
    })

    expect(changed).toBe(1)
    expect(postIntervention.habitats[0].baseline).toMatchObject({
      condition: 'Good',
      strategicSignificance: 'Low'
    })
    expect(postIntervention.habitats[0].proposed.strategicSignificance).toBe(
      'Low'
    )
  })

  test('counts no change when only the saved significance differs', () => {
    const postIntervention = { habitats: [postInterventionHabitat()] }

    const changed = resyncPostInterventionBaselineSide(postIntervention, {
      baseline: {
        habitats: [baselineHabitat({ strategicSignificance: 'High' })]
      }
    })

    expect(changed).toBe(0)
  })

  test('warns when a Retained row has no baseline feature to measure against', () => {
    const logger = { warn: vi.fn() }

    resyncPostInterventionBaselineSide(
      { habitats: [postInterventionHabitat({ ref: 'Z9' })] },
      { baseline: { habitats: [baselineHabitat()] } },
      logger
    )

    expect(logger.warn).toHaveBeenCalledTimes(1)
    expect(logger.warn.mock.calls[0][0]).toContain('Z9')
  })

  test('says nothing about a Created row, which is new habitat by definition', () => {
    const logger = { warn: vi.fn() }

    resyncPostInterventionBaselineSide(
      {
        habitats: [
          postInterventionHabitat({ ref: 'Z9', retentionCategory: 'Created' })
        ]
      },
      { baseline: { habitats: [baselineHabitat()] } },
      logger
    )

    expect(logger.warn).not.toHaveBeenCalled()
  })

  test('re-syncs hedgerows and watercourses on their own identity fields', () => {
    const postIntervention = {
      hedgerows: [
        {
          featureId: 'pi-h1',
          ref: 'H1',
          retentionCategory: 'Retained',
          sizeMetres: 500,
          baseline: { type: 'Native hedgerow', condition: 'Poor' },
          proposed: { type: 'Native hedgerow', condition: 'Poor' }
        }
      ],
      watercourses: [
        {
          featureId: 'pi-w1',
          ref: 'W1',
          retentionCategory: 'Retained',
          sizeMetres: 500,
          baseline: {
            type: 'Ditches',
            condition: 'Poor',
            riparianEncroachment: 'Minor/Minor',
            watercourseEncroachment: 'Minor'
          },
          proposed: {
            type: 'Ditches',
            condition: 'Poor',
            riparianEncroachment: 'Minor/Minor',
            watercourseEncroachment: 'Minor'
          }
        }
      ]
    }

    resyncPostInterventionBaselineSide(postIntervention, {
      baseline: {
        hedgerows: [
          {
            featureId: 'b-h1',
            ref: 'H1',
            type: 'Species-rich native hedgerow',
            condition: 'Good'
          }
        ],
        watercourses: [
          {
            featureId: 'b-w1',
            ref: 'W1',
            type: 'Ditches',
            condition: 'Moderate',
            riparianEncroachment: 'Extensive/Extensive',
            watercourseEncroachment: 'Extensive'
          }
        ]
      }
    })

    expect(postIntervention.hedgerows[0].baseline).toMatchObject({
      type: 'Species-rich native hedgerow',
      condition: 'Good'
    })
    expect(postIntervention.watercourses[0].baseline).toMatchObject({
      condition: 'Moderate',
      riparianEncroachment: 'Extensive/Extensive',
      watercourseEncroachment: 'Extensive'
    })
  })

  test('keeps a hedgerow and a watercourse sharing a ref independent', () => {
    // Refs are only meaningful within a layer. The existing linear length map
    // (buildBaselineLinearLengthByRef) puts both layers in one map, which is a
    // separate defect — this join must not repeat it.
    const postIntervention = {
      hedgerows: [
        {
          featureId: 'pi-h',
          ref: 'X1',
          retentionCategory: 'Retained',
          baseline: { type: 'Native hedgerow', condition: 'Poor' },
          proposed: {}
        }
      ],
      watercourses: [
        {
          featureId: 'pi-w',
          ref: 'X1',
          retentionCategory: 'Retained',
          baseline: { type: 'Ditches', condition: 'Poor' },
          proposed: {}
        }
      ]
    }

    resyncPostInterventionBaselineSide(postIntervention, {
      baseline: {
        hedgerows: [
          {
            featureId: 'b-h',
            ref: 'X1',
            type: 'Species-rich native hedgerow',
            condition: 'Good'
          }
        ],
        watercourses: [
          {
            featureId: 'b-w',
            ref: 'X1',
            type: 'Other rivers and streams',
            condition: 'Moderate'
          }
        ]
      }
    })

    expect(postIntervention.hedgerows[0].baseline.type).toBe(
      'Species-rich native hedgerow'
    )
    expect(postIntervention.watercourses[0].baseline.type).toBe(
      'Other rivers and streams'
    )
  })
})

describe('resyncPostInterventionBaselineSide — refs shared by several features', () => {
  // The metric allows several features to carry one ref where parcels combine
  // or split, so the join is one-to-many in both directions.

  test('a split re-syncs every post-intervention row from the one baseline row', () => {
    const postIntervention = {
      habitats: [
        postInterventionHabitat({ featureId: 'pi-1' }),
        postInterventionHabitat({ featureId: 'pi-2' }),
        postInterventionHabitat({ featureId: 'pi-3' })
      ]
    }

    const changed = resyncPostInterventionBaselineSide(postIntervention, {
      baseline: {
        habitats: [
          baselineHabitat({ type: NEUTRAL_GRASSLAND, condition: 'Good' })
        ]
      }
    })

    expect(changed).toBe(3)
    for (const habitat of postIntervention.habitats) {
      expect(habitat.baseline).toMatchObject({
        type: NEUTRAL_GRASSLAND,
        condition: 'Good'
      })
    }
  })

  test('identifies which of two baseline features sharing a ref the row describes', () => {
    // A1 is carried by two parcels. The user edited the grassland one; the row's
    // imported values still match it as it stood BEFORE that edit, which is what
    // identifies it — matching on the current values could not, since the edit
    // is exactly what changed them.
    const previousBaseline = {
      habitats: [
        baselineHabitat({ featureId: 'b-grass', type: MODIFIED_GRASSLAND }),
        baselineHabitat({
          featureId: 'b-urban',
          type: 'Allotments',
          broadType: 'Urban'
        })
      ]
    }
    const baseline = {
      habitats: [
        baselineHabitat({
          featureId: 'b-grass',
          type: NEUTRAL_GRASSLAND,
          condition: 'Good'
        }),
        baselineHabitat({
          featureId: 'b-urban',
          type: 'Allotments',
          broadType: 'Urban'
        })
      ]
    }
    const postIntervention = { habitats: [postInterventionHabitat()] }
    const logger = { warn: vi.fn() }

    const changed = resyncPostInterventionBaselineSide(
      postIntervention,
      { baseline, previousBaseline },
      logger
    )

    expect(changed).toBe(1)
    expect(postIntervention.habitats[0].baseline).toMatchObject({
      type: NEUTRAL_GRASSLAND,
      broadType: 'Grassland',
      condition: 'Good'
    })
    expect(logger.warn).not.toHaveBeenCalled()
  })

  test('leaves the row alone when no feature sharing the ref carries its values', () => {
    const logger = { warn: vi.fn() }
    const postIntervention = { habitats: [postInterventionHabitat()] }

    const changed = resyncPostInterventionBaselineSide(
      postIntervention,
      {
        baseline: {
          habitats: [
            baselineHabitat({ featureId: 'b-1', type: 'Allotments' }),
            baselineHabitat({ featureId: 'b-2', type: NEUTRAL_GRASSLAND })
          ]
        }
      },
      logger
    )

    expect(changed).toBe(0)
    expect(postIntervention.habitats[0].baseline.type).toBe(MODIFIED_GRASSLAND)
    expect(logger.warn.mock.calls[0][0]).toMatch(
      /2 baseline features share ref "A1" and none carries/
    )
  })

  test('refuses to guess between two indistinguishable features sharing a ref', () => {
    // Both carried the row's values before the edit, and only one of them moved.
    // Nothing in the data says which one the row followed.
    const logger = { warn: vi.fn() }
    const previousBaseline = {
      habitats: [
        baselineHabitat({ featureId: 'b-1' }),
        baselineHabitat({ featureId: 'b-2' })
      ]
    }
    const baseline = {
      habitats: [
        baselineHabitat({ featureId: 'b-1', type: NEUTRAL_GRASSLAND }),
        baselineHabitat({ featureId: 'b-2' })
      ]
    }
    const postIntervention = { habitats: [postInterventionHabitat()] }

    const changed = resyncPostInterventionBaselineSide(
      postIntervention,
      { baseline, previousBaseline },
      logger
    )

    expect(changed).toBe(0)
    expect(postIntervention.habitats[0].baseline.type).toBe(MODIFIED_GRASSLAND)
    expect(logger.warn.mock.calls[0][0]).toMatch(
      /more than one carries this row's imported baseline values/
    )
  })

  test('tells apart two features sharing a ref by the significance each file gave, though both are stored as Low', () => {
    // Legacy rows can share a ref, type and condition and differ only in their
    // Baseline Strategic Significance. Both are stored as Low (BMD-1086), so
    // the tie-break reads the file's value from properties instead.
    const imported = (value) => ({ 'Baseline Strategic Significance': value })
    const previousBaseline = {
      habitats: [
        {
          ...baselineHabitat({ featureId: 'b-high' }),
          properties: imported('High')
        },
        {
          ...baselineHabitat({ featureId: 'b-low' }),
          properties: imported('Low')
        }
      ]
    }
    const baseline = {
      habitats: [
        {
          ...baselineHabitat({ featureId: 'b-high', condition: 'Good' }),
          properties: imported('High')
        },
        {
          ...baselineHabitat({ featureId: 'b-low' }),
          properties: imported('Low')
        }
      ]
    }
    const postIntervention = {
      habitats: [{ ...postInterventionHabitat(), properties: imported('High') }]
    }

    const changed = resyncPostInterventionBaselineSide(postIntervention, {
      baseline,
      previousBaseline
    })

    expect(changed).toBe(1)
    expect(postIntervention.habitats[0].baseline.condition).toBe('Good')
  })

  test('compares stored significance when only one side keeps its raw properties', () => {
    // A file value is never set against a stored one: with properties on the
    // baseline side only, the stored values decide, as they did before.
    const previousBaseline = {
      habitats: [
        {
          ...baselineHabitat({ featureId: 'b-1' }),
          properties: { 'Baseline Strategic Significance': 'High' }
        },
        baselineHabitat({ featureId: 'b-2', strategicSignificance: 'High' })
      ]
    }
    const baseline = {
      habitats: [
        {
          ...baselineHabitat({ featureId: 'b-1', condition: 'Good' }),
          properties: { 'Baseline Strategic Significance': 'High' }
        },
        baselineHabitat({ featureId: 'b-2', strategicSignificance: 'High' })
      ]
    }
    const postIntervention = { habitats: [postInterventionHabitat()] }

    const changed = resyncPostInterventionBaselineSide(postIntervention, {
      baseline,
      previousBaseline
    })

    expect(changed).toBe(1)
    expect(postIntervention.habitats[0].baseline.condition).toBe('Good')
  })

  test('resolves an ambiguous ref on the layer the Met / Not-met verdict reads', () => {
    // Upload allows repeated Parcel Refs (BMD-1058), so this reaches the area
    // layer, and the verdict must not depend on which row a ref picks.
    const previousBaseline = {
      habitats: [
        baselineHabitat({ featureId: 'b-grass', units: 2 }),
        baselineHabitat({
          featureId: 'b-urban',
          type: 'Allotments',
          broadType: 'Urban',
          units: 2
        })
      ]
    }
    const baseline = {
      habitats: [
        baselineHabitat({
          featureId: 'b-grass',
          type: NEUTRAL_GRASSLAND,
          condition: 'Good',
          units: 12
        }),
        baselineHabitat({
          featureId: 'b-urban',
          type: 'Allotments',
          broadType: 'Urban',
          units: 2
        })
      ],
      units: { totalUnits: 14, habitatsTotal: 14 }
    }

    const rederived = rederivePostInterventionFromBaseline(
      { habitats: [postInterventionHabitat()], trees: [], units: {} },
      { baseline, previousBaseline }
    )

    expect(
      rederived.tradingRules.areaHabitats.habitatTypes.map(
        (entry) => entry.habitatType
      )
    ).toContain('Grassland - Other neutral grassland')
  })
})

describe('rederivePostInterventionFromBaseline', () => {
  test('moves a row’s category stored only under baseline to the root, leaving the stored document alone', () => {
    const feature = makeAreaHabitat()
    delete feature.retentionCategory
    feature.baseline.retentionCategory = '1. Retained'
    const stored = { habitats: [feature] }
    const before = structuredClone(stored)

    const rederived = rederivePostInterventionFromBaseline(stored, {
      baseline: {
        habitats: [
          { ...feature.baseline, ref: feature.ref, featureId: 'baseline-1' }
        ]
      }
    })

    expect(rederived.habitats[0].retentionCategory).toBe('Retained')
    expect(rederived.habitats[0].baseline).not.toHaveProperty(
      'retentionCategory'
    )
    expect(stored).toEqual(before)
  })

  test.each([
    ['habitats', makeAreaHabitat],
    ['trees', makeAreaHabitat],
    ['hedgerows', makeHedgerow],
    ['watercourses', makeWatercourse]
  ])(
    'keeps retained %s with null proposed condition Incomplete after a baseline edit',
    (layer, makeFeature) => {
      const feature = makeFeature()
      feature.proposed.condition = null
      const stored = { [layer]: [feature] }
      const before = structuredClone(stored)
      const rederived = rederivePostInterventionFromBaseline(stored, {
        baseline: {
          [layer]: [
            {
              ...feature.baseline,
              ref: feature.ref,
              featureId: 'baseline-1',
              condition: 'Poor'
            }
          ]
        }
      })
      expect(rederived[layer][0].baseline.condition).toBe('Poor')
      expect(rederived[layer][0].proposed.condition).toBeNull()
      expect(rederived[layer][0].status).toBe('Incomplete')
      expect(stored).toEqual(before)
    }
  )

  test.each([null, '', '   ', 'unknown encroachment'])(
    'recalculates legacy retained watercourses with encroachment %j as Incomplete',
    (value) => {
      const feature = makeWatercourse({ units: 12, status: 'Complete' })
      feature.baseline.watercourseEncroachment = value
      feature.proposed.watercourseEncroachment = value
      const logger = { warn: vi.fn() }
      const rederived = rederivePostInterventionFromBaseline(
        { watercourses: [feature] },
        { baseline: {} },
        logger
      )
      expect(rederived.watercourses[0].status).toBe('Incomplete')
      expect(rederived.watercourses[0].units).toBeNull()
      expect(rederived.units.watercoursesTotal).toBe(0)
      expect(rederived.units.totalUnits).toBe(0)
      const summary = summariseUnitTypes(null, {
        ...rederived,
        documentCounts: { watercourses: 1 }
      }).find((item) => item.key === 'watercourses')
      expect(summary.postInterventionUnits).toBe('0.00 units')
      expect(logger.warn).toHaveBeenCalled()
      expect(feature.units).toBe(12)
      expect(feature.status).toBe('Complete')
    }
  )

  test.each([
    ['hedgerows', makeLostHedgerow],
    ['watercourses', makeLostWatercourse]
  ])(
    'preserves Complete zero-unit legacy Lost %s without proposed attributes',
    (layer, makeFeature) => {
      const feature = makeFeature()
      feature.proposed = { type: null, condition: null }
      const rederived = rederivePostInterventionFromBaseline(
        { [layer]: [feature] },
        { baseline: {} }
      )
      expect(rederived[layer][0].status).toBe('Complete')
      expect(rederived[layer][0].units).toBe(0)
    }
  )

  test('returns null when the project has no post-intervention document', () => {
    expect(
      rederivePostInterventionFromBaseline(null, { baseline: {} })
    ).toBeNull()
    expect(
      rederivePostInterventionFromBaseline(undefined, { baseline: {} })
    ).toBeNull()
  })

  test('does not mutate the stored document', () => {
    const stored = { habitats: [postInterventionHabitat()], units: {} }
    const before = structuredClone(stored)

    rederivePostInterventionFromBaseline(stored, {
      baseline: {
        habitats: [
          baselineHabitat({ type: NEUTRAL_GRASSLAND, condition: 'Good' })
        ],
        units: { totalUnits: 6, habitatsTotal: 6 }
      }
    })

    expect(stored).toEqual(before)
  })

  test('recomputes the trading-rules figures against the edited baseline', () => {
    const rederived = rederivePostInterventionFromBaseline(
      { habitats: [postInterventionHabitat()], trees: [], units: {} },
      {
        baseline: {
          habitats: [
            baselineHabitat({
              type: NEUTRAL_GRASSLAND,
              condition: 'Good',
              units: 12
            })
          ],
          units: { totalUnits: 12, habitatsTotal: 12 }
        }
      }
    )

    // The Low-band habitat the figures used to be measured against is gone —
    // both sides of the comparison now name the edited habitat.
    expect(
      rederived.tradingRules.areaHabitats.habitatTypes.map(
        (entry) => entry.habitatType
      )
    ).toEqual(['Grassland - Other neutral grassland'])
    // A Retained parcel delivers exactly what the baseline holds, so it nets
    // out — which is only true once the post-intervention side was re-synced.
    expect(
      rederived.tradingRules.areaHabitats.habitatTypes[0].netUnitChange
    ).toBe(0)
    expect(rederived.units.habitatsTotal).toBe(12)
    expect(rederived.units.habitatsNetUnitChange).toBe(0)
  })
})

describe('rederivePostInterventionFromBaseline — a BNG Service template upload’s lineage outcomes (BMD-1083)', () => {
  const TEMPLATE = { name: 'bng-service', version: '1.0' }
  const NO_ENCROACHMENT = {
    watercourseEncroachment: 'No Encroachment',
    riparianEncroachment: 'No Encroachment/No Encroachment'
  }

  /** A baseline ditch, 100 m, in `condition`. */
  const ditch = (condition = 'Moderate') => ({
    featureId: 'baseline-r1',
    ref: 'R1',
    type: 'Ditches',
    condition,
    strategicSignificance: 'Low',
    sizeMetres: 100,
    ...NO_ENCROACHMENT
  })

  /** The timing columns as uploaded, in `properties`. */
  const uploaded = (advance, delay = '0') => ({
    'Habitat created in advance/years': advance,
    'Delay in starting habitat creation/years': delay
  })

  /** The ditch Created again with only more encroachment, 10 years in advance. */
  const encroached = (properties = uploaded('10')) =>
    makeWatercourse({
      properties,
      featureId: 'pi-r1',
      ref: 'R1',
      retentionCategory: 'Created',
      parentFeatureId: 'baseline-r1',
      sizeMetres: 100,
      baseline: { type: 'Ditches', condition: 'Moderate', ...NO_ENCROACHMENT },
      proposed: {
        type: 'Ditches',
        condition: 'Moderate',
        watercourseEncroachment: 'Major',
        riparianEncroachment: 'No Encroachment/No Encroachment',
        strategicSignificance: 'Low',
        advanceYears: 10,
        delayYears: 0
      }
    })

  test('takes a baseline edit from the parent a watercourse names, though its own ref differs, and keeps that ref (BMD-1086)', () => {
    const rederived = rederivePostInterventionFromBaseline(
      {
        watercourses: [{ ...encroached(), ref: 'R1a' }],
        template: TEMPLATE,
        lostHabitats: []
      },
      {
        baseline: { watercourses: [ditch('Good')] },
        previousBaseline: { watercourses: [ditch()] }
      }
    )

    expect(rederived.watercourses[0].baseline.condition).toBe('Good')
    expect(rederived.watercourses[0].ref).toBe('R1a')
  })

  test('keeps a renamed legacy Enhanced tree’s ref, and follows the parent it was renamed from, when that parent is renamed and edited', () => {
    const baselineTree = (ref, condition) => ({
      featureId: 'baseline-t1',
      ref,
      type: 'Urban tree',
      broadType: 'Individual trees',
      treeSize: 'Small',
      condition,
      strategicSignificance: 'Low',
      sizeSquareMetres: 41,
      area: 41
    })
    const side = (condition) => ({
      type: 'Urban tree',
      broadType: 'Individual trees',
      treeSize: 'Small',
      condition,
      strategicSignificance: 'Low',
      sizeSquareMetres: 41,
      area: 41
    })
    // Another baseline tree now carries the parent's old ref, so a join by
    // ref would find the wrong one.
    const impostor = {
      ...baselineTree('T1', 'Good'),
      featureId: 'baseline-t2'
    }
    const enhanced = {
      featureId: 'pi-t1',
      ref: 'T1 enhanced',
      referenceEdited: true,
      parentFeatureId: 'baseline-t1',
      retentionCategory: 'Enhanced',
      sizeSquareMetres: 41,
      area: 41,
      status: 'Complete',
      units: null,
      baseline: side('Poor'),
      proposed: side('Good'),
      properties: {}
    }
    const postIntervention = { trees: [enhanced], lostHabitats: [] }

    resyncPostInterventionBaselineSide(postIntervention, {
      baseline: {
        trees: [baselineTree('T1 renamed', 'Fairly Poor'), impostor]
      },
      previousBaseline: { trees: [baselineTree('T1', 'Poor')] }
    })

    const [tree] = postIntervention.trees
    expect(tree.ref).toBe('T1 enhanced')
    expect(tree.parentFeatureId).toBe('baseline-t1')
    expect(tree.baseline.condition).toBe('Fairly Poor')
  })

  test('keeps a Retained tree priced as one tree when its parent is edited', () => {
    const baselineTree = (condition) => ({
      featureId: 'baseline-t1',
      ref: 'T1',
      type: 'Urban tree',
      broadType: 'Individual trees',
      treeSize: 'Medium',
      treeSpecies: 'Native',
      ruralOrUrban: 'Urban tree',
      condition,
      strategicSignificance: 'Low',
      sizeSquareMetres: 163,
      area: 163
    })
    const side = (condition) => ({
      type: 'Urban tree',
      broadType: 'Individual trees',
      treeSize: 'Medium',
      treeSpecies: 'Native',
      ruralOrUrban: 'Urban tree',
      condition,
      strategicSignificance: 'Low',
      sizeSquareMetres: 163,
      area: 163
    })
    const kept = {
      featureId: 'pi-t1',
      ref: 'T1',
      parentFeatureId: 'baseline-t1',
      retentionCategory: 'Retained',
      sizeSquareMetres: 163,
      area: 163,
      status: 'Complete',
      units: null,
      baseline: side('Moderate'),
      proposed: side('Moderate'),
      properties: {}
    }

    const rederived = rederivePostInterventionFromBaseline(
      { trees: [kept], template: TEMPLATE, lostHabitats: [] },
      {
        baseline: { trees: [baselineTree('Good')] },
        previousBaseline: { trees: [baselineTree('Moderate')] }
      }
    )

    const [tree] = rederived.trees
    expect(tree).toMatchObject({
      sizeSquareMetres: 163,
      baseline: { condition: 'Good', sizeSquareMetres: 163 },
      proposed: { condition: 'Good', sizeSquareMetres: 163 }
    })
    // One Medium Urban tree in Good condition: 0.0163 ha × 4 × 3.
    expect(tree.units).toBeCloseTo(0.1956, 10)
    expect(rederived.lostHabitats).toEqual([])
  })

  // Edited into the other setting, the parent is no longer re-created by the
  // Urban tree; edited in its own setting, it still is.
  test.each([
    ['to the other setting and a better condition', 'Rural tree', 'lost', []],
    [
      'to a better condition in the same setting',
      'Urban tree',
      'lostAndRecreated',
      ['pi-t1']
    ]
  ])(
    'leaves an Existing tree Created over its parent a creation of its own when the parent is edited %s',
    (_, parentSetting, outcome, recreatedAs) => {
      const baselineTree = (type, condition) => ({
        featureId: 'baseline-t1',
        ref: 'T1',
        type,
        broadType: 'Individual trees',
        treeSize: 'Medium',
        treeSpecies: 'Native',
        ruralOrUrban: type,
        condition,
        strategicSignificance: 'Low',
        sizeSquareMetres: 163,
        area: 163
      })
      // A Small Urban tree in Poor condition, 30+ years in advance, recorded
      // over a Medium Urban tree in Moderate condition.
      const created = {
        featureId: 'pi-t1',
        ref: 'T1',
        parentFeatureId: 'baseline-t1',
        retentionCategory: 'Created',
        sizeSquareMetres: 41,
        area: 41,
        status: 'Complete',
        units: null,
        baseline: {
          type: 'Urban tree',
          broadType: 'Individual trees',
          treeSize: 'Medium',
          condition: 'Moderate',
          strategicSignificance: 'Low'
        },
        proposed: {
          type: 'Urban tree',
          broadType: 'Individual trees',
          treeSize: 'Small',
          treeSpecies: 'Native',
          ruralOrUrban: 'Urban tree',
          condition: 'Poor',
          strategicSignificance: 'Low',
          advanceYears: 30,
          delayYears: 0,
          sizeSquareMetres: 41,
          area: 41
        },
        properties: { Category: 'Existing' }
      }

      const rederived = rederivePostInterventionFromBaseline(
        {
          trees: [created],
          template: TEMPLATE,
          lostHabitats: []
        },
        {
          baseline: { trees: [baselineTree(parentSetting, 'Good')] },
          previousBaseline: { trees: [baselineTree('Urban tree', 'Moderate')] }
        }
      )

      const [tree] = rederived.trees
      expect(tree).toMatchObject({
        sizeSquareMetres: 41,
        status: 'Complete',
        baseline: { type: parentSetting, condition: 'Good' },
        proposed: {
          type: 'Urban tree',
          treeSize: 'Small',
          condition: 'Poor',
          advanceYears: 30,
          sizeSquareMetres: 41
        }
      })
      // One Small tree created in Poor condition, 30+ years in advance:
      // 0.0041 ha × 4 × 1.
      expect(tree.units).toBeCloseTo(0.0164, 10)
      expect(rederived.lostHabitats).toEqual([
        expect.objectContaining({
          layer: 'trees',
          featureId: 'baseline-t1',
          type: parentSetting,
          outcome,
          recreatedAs
        })
      ])
    }
  )

  test('moves a kept tree to the setting its parent is edited to, with its sizes (BMD-1172)', () => {
    const tree = (type, extra) => ({
      type,
      broadType: 'Individual trees',
      treeSize: 'Medium',
      condition: 'Moderate',
      strategicSignificance: 'Low',
      sizeSquareMetres: 163,
      area: 163,
      ...extra
    })
    const parent = (type) => tree(type, { featureId: 'baseline-t1', ref: 'T1' })
    const kept = {
      featureId: 'pi-t1',
      ref: 'T1',
      parentFeatureId: 'baseline-t1',
      retentionCategory: 'Retained',
      sizeSquareMetres: 163,
      area: 163,
      status: 'Complete',
      units: null,
      baseline: tree('Urban tree'),
      proposed: tree('Urban tree'),
      properties: {}
    }
    const habitatSizes = {
      areaHabitats: { totalSquareMetres: 163 },
      hedgerows: { totalMetres: 0 },
      watercourses: { totalMetres: 0 },
      trees: {
        totalSquareMetres: 163,
        urbanSquareMetres: 163,
        ruralSquareMetres: 0
      },
      site: { totalSquareMetres: 0 }
    }

    const rederived = rederivePostInterventionFromBaseline(
      { trees: [kept], template: TEMPLATE, lostHabitats: [], habitatSizes },
      {
        baseline: { trees: [parent('Rural tree')] },
        previousBaseline: { trees: [parent('Urban tree')] }
      }
    )

    expect(rederived.trees[0]).toMatchObject({
      baseline: { type: 'Rural tree' },
      proposed: { type: 'Rural tree' }
    })
    expect(rederived.habitatSizes.trees).toEqual({
      totalSquareMetres: 163,
      urbanSquareMetres: 0,
      ruralSquareMetres: 163
    })
    expect(rederived.habitatSizes.areaHabitats.totalSquareMetres).toBe(163)
    expect(rederived.lostHabitats).toEqual([])
  })

  test('keeps the advance of an encroachment-only change the baseline edit leaves one', () => {
    const rederived = rederivePostInterventionFromBaseline(
      { watercourses: [encroached()], template: TEMPLATE, lostHabitats: [] },
      { baseline: { watercourses: [ditch()] } }
    )

    expect(rederived.watercourses[0].proposed.advanceYears).toBe(10)
  })

  test('nulls the advance once a baseline edit makes it more than an encroachment-only change, so it is re-priced Incomplete', () => {
    const logger = { warn: vi.fn() }

    const rederived = rederivePostInterventionFromBaseline(
      { watercourses: [encroached()], template: TEMPLATE, lostHabitats: [] },
      { baseline: { watercourses: [ditch('Good')] } },
      logger
    )

    expect(rederived.watercourses[0].proposed.advanceYears).toBeNull()
    expect(rederived.watercourses[0].status).toBe('Incomplete')
    expect(rederived.watercourses[0].units).toBeNull()
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('advance nulled')
    )
  })

  test('replaces a stored outcome a baseline type edit makes stale: lost and re-created becomes lost, with no recreation link', () => {
    const stored = {
      template: TEMPLATE,
      watercourses: [encroached()],
      lostHabitats: [
        {
          layer: 'watercourses',
          featureId: 'baseline-r1',
          ref: 'R1',
          type: 'Ditches',
          outcome: 'lostAndRecreated',
          lostSizeMetres: 100,
          recreatedAs: ['pi-r1']
        }
      ]
    }

    const rederived = rederivePostInterventionFromBaseline(stored, {
      baseline: { watercourses: [{ ...ditch(), type: 'Canals' }] },
      previousBaseline: { watercourses: [ditch()] }
    })

    expect(rederived.lostHabitats).toEqual([
      expect.objectContaining({
        featureId: 'baseline-r1',
        type: 'Canals',
        outcome: 'lost',
        recreatedAs: []
      })
    ])
  })

  test('works out the lost habitats again against the edited baseline', () => {
    const rederived = rederivePostInterventionFromBaseline(
      { watercourses: [encroached()], template: TEMPLATE, lostHabitats: [] },
      { baseline: { watercourses: [ditch('Good')] } }
    )

    expect(rederived.lostHabitats).toEqual([
      expect.objectContaining({
        featureId: 'baseline-r1',
        outcome: 'lostAndRecreated',
        lostSizeMetres: 100,
        recreatedAs: ['pi-r1']
      })
    ])
  })

  test('puts the advance back once the baseline edit is undone, so the row is Complete again', () => {
    const edited = rederivePostInterventionFromBaseline(
      { watercourses: [encroached()], template: TEMPLATE, lostHabitats: [] },
      { baseline: { watercourses: [ditch('Good')] } }
    )
    expect(edited.watercourses[0].proposed.advanceYears).toBeNull()

    const undone = rederivePostInterventionFromBaseline(edited, {
      baseline: { watercourses: [ditch()] },
      previousBaseline: { watercourses: [ditch('Good')] }
    })

    expect(undone.watercourses[0].proposed.advanceYears).toBe(10)
    expect(undone.watercourses[0].status).toBe('Complete')
  })

  test('puts back an advance the import nulled, once a baseline edit allows it', () => {
    const nulledOnImport = encroached()
    nulledOnImport.proposed.advanceYears = null

    const rederived = rederivePostInterventionFromBaseline(
      { watercourses: [nulledOnImport], template: TEMPLATE, lostHabitats: [] },
      { baseline: { watercourses: [ditch()] } }
    )

    expect(rederived.watercourses[0].proposed.advanceYears).toBe(10)
  })

  test.each([
    ['no record of its upload', {}],
    [
      'a delay as well, which the import read as no advance',
      uploaded('10', '2')
    ]
  ])('puts back no advance for a row with %s', (_, properties) => {
    const feature = encroached(properties)
    feature.proposed.advanceYears = null

    const rederived = rederivePostInterventionFromBaseline(
      { watercourses: [feature], template: TEMPLATE, lostHabitats: [] },
      { baseline: { watercourses: [ditch()] } }
    )

    expect(rederived.watercourses[0].proposed.advanceYears).toBeNull()
  })

  // BMD-1207 saves a blank advance or delay as 0 on import and changes no
  // project already stored, so a baseline edit leaves either as it finds it.
  test.each([
    ['null, as an upload before BMD-1207 saved it', null],
    ['0, as an upload since BMD-1207 saves it', 0]
  ])(
    'keeps the timing of a row uploaded with blank timing at %s',
    (_, years) => {
      const blank = {
        ...uploaded(null, ' '),
        'Retention Category': 'Created'
      }
      const feature = encroached(blank)
      feature.proposed.advanceYears = years
      feature.proposed.delayYears = years

      const rederived = rederivePostInterventionFromBaseline(
        { watercourses: [feature], template: TEMPLATE, lostHabitats: [] },
        { baseline: { watercourses: [ditch()] } }
      )

      expect(rederived.watercourses[0].proposed).toMatchObject({
        advanceYears: years,
        delayYears: years
      })
    }
  )

  test('gives a template upload saved before lost habitats were recorded both outcomes on its next edit', () => {
    const rederived = rederivePostInterventionFromBaseline(
      { template: TEMPLATE, watercourses: [encroached()] },
      { baseline: { watercourses: [ditch('Good')] } }
    )

    expect(rederived.watercourses[0].proposed.advanceYears).toBeNull()
    expect(rederived.lostHabitats).toEqual([
      expect.objectContaining({ featureId: 'baseline-r1' })
    ])
  })

  test('puts back no advance for a row with no recognised River Type, as the import gives it none', () => {
    const typeless = encroached(uploaded('5'))
    typeless.proposed.type = null
    typeless.proposed.advanceYears = null

    const rederived = rederivePostInterventionFromBaseline(
      { template: TEMPLATE, watercourses: [typeless] },
      { baseline: { watercourses: [ditch()] } }
    )

    expect(rederived.watercourses[0].proposed.advanceYears).toBeNull()
  })

  test('clears the advance label with the advance, when a priced Complete row turns Incomplete', () => {
    const priced = rederivePostInterventionFromBaseline(
      { template: TEMPLATE, watercourses: [encroached()] },
      { baseline: { watercourses: [ditch()] } }
    )
    expect(priced.watercourses[0].status).toBe('Complete')
    expect(priced.watercourses[0].proposed.advanceOrDelay).toEqual(
      expect.stringContaining('10')
    )

    const edited = rederivePostInterventionFromBaseline(priced, {
      baseline: { watercourses: [ditch('Good')] },
      previousBaseline: { watercourses: [ditch()] }
    })

    expect(edited.watercourses[0].status).toBe('Incomplete')
    expect(edited.watercourses[0].proposed.advanceYears).toBeNull()
    expect(edited.watercourses[0].proposed.advanceOrDelay).toBeNull()
  })

  test('leaves a legacy upload, which has no lost habitats, without them', () => {
    const rederived = rederivePostInterventionFromBaseline(
      { watercourses: [encroached()] },
      { baseline: { watercourses: [ditch('Good')] } }
    )

    expect(rederived).not.toHaveProperty('lostHabitats')
    expect(rederived.watercourses[0].proposed.advanceYears).toBe(10)
  })
})

describe('resyncPostInterventionBaselineSide — a renamed baseline ref (BMD-1061)', () => {
  test('keeps a renamed Enhanced area habitat’s ref, and follows the parent it was renamed from, when that parent is edited (BMD-1045)', () => {
    const baselineArea = (ref, condition, featureId = 'baseline-h1') => ({
      featureId,
      ref,
      broadType: 'Grassland',
      type: 'Modified grassland',
      condition,
      strategicSignificance: 'Low',
      sizeSquareMetres: 10000,
      area: 10000
    })
    const side = (condition) => ({
      broadType: 'Grassland',
      type: 'Modified grassland',
      condition,
      strategicSignificance: 'Low',
      sizeSquareMetres: 10000,
      area: 10000
    })
    const enhanced = {
      featureId: 'pi-h1',
      ref: 'H1 renamed',
      referenceEdited: true,
      parentFeatureId: 'baseline-h1',
      retentionCategory: 'Enhanced',
      sizeSquareMetres: 10000,
      area: 10000,
      status: 'Complete',
      units: null,
      baseline: side('Poor'),
      proposed: side('Moderate'),
      properties: {}
    }
    const postIntervention = { habitats: [enhanced], lostHabitats: [] }

    // Another baseline habitat carries the Enhanced area's new ref, before and
    // after the edit, so a join by ref would find the wrong one.
    const decoy = (condition) =>
      baselineArea('H1 renamed', condition, 'baseline-h2')
    resyncPostInterventionBaselineSide(postIntervention, {
      baseline: {
        habitats: [baselineArea('H1', 'Fairly Poor'), decoy('Good')]
      },
      previousBaseline: {
        habitats: [baselineArea('H1', 'Poor'), decoy('Good')]
      }
    })

    const [area] = postIntervention.habitats
    expect(area.ref).toBe('H1 renamed')
    expect(area.parentFeatureId).toBe('baseline-h1')
    expect(area.baseline.condition).toBe('Fairly Poor')
  })

  test('carries the new ref onto the post-intervention row joined to the feature', () => {
    const previousBaseline = { habitats: [baselineHabitat()] }
    const baseline = { habitats: [baselineHabitat({ ref: 'B-A1' })] }
    const postIntervention = { habitats: [postInterventionHabitat()] }

    const changed = resyncPostInterventionBaselineSide(postIntervention, {
      baseline,
      previousBaseline
    })

    expect(changed).toBe(1)
    expect(postIntervention.habitats[0].ref).toBe('B-A1')
  })

  test('renames every row of a split', () => {
    const previousBaseline = { habitats: [baselineHabitat()] }
    const baseline = { habitats: [baselineHabitat({ ref: 'B-A1' })] }
    const postIntervention = {
      habitats: [
        postInterventionHabitat({ featureId: 'pi-1' }),
        postInterventionHabitat({
          featureId: 'pi-2',
          retentionCategory: 'Created'
        })
      ]
    }

    resyncPostInterventionBaselineSide(postIntervention, {
      baseline,
      previousBaseline
    })

    expect(postIntervention.habitats.map((h) => h.ref)).toEqual([
      'B-A1',
      'B-A1'
    ])
  })

  test('renames only the row resolved to the renamed one of two features sharing a ref', () => {
    const previousBaseline = {
      habitats: [
        baselineHabitat({ featureId: 'b-grass' }),
        baselineHabitat({
          featureId: 'b-urban',
          type: 'Allotments',
          broadType: 'Urban'
        })
      ]
    }
    const baseline = {
      habitats: [
        baselineHabitat({ featureId: 'b-grass', ref: 'B-A1' }),
        baselineHabitat({
          featureId: 'b-urban',
          type: 'Allotments',
          broadType: 'Urban'
        })
      ]
    }
    const postIntervention = {
      habitats: [
        postInterventionHabitat({ featureId: 'pi-grass' }),
        postInterventionHabitat({
          featureId: 'pi-urban',
          baseline: { type: 'Allotments', broadType: 'Urban' },
          proposed: { type: 'Allotments', broadType: 'Urban' }
        })
      ]
    }

    resyncPostInterventionBaselineSide(postIntervention, {
      baseline,
      previousBaseline
    })

    expect(postIntervention.habitats.map((h) => h.ref)).toEqual(['B-A1', 'A1'])
  })

  test('keeps the ref of a row that cannot be told apart, and says so', () => {
    const logger = { warn: vi.fn() }
    const previousBaseline = {
      habitats: [
        baselineHabitat({ featureId: 'b-1' }),
        baselineHabitat({ featureId: 'b-2' })
      ]
    }
    const baseline = {
      habitats: [
        baselineHabitat({ featureId: 'b-1', ref: 'B-A1' }),
        baselineHabitat({ featureId: 'b-2' })
      ]
    }
    const postIntervention = { habitats: [postInterventionHabitat()] }

    resyncPostInterventionBaselineSide(
      postIntervention,
      { baseline, previousBaseline },
      logger
    )

    expect(postIntervention.habitats[0].ref).toBe('A1')
    expect(logger.warn).toHaveBeenCalledTimes(1)
  })

  test('renames a hedgerow row with its baseline hedgerow', () => {
    const baselineHedgerow = (ref) => ({
      featureId: 'b-h',
      ref,
      type: 'Native hedgerow',
      condition: 'Good',
      sizeMetres: 1000
    })
    const postIntervention = {
      hedgerows: [makeHedgerow({ featureId: 'pi-h', ref: 'H1' })]
    }

    resyncPostInterventionBaselineSide(postIntervention, {
      baseline: { hedgerows: [baselineHedgerow('B-H1')] },
      previousBaseline: { hedgerows: [baselineHedgerow('H1')] }
    })

    expect(postIntervention.hedgerows[0].ref).toBe('B-H1')
  })
})

test.each(['habitats', 'trees', 'hedgerows', 'watercourses'])(
  'an untouched template Created %s row still follows a baseline reference rename',
  (layer) => {
    const parentFeatureId = 'baseline-1'
    const feature = {
      featureId: 'pi-1',
      ref: 'A1',
      retentionCategory: 'Created',
      parentFeatureId,
      baseline: { condition: 'Poor' },
      proposed: {}
    }
    const previousBaseline = {
      [layer]: [{ featureId: parentFeatureId, ref: 'A1', condition: 'Poor' }]
    }
    const baseline = {
      [layer]: [{ featureId: parentFeatureId, ref: 'A2', condition: 'Good' }]
    }
    resyncPostInterventionBaselineSide(
      { [layer]: [feature] },
      { baseline, previousBaseline }
    )
    expect(feature.ref).toBe('A2')
    expect(feature.baseline.condition).toBe('Good')
    expect(feature.referenceEdited).toBeUndefined()
  }
)

describe('resyncPostInterventionBaselineSide — a BNG Service template upload, by parent (BMD-1086)', () => {
  const TEMPLATE = { name: 'bng-service', version: '1.0' }

  /** A template row that names `parentFeatureId` as its parent. */
  const child = (overrides = {}) => ({
    ...postInterventionHabitat({ featureId: 'pi-h18a', ref: 'H018a' }),
    parentFeatureId: 'baseline-h18',
    ...overrides
  })

  const parent = (overrides = {}) =>
    baselineHabitat({ featureId: 'baseline-h18', ref: 'H018', ...overrides })

  test('re-syncs a row from the parent it names, though their refs differ', () => {
    const postIntervention = { template: TEMPLATE, habitats: [child()] }

    const changed = resyncPostInterventionBaselineSide(postIntervention, {
      baseline: { habitats: [parent({ condition: 'Good' })] },
      previousBaseline: { habitats: [parent()] }
    })

    expect(changed).toBe(1)
    expect(postIntervention.habitats[0].baseline.condition).toBe('Good')
    // Retained, so its proposed copy moves with it.
    expect(postIntervention.habitats[0].proposed.condition).toBe('Good')
  })

  test('takes nothing from a baseline feature that only shares its ref', () => {
    const postIntervention = {
      template: TEMPLATE,
      habitats: [child({ ref: 'H020' })]
    }

    resyncPostInterventionBaselineSide(postIntervention, {
      baseline: {
        habitats: [
          parent(),
          baselineHabitat({
            featureId: 'baseline-h20',
            ref: 'H020',
            condition: 'Good'
          })
        ]
      }
    })

    expect(postIntervention.habitats[0].baseline.condition).toBe('Poor')
  })

  test('leaves a row’s own ref alone when its parent is renamed', () => {
    const postIntervention = { template: TEMPLATE, habitats: [child()] }

    resyncPostInterventionBaselineSide(postIntervention, {
      baseline: { habitats: [parent({ ref: 'H018 renamed' })] },
      previousBaseline: { habitats: [parent()] }
    })

    expect(postIntervention.habitats[0].ref).toBe('H018a')
  })

  test('re-syncs a row that names no parent from nothing, even when a baseline ref matches', () => {
    const unlinked = postInterventionHabitat({
      featureId: 'pi-h30',
      ref: 'H030',
      retentionCategory: 'Created'
    })
    const postIntervention = { template: TEMPLATE, habitats: [unlinked] }
    const logger = { warn: vi.fn() }

    const changed = resyncPostInterventionBaselineSide(
      postIntervention,
      {
        baseline: {
          habitats: [
            baselineHabitat({
              featureId: 'baseline-h30',
              ref: 'H030',
              condition: 'Good'
            })
          ]
        }
      },
      logger
    )

    expect(changed).toBe(0)
    expect(postIntervention.habitats[0].baseline.condition).toBe('Poor')
    expect(logger.warn).not.toHaveBeenCalled()
  })

  test('re-syncs its trees from their parents, not by ref', () => {
    const tree = (overrides) => ({
      featureId: 'tree-t1',
      ref: 'T1',
      type: 'Rural tree',
      broadType: 'Individual trees',
      condition: 'Moderate',
      ...overrides
    })
    const postIntervention = {
      template: TEMPLATE,
      trees: [
        {
          featureId: 'pi-t1',
          ref: 'T1a',
          parentFeatureId: 'tree-t1',
          retentionCategory: 'Retained',
          baseline: tree({ featureId: undefined }),
          proposed: tree({ featureId: undefined })
        },
        {
          featureId: 'pi-t2',
          ref: 'T1',
          retentionCategory: 'Created',
          baseline: tree({ featureId: undefined }),
          proposed: tree({ featureId: undefined })
        }
      ]
    }
    const logger = { warn: vi.fn() }

    const changed = resyncPostInterventionBaselineSide(
      postIntervention,
      {
        baseline: { trees: [tree({ condition: 'Good' })] },
        previousBaseline: { trees: [tree()] }
      },
      logger
    )

    expect(changed).toBe(1)
    expect(postIntervention.trees[0].baseline.condition).toBe('Good')
    expect(postIntervention.trees[1].baseline.condition).toBe('Moderate')
  })

  test('says so when a Retained row’s parent is not in the baseline', () => {
    const postIntervention = { template: TEMPLATE, habitats: [child()] }
    const logger = { warn: vi.fn() }

    resyncPostInterventionBaselineSide(
      postIntervention,
      { baseline: { habitats: [] } },
      logger
    )

    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('the baseline holds no parent for row "H018a"')
    )
  })
})

describe('preserveCreatedParent', () => {
  const baseline = [baselineHabitat({ featureId: 'baseline-a1', ref: 'A1' })]
  const created = (overrides = {}) => ({
    ...postInterventionHabitat({ retentionCategory: 'Created' }),
    ...overrides
  })
  const renamed = (feature) => ({ ...feature, ref: 'A1 renamed' })
  const context = {
    documentKey: 'postIntervention',
    layer: 'habitats',
    baseline
  }

  test('finds a legacy Created area’s parent by its old ref before the rename', () => {
    const existing = created()
    const updated = renamed(existing)

    preserveCreatedParent(existing, updated, context)

    expect(updated).toMatchObject({
      referenceEdited: true,
      parentFeatureId: 'baseline-a1'
    })
  })

  test('gives a BNG Service template Created area that names no parent none, whatever its old ref matched', () => {
    const existing = created()
    const updated = renamed(existing)

    preserveCreatedParent(existing, updated, {
      ...context,
      serviceTemplate: true
    })

    expect(updated.referenceEdited).toBe(true)
    expect(updated).not.toHaveProperty('parentFeatureId')
  })

  test('keeps the parent a BNG Service template Created area names', () => {
    const existing = created({ parentFeatureId: 'baseline-a1' })
    const updated = renamed(existing)

    preserveCreatedParent(existing, updated, {
      ...context,
      serviceTemplate: true
    })

    expect(updated.parentFeatureId).toBe('baseline-a1')
  })

  test('finds a legacy Enhanced tree’s parent by its old ref before the rename', () => {
    const existing = created({ retentionCategory: 'Enhanced' })
    const updated = renamed(existing)

    preserveCreatedParent(existing, updated, { ...context, layer: 'trees' })

    expect(updated).toMatchObject({
      referenceEdited: true,
      parentFeatureId: 'baseline-a1'
    })
  })

  test('finds a legacy Enhanced area habitat’s parent by its old ref before the rename (BMD-1045)', () => {
    const existing = created({ retentionCategory: 'Enhanced' })
    const updated = renamed(existing)

    preserveCreatedParent(existing, updated, context)

    expect(updated).toMatchObject({
      referenceEdited: true,
      parentFeatureId: 'baseline-a1'
    })
  })

  test('finds a legacy Enhanced hedgerow’s parent by its old ref before the rename (BMD-1046)', () => {
    const existing = created({ retentionCategory: 'Enhanced' })
    const updated = renamed(existing)

    // A baseline hedgerow has a length, which an Enhanced one is priced from.
    preserveCreatedParent(existing, updated, {
      ...context,
      layer: 'hedgerows',
      baseline: baseline.map((hedgerow) => ({ ...hedgerow, sizeMetres: 90 }))
    })

    expect(updated).toMatchObject({
      referenceEdited: true,
      parentFeatureId: 'baseline-a1'
    })
  })

  test('records no parent for a renamed Enhanced hedgerow whose only baseline match has no length', () => {
    const existing = created({ retentionCategory: 'Enhanced' })
    const updated = renamed(existing)

    preserveCreatedParent(existing, updated, {
      ...context,
      layer: 'hedgerows'
    })

    expect(updated).toMatchObject({
      referenceEdited: true,
      parentFeatureId: null
    })
  })

  test('leaves an Enhanced watercourse alone, as its own page does not rename it', () => {
    const existing = created({ retentionCategory: 'Enhanced' })
    const updated = renamed(existing)

    preserveCreatedParent(existing, updated, {
      ...context,
      layer: 'watercourses'
    })

    expect(updated).not.toHaveProperty('referenceEdited')
    expect(updated).not.toHaveProperty('parentFeatureId')
  })
})
