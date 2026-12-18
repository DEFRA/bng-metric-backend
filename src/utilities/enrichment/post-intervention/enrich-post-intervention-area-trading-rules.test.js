import { describe, expect, test, vi } from 'vitest'

import { enrichPostInterventionAreaTradingRules } from './enrich-post-intervention-area-trading-rules.js'

const NEUTRAL_GRASSLAND = 'Other neutral grassland' // Grassland, Medium
const MODIFIED_GRASSLAND = 'Modified grassland' // Grassland, Low
const RESERVOIRS = 'Reservoirs' // Lakes, Medium
const ALLOTMENTS = 'Allotments' // Urban, Low
const SEALED_SURFACE = 'Developed land; sealed surface' // Urban, V.Low

/**
 * @param {object} overrides
 * @returns {object} a post-intervention area feature
 */
function piFeature({
  featureId = 'feature-1',
  retentionCategory = 'Created',
  baselineBroad = null,
  baselineType = null,
  proposedBroad = null,
  proposedType = null,
  units = 0
}) {
  return {
    featureId,
    retentionCategory,
    units,
    baseline: { broadType: baselineBroad, type: baselineType },
    proposed: { broadType: proposedBroad, type: proposedType }
  }
}

describe('enrichPostInterventionAreaTradingRules', () => {
  test('nets vertical area habitats as the area habitats they are', () => {
    const postIntervention = {
      habitats: [],
      verticalHabitats: [
        piFeature({
          retentionCategory: 'Enhanced',
          baselineBroad: 'Urban',
          baselineType: 'Facade-bound green wall',
          proposedBroad: 'Urban',
          proposedType: 'Facade-bound green wall',
          units: 0.5
        })
      ]
    }
    const baseline = {
      habitats: [],
      verticalHabitats: [
        { broadType: 'Urban', type: 'Facade-bound green wall', units: 0.2 }
      ]
    }

    enrichPostInterventionAreaTradingRules(postIntervention, baseline)

    expect(postIntervention.tradingRules.areaHabitats.habitatTypes).toEqual([
      expect.objectContaining({
        habitatType: 'Urban - Facade-bound green wall',
        distinctiveness: 'Low',
        netUnitChange: expect.closeTo(0.3, 10)
      })
    ])
  })

  test('nets delivered units against the stored baseline units', () => {
    const postIntervention = {
      habitats: [
        piFeature({
          retentionCategory: 'Retained',
          baselineBroad: 'Lakes',
          baselineType: RESERVOIRS,
          units: 6
        })
      ]
    }
    const baseline = {
      habitats: [{ broadType: 'Lakes', type: RESERVOIRS, units: 10 }]
    }

    enrichPostInterventionAreaTradingRules(postIntervention, baseline)

    expect(postIntervention.tradingRules.areaHabitats.habitatTypes).toEqual([
      {
        habitatType: 'Lakes - Reservoirs',
        broadHabitat: 'Lakes',
        tradingBroadHabitat: 'Lakes',
        distinctiveness: 'Medium',
        netUnitChange: -4
      }
    ])
  })

  test('attributes an Enhanced feature to the proposed habitat, not the baseline', () => {
    const postIntervention = {
      habitats: [
        piFeature({
          retentionCategory: 'Enhanced',
          baselineBroad: 'Grassland',
          baselineType: MODIFIED_GRASSLAND,
          proposedBroad: 'Grassland',
          proposedType: NEUTRAL_GRASSLAND,
          units: 9
        })
      ]
    }
    const baseline = {
      habitats: [{ broadType: 'Grassland', type: MODIFIED_GRASSLAND, units: 4 }]
    }

    enrichPostInterventionAreaTradingRules(postIntervention, baseline)

    const { habitatTypes } = postIntervention.tradingRules.areaHabitats
    expect(habitatTypes).toEqual([
      {
        habitatType: 'Grassland - Modified grassland',
        broadHabitat: 'Grassland',
        tradingBroadHabitat: 'Grassland',
        distinctiveness: 'Low',
        netUnitChange: -4
      },
      {
        habitatType: 'Grassland - Other neutral grassland',
        broadHabitat: 'Grassland',
        tradingBroadHabitat: 'Grassland',
        distinctiveness: 'Medium',
        netUnitChange: 9
      }
    ])
  })

  test('attributes a Retained feature to its baseline habitat', () => {
    const postIntervention = {
      habitats: [
        piFeature({
          retentionCategory: 'Retained',
          baselineBroad: 'Lakes',
          baselineType: RESERVOIRS,
          // A retained parcel's proposed columns can be an "N/A" placeholder.
          proposedBroad: 'Urban',
          proposedType: ALLOTMENTS,
          units: 3
        })
      ]
    }

    enrichPostInterventionAreaTradingRules(postIntervention, {})

    expect(
      postIntervention.tradingRules.areaHabitats.habitatTypes.map(
        (habitat) => habitat.habitatType
      )
    ).toEqual(['Lakes - Reservoirs'])
  })

  test('counts a Lost baseline parcel, which is persisted as Created', () => {
    // The GeoPackage said Lost; the parcel is stored as Created with a new
    // proposed habitat. Its baseline units only exist on the baseline document.
    const postIntervention = {
      habitats: [
        piFeature({
          retentionCategory: 'Created',
          baselineBroad: 'Lakes',
          baselineType: RESERVOIRS,
          proposedBroad: 'Urban',
          proposedType: ALLOTMENTS,
          units: 2
        })
      ]
    }
    const baseline = {
      habitats: [{ broadType: 'Lakes', type: RESERVOIRS, units: 7 }]
    }

    enrichPostInterventionAreaTradingRules(postIntervention, baseline)

    const { areaHabitats } = postIntervention.tradingRules
    expect(areaHabitats.medium.broadHabitats).toEqual([
      { broadHabitat: 'Lakes', netUnitChange: -7 }
    ])
    expect(areaHabitats.low.netUnitChange).toBe(2)
  })

  test('aggregates individual trees alongside habitat parcels', () => {
    const postIntervention = {
      habitats: [
        piFeature({
          proposedBroad: 'Lakes',
          proposedType: RESERVOIRS,
          units: 5
        })
      ],
      trees: [
        piFeature({
          featureId: 'tree-1',
          proposedBroad: 'Individual trees',
          proposedType: 'Urban tree',
          units: 2
        })
      ]
    }

    enrichPostInterventionAreaTradingRules(postIntervention, {})

    expect(
      postIntervention.tradingRules.areaHabitats.medium.broadHabitats
    ).toEqual([
      { broadHabitat: 'Individual trees', netUnitChange: 2 },
      { broadHabitat: 'Lakes', netUnitChange: 5 }
    ])
  })

  test('sums several features of the same habitat type into one entry', () => {
    const postIntervention = {
      habitats: [
        piFeature({
          featureId: 'a',
          proposedBroad: 'Lakes',
          proposedType: RESERVOIRS,
          units: 4
        }),
        piFeature({
          featureId: 'b',
          proposedBroad: 'Lakes',
          proposedType: RESERVOIRS,
          units: 1.5
        })
      ]
    }

    enrichPostInterventionAreaTradingRules(postIntervention, {})

    expect(postIntervention.tradingRules.areaHabitats.habitatTypes).toEqual([
      {
        habitatType: 'Lakes - Reservoirs',
        broadHabitat: 'Lakes',
        tradingBroadHabitat: 'Lakes',
        distinctiveness: 'Medium',
        netUnitChange: 5.5
      }
    ])
  })

  test('accepts a habitat type that already carries its broad-habitat prefix', () => {
    const postIntervention = {
      habitats: [
        piFeature({
          proposedBroad: null,
          proposedType: 'Lakes - Reservoirs',
          units: 3
        })
      ]
    }

    enrichPostInterventionAreaTradingRules(postIntervention, {})

    expect(
      postIntervention.tradingRules.areaHabitats.habitatTypes[0].habitatType
    ).toBe('Lakes - Reservoirs')
  })

  test('skips a feature with no units that is not marked Incomplete', () => {
    const postIntervention = {
      habitats: [
        piFeature({
          proposedBroad: 'Lakes',
          proposedType: RESERVOIRS,
          units: null
        })
      ]
    }

    enrichPostInterventionAreaTradingRules(postIntervention, {})

    expect(postIntervention.tradingRules.areaHabitats.habitatTypes).toEqual([])
    expect(
      postIntervention.tradingRules.areaHabitats.low.cumulativeAvailability
    ).toBe(0)
  })

  test('warns and excludes a habitat type the reference data does not know', () => {
    const logger = { warn: vi.fn() }
    const postIntervention = {
      habitats: [
        piFeature({
          featureId: 'odd-one',
          proposedBroad: 'Lakes',
          proposedType: 'Not a real habitat',
          units: 5
        })
      ]
    }

    enrichPostInterventionAreaTradingRules(postIntervention, {}, logger)

    expect(postIntervention.tradingRules.areaHabitats.habitatTypes).toEqual([])
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('odd-one'))
  })

  test('excludes Very Low habitats, which hold no units to trade', () => {
    const postIntervention = {
      habitats: [
        piFeature({
          proposedBroad: 'Urban',
          proposedType: SEALED_SURFACE,
          units: 0
        })
      ]
    }

    enrichPostInterventionAreaTradingRules(postIntervention, {})

    expect(postIntervention.tradingRules.areaHabitats.habitatTypes).toEqual([])
  })

  test('preserves trading-rules figures already written by another module', () => {
    const postIntervention = {
      habitats: [],
      tradingRules: { watercourses: { low: { netChange: 1 } } }
    }

    enrichPostInterventionAreaTradingRules(postIntervention, {})

    expect(postIntervention.tradingRules.watercourses).toEqual({
      low: { netChange: 1 }
    })
    expect(postIntervention.tradingRules.areaHabitats).toBeDefined()
  })

  test('writes zeroed figures for a project with no area habitats', () => {
    const postIntervention = { hedgerows: [{ units: 4 }] }

    enrichPostInterventionAreaTradingRules(postIntervention, {})

    expect(postIntervention.tradingRules.areaHabitats).toEqual({
      habitatTypes: [],
      medium: { broadHabitats: [], surplus: 0, deficit: 0 },
      low: { netUnitChange: 0, cumulativeAvailability: 0 }
    })
  })
})

// A GeoPackage is validated on upload, but a feature can still reach here with
// a missing sub-object — an Incomplete row, a partially applied edit, or a
// document written before a field existed. None of it should throw, and none of
// it should quietly attribute units to the wrong habitat.
describe('enrichPostInterventionAreaTradingRules — incomplete features', () => {
  test('skips a Retained feature that carries no baseline habitat', () => {
    const postIntervention = {
      habitats: [
        { featureId: 'no-baseline', retentionCategory: 'Retained', units: 5 }
      ]
    }

    enrichPostInterventionAreaTradingRules(postIntervention)

    expect(postIntervention.tradingRules.areaHabitats.habitatTypes).toEqual([])
  })

  test('skips a Created feature that carries no proposed habitat', () => {
    const postIntervention = {
      habitats: [
        { featureId: 'no-proposed', retentionCategory: 'Created', units: 5 }
      ]
    }

    enrichPostInterventionAreaTradingRules(postIntervention)

    expect(postIntervention.tradingRules.areaHabitats.habitatTypes).toEqual([])
  })

  test('warns without an id or a type when the feature carries neither', () => {
    // The warning is the only record that units were dropped, so it has to
    // survive a feature with nothing useful to name it by.
    const logger = { warn: vi.fn() }

    enrichPostInterventionAreaTradingRules(
      { habitats: [{ retentionCategory: 'Created', units: 5 }] },
      {},
      logger
    )

    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('featureId unknown')
    )
  })

  test('skips a null entry in the baseline habitats', () => {
    const postIntervention = { habitats: [] }

    expect(() =>
      enrichPostInterventionAreaTradingRules(postIntervention, {
        habitats: [null]
      })
    ).not.toThrow()
    expect(postIntervention.tradingRules.areaHabitats.habitatTypes).toEqual([])
  })
})

/** A structure JSON.stringify throws on. */
function circular() {
  const node = { name: 'Reservoirs' }
  node.self = node
  return node
}

describe('enrichPostInterventionAreaTradingRules — the warning message', () => {
  const warningFor = (type) => {
    const logger = { warn: vi.fn() }
    enrichPostInterventionAreaTradingRules(
      {
        habitats: [
          {
            featureId: 'f1',
            retentionCategory: 'Created',
            units: 5,
            proposed: { broadType: 'Lakes', type }
          }
        ]
      },
      {},
      logger
    )
    return logger.warn.mock.calls[0][0]
  }

  test('names an unrecognised habitat type plainly', () => {
    expect(warningFor('Not a real habitat')).toContain(
      "habitat type 'Not a real habitat'"
    )
  })

  test('does not log a non-string type as [object Object]', () => {
    // The value is whatever the GeoPackage carried. An operator reading this
    // warning needs to see what was actually in the file.
    const warning = warningFor({ name: 'Reservoirs' })

    expect(warning).not.toContain('[object Object]')
    expect(warning).toContain('{"name":"Reservoirs"}')
  })

  test.each([
    ['a number', 42, "habitat type '42'"],
    ['a boolean', true, "habitat type 'true'"],
    ['a bigint a large integer column can produce', 10n, "habitat type '10'"],
    ['an array', ['Reservoirs'], 'habitat type \'["Reservoirs"]\''],
    ['null', null, "habitat type ''"],
    [
      'a function, which JSON has no representation of',
      () => {},
      "habitat type ''"
    ],
    [
      'a circular structure JSON cannot serialise',
      circular(),
      "habitat type ''"
    ]
  ])('names %s without throwing', (_label, type, expected) => {
    // A log line must never be the thing that fails the upload, whatever the
    // column held.
    expect(warningFor(type)).toContain(expected)
  })
})

// BMD-1263. An Incomplete area habitat with a habitat type is listed like a
// Complete one, so the area trading summary shows its distinctiveness group;
// one with no habitat type is ignored. Until BMD-1263 an Incomplete habitat
// was left out, whatever it had.
describe('enrichPostInterventionAreaTradingRules — Incomplete habitats (BMD-1263)', () => {
  const INCOMPLETE = 'Incomplete'

  test('lists a type whose only habitat is Incomplete, with its saved units (AC1)', () => {
    const postIntervention = {
      habitats: [
        {
          ...piFeature({
            proposedBroad: 'Urban',
            proposedType: ALLOTMENTS,
            units: 0.75
          }),
          status: INCOMPLETE
        }
      ]
    }

    enrichPostInterventionAreaTradingRules(postIntervention, {})

    expect(postIntervention.tradingRules.areaHabitats.habitatTypes).toEqual([
      expect.objectContaining({
        habitatType: `Urban - ${ALLOTMENTS}`,
        distinctiveness: 'Low',
        netUnitChange: 0.75
      })
    ])
  })

  test('lists an Incomplete habitat with no saved units at 0 (AC1)', () => {
    const postIntervention = {
      habitats: [
        {
          ...piFeature({
            proposedBroad: 'Lakes',
            proposedType: RESERVOIRS,
            units: null
          }),
          status: INCOMPLETE
        }
      ]
    }

    enrichPostInterventionAreaTradingRules(postIntervention, {})

    expect(postIntervention.tradingRules.areaHabitats.habitatTypes).toEqual([
      expect.objectContaining({
        habitatType: `Lakes - ${RESERVOIRS}`,
        distinctiveness: 'Medium',
        netUnitChange: 0
      })
    ])
  })

  test('adds Complete and Incomplete habitats of one type together, on both sides (AC2)', () => {
    const postIntervention = {
      habitats: [
        piFeature({
          retentionCategory: 'Retained',
          baselineBroad: 'Grassland',
          baselineType: MODIFIED_GRASSLAND,
          units: 4
        }),
        {
          ...piFeature({
            featureId: 'feature-2',
            proposedBroad: 'Grassland',
            proposedType: MODIFIED_GRASSLAND,
            units: 1.5
          }),
          status: INCOMPLETE
        }
      ]
    }
    const baseline = {
      habitats: [
        { broadType: 'Grassland', type: MODIFIED_GRASSLAND, units: 4 },
        {
          broadType: 'Grassland',
          type: MODIFIED_GRASSLAND,
          units: 2,
          status: INCOMPLETE
        }
      ]
    }

    enrichPostInterventionAreaTradingRules(postIntervention, baseline)

    const { habitatTypes, low } = postIntervention.tradingRules.areaHabitats
    expect(habitatTypes).toEqual([
      expect.objectContaining({
        habitatType: `Grassland - ${MODIFIED_GRASSLAND}`,
        // Delivered 4 + 1.5, against a baseline of 4 + 2.
        netUnitChange: -0.5
      })
    ])
    expect(low.netUnitChange).toBe(-0.5)
  })

  test('counts an Incomplete individual tree with the area habitats', () => {
    const postIntervention = {
      habitats: [],
      trees: [
        {
          ...piFeature({
            proposedBroad: 'Individual trees',
            proposedType: 'Urban tree',
            units: 0.2
          }),
          status: INCOMPLETE
        }
      ]
    }

    enrichPostInterventionAreaTradingRules(postIntervention, {})

    expect(postIntervention.tradingRules.areaHabitats.habitatTypes).toEqual([
      expect.objectContaining({
        habitatType: 'Individual trees - Urban tree',
        netUnitChange: 0.2
      })
    ])
  })

  test('ignores an Incomplete habitat with no habitat type, with no warning (AC4)', () => {
    const logger = { warn: vi.fn() }
    const postIntervention = {
      habitats: [
        piFeature({
          proposedBroad: 'Urban',
          proposedType: ALLOTMENTS,
          units: 1
        }),
        {
          ...piFeature({
            featureId: 'feature-2',
            proposedBroad: 'Grassland',
            units: null
          }),
          status: INCOMPLETE
        }
      ]
    }

    enrichPostInterventionAreaTradingRules(postIntervention, {}, logger)

    expect(
      postIntervention.tradingRules.areaHabitats.habitatTypes.map(
        ({ habitatType }) => habitatType
      )
    ).toEqual([`Urban - ${ALLOTMENTS}`])
    expect(logger.warn).not.toHaveBeenCalled()
  })

  // A habitat type with no broad habitat is half a type: the row is
  // Incomplete for want of the other half, not a type the reference data lacks.
  test('ignores an Incomplete habitat with a habitat type and no broad habitat, with no warning (AC4)', () => {
    const logger = { warn: vi.fn() }
    const postIntervention = {
      habitats: [
        {
          ...piFeature({ proposedType: MODIFIED_GRASSLAND, units: null }),
          status: INCOMPLETE
        }
      ]
    }

    enrichPostInterventionAreaTradingRules(postIntervention, {}, logger)

    expect(postIntervention.tradingRules.areaHabitats.habitatTypes).toEqual([])
    expect(logger.warn).not.toHaveBeenCalled()
  })
})
