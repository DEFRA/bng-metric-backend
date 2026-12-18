import { describe, expect, it, vi } from 'vitest'

import { enrichPostInterventionWatercourseTradingRules } from './enrich-post-intervention-watercourse-trading-rules.js'

// Build a post-intervention watercourse carrying only the fields the
// trading-rules aggregation reads: retention category, baseline/proposed type
// and the already-calculated units.
function piWatercourse({
  retentionCategory,
  baselineType = null,
  proposedType = null,
  units
}) {
  return {
    retentionCategory,
    units,
    baseline: { type: baselineType },
    proposed: { type: proposedType }
  }
}

function baselineWatercourse(type, units) {
  return { type, units }
}

// The BMD-995 worked example (2 dp). Baseline units per type from C-1 col R;
// delivered units split across retained (C-1 col W), enhanced (C-3 col AM) and
// created (C-2 col Z), attributed to the habitat each delivers into.
function workedExampleDocument() {
  return {
    watercourses: [
      // Ditches (Medium): retained 15.52 + enhanced 14.66 + created 10.87
      piWatercourse({
        retentionCategory: 'Retained',
        baselineType: 'Ditches',
        proposedType: 'Ditches',
        units: 15.52
      }),
      piWatercourse({
        retentionCategory: 'Enhanced',
        baselineType: 'Canals',
        proposedType: 'Ditches',
        units: 14.66
      }),
      piWatercourse({
        retentionCategory: 'Created',
        proposedType: 'Ditches',
        units: 10.87
      }),
      // Canals (Medium): retained 9.60 + enhanced 9.08
      piWatercourse({
        retentionCategory: 'Retained',
        baselineType: 'Canals',
        proposedType: 'Canals',
        units: 9.6
      }),
      piWatercourse({
        retentionCategory: 'Enhanced',
        baselineType: 'Ditches',
        proposedType: 'Canals',
        units: 9.08
      }),
      // Culvert (Low): retained 0.95
      piWatercourse({
        retentionCategory: 'Retained',
        baselineType: 'Culvert',
        proposedType: 'Culvert',
        units: 0.95
      })
    ]
  }
}

const WORKED_EXAMPLE_BASELINE = [
  baselineWatercourse('Ditches', 28.13),
  baselineWatercourse('Canals', 24.86),
  baselineWatercourse('Culvert', 22.44)
]

describe('enrichPostInterventionWatercourseTradingRules', () => {
  it('writes the worked-example watercourse trading rules onto the document', () => {
    const doc = workedExampleDocument()

    enrichPostInterventionWatercourseTradingRules(doc, WORKED_EXAMPLE_BASELINE)

    expect(doc.tradingRules.watercourses).toEqual({
      habitats: [
        {
          habitatType: 'Canals',
          distinctiveness: 'Medium',
          netUnitChange: -6.18
        },
        {
          habitatType: 'Culvert',
          distinctiveness: 'Low',
          netUnitChange: -21.49
        },
        {
          habitatType: 'Ditches',
          distinctiveness: 'Medium',
          netUnitChange: 12.92
        }
      ],
      medium: { surplus: 12.92, deficit: -6.18 },
      low: { netUnitChange: -21.49, cumulativeAvailability: -8.57 }
    })
  })

  it('attributes retained units to the baseline type even when proposed is an N/A placeholder', () => {
    const doc = {
      watercourses: [
        piWatercourse({
          retentionCategory: 'Retained',
          baselineType: 'Ditches',
          proposedType: 'N/A',
          units: 5
        })
      ]
    }

    enrichPostInterventionWatercourseTradingRules(doc, [
      baselineWatercourse('Ditches', 2)
    ])

    expect(doc.tradingRules.watercourses.habitats).toEqual([
      { habitatType: 'Ditches', distinctiveness: 'Medium', netUnitChange: 3 }
    ])
  })

  it('skips features whose units are not yet calculated (null)', () => {
    const doc = {
      watercourses: [
        piWatercourse({
          retentionCategory: 'Created',
          proposedType: 'Ditches',
          units: null
        })
      ]
    }

    enrichPostInterventionWatercourseTradingRules(doc, [])

    expect(doc.tradingRules.watercourses.habitats).toEqual([])
    expect(doc.tradingRules.watercourses.medium).toEqual({
      surplus: 0,
      deficit: 0
    })
  })

  it('produces zeroed aggregates when there are no watercourses on either side', () => {
    const doc = {}

    enrichPostInterventionWatercourseTradingRules(doc, [])

    expect(doc.tradingRules.watercourses).toEqual({
      habitats: [],
      medium: { surplus: 0, deficit: 0 },
      low: { netUnitChange: 0, cumulativeAvailability: 0 }
    })
  })

  it('warns and excludes a watercourse type the reference data does not know', () => {
    const logger = { warn: vi.fn() }
    const doc = {
      watercourses: [
        piWatercourse({
          retentionCategory: 'Created',
          proposedType: 'Not a watercourse',
          units: 5
        })
      ]
    }

    enrichPostInterventionWatercourseTradingRules(doc, [], logger)

    expect(doc.tradingRules.watercourses.habitats).toEqual([])
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('Not a watercourse')
    )
  })

  it('preserves any sibling trading-rules modules already on the document', () => {
    const doc = { tradingRules: { hedgerows: { placeholder: true } } }

    enrichPostInterventionWatercourseTradingRules(doc, [])

    expect(doc.tradingRules.hedgerows).toEqual({ placeholder: true })
    expect(doc.tradingRules.watercourses).toBeDefined()
  })
})

// BMD-1263. The watercourses trading summary shows a distinctiveness group
// only where these figures list a watercourse type of it, so what is listed
// here decides what a customer sees. An Incomplete watercourse with a habitat
// type is listed like a Complete one, with the units saved against it; one
// with no habitat type cannot be put in a group, and is ignored.
describe('enrichPostInterventionWatercourseTradingRules — Incomplete watercourses (BMD-1263)', () => {
  const INCOMPLETE = 'Incomplete'

  it('lists a type whose only watercourse is Incomplete, with its saved units (AC1)', () => {
    const doc = {
      watercourses: [
        {
          ...piWatercourse({
            retentionCategory: 'Created',
            proposedType: 'Ditches',
            units: 0.52
          }),
          status: INCOMPLETE
        }
      ]
    }

    enrichPostInterventionWatercourseTradingRules(doc, [])

    expect(doc.tradingRules.watercourses.habitats).toEqual([
      expect.objectContaining({
        habitatType: 'Ditches',
        distinctiveness: 'Medium',
        netUnitChange: 0.52
      })
    ])
  })

  it('lists an Incomplete watercourse with no saved units at 0 (AC1)', () => {
    const doc = {
      watercourses: [
        {
          ...piWatercourse({
            retentionCategory: 'Created',
            proposedType: 'Culvert',
            units: null
          }),
          status: INCOMPLETE
        }
      ]
    }

    enrichPostInterventionWatercourseTradingRules(doc, [])

    expect(doc.tradingRules.watercourses.habitats).toEqual([
      expect.objectContaining({
        habitatType: 'Culvert',
        distinctiveness: 'Low',
        netUnitChange: 0
      })
    ])
  })

  it('adds Complete and Incomplete watercourses of one type together, on both sides (AC2)', () => {
    const doc = {
      watercourses: [
        piWatercourse({
          retentionCategory: 'Retained',
          baselineType: 'Ditches',
          units: 4
        }),
        {
          ...piWatercourse({
            retentionCategory: 'Created',
            proposedType: 'Ditches',
            units: 1.5
          }),
          status: INCOMPLETE
        }
      ]
    }
    const baseline = [
      baselineWatercourse('Ditches', 4),
      { ...baselineWatercourse('Ditches', 2), status: INCOMPLETE }
    ]

    enrichPostInterventionWatercourseTradingRules(doc, baseline)

    const { habitats, medium } = doc.tradingRules.watercourses
    expect(habitats).toEqual([
      expect.objectContaining({
        habitatType: 'Ditches',
        // Delivered 4 + 1.5, against a baseline of 4 + 2.
        netUnitChange: -0.5
      })
    ])
    expect(medium.deficit).toBe(-0.5)
  })

  it.each([
    ['null', null],
    ['an empty string', ''],
    ['spaces', '  '],
    ['N/A, which the status rules read as not answered', 'N/A']
  ])(
    'ignores an Incomplete watercourse whose habitat type is %s, with no warning (AC4)',
    (_, proposedType) => {
      const logger = { warn: vi.fn() }
      const doc = {
        watercourses: [
          {
            ...piWatercourse({
              retentionCategory: 'Created',
              proposedType,
              units: 3
            }),
            status: INCOMPLETE
          }
        ]
      }

      enrichPostInterventionWatercourseTradingRules(doc, [], logger)

      expect(doc.tradingRules.watercourses.habitats).toEqual([])
      expect(logger.warn).not.toHaveBeenCalled()
    }
  )

  it('lists a group on its Complete watercourse alone when another type has none selected (AC4)', () => {
    const doc = {
      watercourses: [
        piWatercourse({
          retentionCategory: 'Created',
          proposedType: 'Culvert',
          units: 1
        }),
        {
          ...piWatercourse({ retentionCategory: 'Created', units: null }),
          status: INCOMPLETE
        }
      ]
    }

    enrichPostInterventionWatercourseTradingRules(doc, [])

    expect(
      doc.tradingRules.watercourses.habitats.map(
        ({ habitatType }) => habitatType
      )
    ).toEqual(['Culvert'])
  })

  it('still leaves out a Complete watercourse whose units are not a number', () => {
    const doc = {
      watercourses: [
        piWatercourse({
          retentionCategory: 'Created',
          proposedType: 'Ditches',
          units: null
        })
      ]
    }

    enrichPostInterventionWatercourseTradingRules(doc, [])

    expect(doc.tradingRules.watercourses.habitats).toEqual([])
  })

  // A type that is selected but not in the reference data is a data fault,
  // not an unfinished row, so it is warned about whatever the row's status.
  it('leaves out an Incomplete watercourse whose type is not in the reference data, with a warning', () => {
    const logger = { warn: vi.fn() }
    const doc = {
      watercourses: [
        {
          ...piWatercourse({
            retentionCategory: 'Created',
            proposedType: 'Moat',
            units: 0
          }),
          status: INCOMPLETE
        }
      ]
    }

    enrichPostInterventionWatercourseTradingRules(doc, [], logger)

    expect(doc.tradingRules.watercourses.habitats).toEqual([])
    expect(logger.warn).toHaveBeenCalledTimes(1)
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining(
        "habitat type 'Moat' is not in the reference data"
      )
    )
  })
})
