import { describe, expect, it, vi } from 'vitest'

import {
  LOST_OUTCOME,
  applyLineageOutcomes,
  baselineHabitatOutcomes,
  lostBaselineHabitats,
  nullDisallowedWatercourseAdvance
} from './lineage-outcomes.js'

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

const DITCH = {
  type: 'Ditches',
  condition: 'Moderate',
  watercourseEncroachment: 'No Encroachment',
  riparianEncroachment: 'No Encroachment/No Encroachment'
}

function parcel(n, sizeSquareMetres = 1000) {
  return {
    featureId: id(n),
    ref: `H00${n}`,
    type: 'Other neutral grassland',
    broadType: 'Grassland',
    condition: 'Moderate',
    sizeSquareMetres
  }
}

const line = (n, sizeMetres, overrides = {}) => ({
  featureId: id(n),
  ref: `L00${n}`,
  type: 'Native hedgerow',
  condition: 'Good',
  sizeMetres,
  ...overrides
})

/** A post-intervention feature linked to `parent`. */
function child(n, parent, retentionCategory, size, proposed = {}) {
  const sizeField =
    'sizeSquareMetres' in parent ? 'sizeSquareMetres' : 'sizeMetres'
  return {
    featureId: id(100 + n),
    parentFeatureId: parent.featureId,
    retentionCategory,
    [sizeField]: size,
    proposed: { type: parent.type, condition: parent.condition, ...proposed }
  }
}

describe('lostBaselineHabitats', () => {
  it('records nothing for a parent its Retained and Enhanced children keep whole', () => {
    const area = parcel(1)
    const hedge = line(2, 100)

    expect(
      lostBaselineHabitats(
        {
          habitats: [
            child(1, area, 'Retained', 600),
            child(2, area, 'Enhanced', 400)
          ],
          hedgerows: [child(3, hedge, 'Retained', 100)]
        },
        { habitats: [area], hedgerows: [hedge] }
      )
    ).toEqual([])
  })

  it('records a parent no post-intervention habitat names as removed, in full', () => {
    const ditch = line(1, 120, { ref: 'R001', type: 'Ditches' })

    expect(lostBaselineHabitats({}, { watercourses: [ditch] })).toEqual([
      {
        layer: 'watercourses',
        featureId: ditch.featureId,
        ref: 'R001',
        type: 'Ditches',
        outcome: LOST_OUTCOME.removed,
        lostSizeMetres: 120,
        recreatedAs: []
      }
    ])
  })

  it('records a parent with a Created child of its own type as lost and re-created, less what is retained', () => {
    const hedge = line(1, 100)
    const worse = child(2, hedge, 'Created', 40, { condition: 'Poor' })

    expect(
      lostBaselineHabitats(
        { hedgerows: [child(1, hedge, 'Retained', 60), worse] },
        { hedgerows: [hedge] }
      )
    ).toEqual([
      expect.objectContaining({
        outcome: LOST_OUTCOME.lostAndRecreated,
        lostSizeMetres: 40,
        recreatedAs: [worse.featureId]
      })
    ])
  })

  it('finds a Created child of its parent’s type re-creating it whichever form each names it in', () => {
    const area = {
      ...parcel(1),
      type: 'Grassland - Other neutral grassland'
    }

    const [lost] = lostBaselineHabitats(
      {
        habitats: [
          child(1, area, 'Created', 1000, {
            type: 'Other neutral grassland',
            broadType: 'Grassland'
          })
        ]
      },
      { habitats: [area] }
    )

    expect(lost).toEqual(
      expect.objectContaining({
        outcome: LOST_OUTCOME.lostAndRecreated,
        recreatedAs: [id(101)]
      })
    )
  })

  it('records built-over ground, Created in another type, as lost in full, not re-created', () => {
    const area = parcel(1, 2500)

    expect(
      lostBaselineHabitats(
        {
          habitats: [
            child(1, area, 'Created', 2500, {
              type: 'Developed land; sealed surface'
            })
          ]
        },
        { habitats: [area] }
      )
    ).toEqual([
      {
        layer: 'habitats',
        featureId: area.featureId,
        ref: 'H001',
        type: 'Other neutral grassland',
        outcome: LOST_OUTCOME.lost,
        lostSizeSquareMetres: 2500,
        recreatedAs: []
      }
    ])
  })

  it('does not count a Created child’s size as retained', () => {
    const hedge = line(1, 100)

    const [lost] = lostBaselineHabitats(
      {
        hedgerows: [
          child(1, hedge, 'Created', 100, {
            type: 'Species-rich native hedgerow'
          })
        ]
      },
      { hedgerows: [hedge] }
    )

    expect(lost.lostSizeMetres).toBe(100)
  })

  it('records part of a parent lost where its children keep less than it', () => {
    const area = parcel(1, 1000)

    const [lost] = lostBaselineHabitats(
      { habitats: [child(1, area, 'Retained', 700)] },
      { habitats: [area] }
    )

    expect(lost).toEqual(
      expect.objectContaining({
        outcome: LOST_OUTCOME.lost,
        lostSizeSquareMetres: 300
      })
    )
  })

  it('records no loss for a sliver below the smallest parcel, but does above it', () => {
    const area = parcel(1, 1000)
    const lostFrom = (retained) =>
      lostBaselineHabitats(
        { habitats: [child(1, area, 'Retained', retained)] },
        { habitats: [area] }
      )

    expect(lostFrom(999.5)).toEqual([])
    expect(lostFrom(998)).toEqual([
      expect.objectContaining({ lostSizeSquareMetres: 2 })
    ])
  })

  it('records no loss for an Enhanced watercourse longer than its parent', () => {
    const ditch = line(1, 100, DITCH)

    expect(
      lostBaselineHabitats(
        { watercourses: [child(1, ditch, 'Enhanced', 130)] },
        { watercourses: [ditch] }
      )
    ).toEqual([])
  })

  // BMD-1212: a re-meandered channel records no loss of length, whole or
  // split into a Retained and an Enhanced part (User Guide, section 7).
  it('records no loss for a watercourse re-meandered in part, its Retained and Enhanced parts longer together than their parent', () => {
    const ditch = line(1, 100, DITCH)

    expect(
      lostBaselineHabitats(
        {
          watercourses: [
            child(1, ditch, 'Retained', 40),
            child(2, ditch, 'Enhanced', 90, { condition: 'Good' })
          ]
        },
        { watercourses: [ditch] }
      )
    ).toEqual([])
  })

  it('records the rest as lost for an Enhanced watercourse shorter than its parent', () => {
    const ditch = line(1, 100, { ...DITCH, ref: 'R001' })

    expect(
      lostBaselineHabitats(
        {
          watercourses: [child(1, ditch, 'Enhanced', 80, { condition: 'Good' })]
        },
        { watercourses: [ditch] }
      )
    ).toEqual([
      expect.objectContaining({
        layer: 'watercourses',
        ref: 'R001',
        lostSizeMetres: 20
      })
    ])
  })
})

describe('lostBaselineHabitats — vertical area habitats', () => {
  const wall = (n, sizeSquareMetres) => ({
    featureId: id(n),
    ref: `V00${n}`,
    type: 'Facade-bound green wall',
    broadType: 'Urban',
    condition: 'Moderate',
    sizeSquareMetres
  })

  it('records a demolished structure, which no post-intervention row names, as removed in full', () => {
    const demolished = wall(1, 40)

    expect(
      lostBaselineHabitats({}, { verticalHabitats: [demolished] })
    ).toEqual([
      {
        layer: 'verticalHabitats',
        featureId: demolished.featureId,
        ref: 'V001',
        type: 'Facade-bound green wall',
        outcome: LOST_OUTCOME.removed,
        lostSizeSquareMetres: 40,
        recreatedAs: []
      }
    ])
  })

  it('records the face area its kept rows do not cover as lost', () => {
    const kept = wall(1, 40)

    expect(
      lostBaselineHabitats(
        { verticalHabitats: [child(1, kept, 'Retained', 25)] },
        { verticalHabitats: [kept] }
      )
    ).toEqual([
      expect.objectContaining({
        layer: 'verticalHabitats',
        outcome: LOST_OUTCOME.lost,
        lostSizeSquareMetres: 15
      })
    ])
  })
})

describe('lostBaselineHabitats — individual trees', () => {
  /** A baseline tree point: one Medium tree (163 m²). */
  const tree = (n) => ({
    featureId: id(n),
    ref: `T00${n}`,
    type: 'Urban tree',
    broadType: 'Individual trees',
    treeSize: 'Medium',
    condition: 'Moderate',
    sizeSquareMetres: 163
  })
  const kept = (n, parent, retentionCategory) =>
    child(n, parent, retentionCategory, 163)

  it('records a felled tree, which no post-intervention point names, as one tree removed in full', () => {
    expect(lostBaselineHabitats({ trees: [] }, { trees: [tree(1)] })).toEqual([
      {
        layer: 'trees',
        featureId: id(1),
        ref: 'T001',
        type: 'Urban tree',
        outcome: LOST_OUTCOME.removed,
        lostSizeSquareMetres: 163,
        lostTreeCount: 1,
        recreatedAs: []
      }
    ])
  })

  it.each(['Retained', 'Enhanced'])(
    'records nothing for a tree its %s point keeps, whatever is planted besides',
    (retentionCategory) => {
      const parent = tree(1)
      const planted = {
        ...kept(2, parent, 'Created'),
        properties: { Category: 'Newly Planted' }
      }

      expect(
        lostBaselineHabitats(
          { trees: [kept(1, parent, retentionCategory), planted] },
          { trees: [parent] }
        )
      ).toEqual([])
    }
  )

  it('keeps or loses a tree with no recognised size class as one tree, by whether a point keeps it', () => {
    const parent = { ...tree(1), treeSize: null, sizeSquareMetres: null }
    const retained = { ...kept(1, parent, 'Retained'), sizeSquareMetres: null }

    expect(
      lostBaselineHabitats({ trees: [retained] }, { trees: [parent] })
    ).toEqual([])
    expect(lostBaselineHabitats({ trees: [] }, { trees: [parent] })).toEqual([
      expect.objectContaining({
        layer: 'trees',
        outcome: LOST_OUTCOME.removed,
        lostSizeSquareMetres: 0,
        lostTreeCount: 1
      })
    ])
  })

  // A Created tree in its parent's Urban or Rural setting re-creates it,
  // whether it is the same tree in a worse condition or one planted in its
  // place, as a Created habitat of its parent's type does on any layer.
  it.each([
    ['planted in its place', 'Newly Planted', 'Moderate'],
    ['whose condition gets worse', 'Existing', 'Poor']
  ])(
    'records a tree replaced by a Created tree %s, in its setting, as lost and re-created',
    (_, category, condition) => {
      const parent = tree(1)
      const created = {
        ...kept(1, parent, 'Created'),
        properties: { Category: category },
        proposed: {
          type: 'Urban tree',
          broadType: 'Individual trees',
          condition
        }
      }

      expect(
        lostBaselineHabitats({ trees: [created] }, { trees: [parent] })
      ).toEqual([
        {
          layer: 'trees',
          featureId: id(1),
          ref: 'T001',
          type: 'Urban tree',
          outcome: LOST_OUTCOME.lostAndRecreated,
          lostSizeSquareMetres: 163,
          lostTreeCount: 1,
          recreatedAs: [created.featureId]
        }
      ])
    }
  )

  it('records a tree replaced by a Created tree in the other setting as lost, not re-created', () => {
    const parent = tree(1)
    const created = {
      ...kept(1, parent, 'Created'),
      properties: { Category: 'Existing' },
      proposed: {
        type: 'Rural tree',
        broadType: 'Individual trees',
        condition: 'Poor'
      }
    }

    const [lost] = lostBaselineHabitats(
      { trees: [created] },
      { trees: [parent] }
    )

    expect(lost).toMatchObject({
      outcome: LOST_OUTCOME.lost,
      lostTreeCount: 1,
      recreatedAs: []
    })
  })
})

describe('nullDisallowedWatercourseAdvance', () => {
  const ditch = line(1, 100, DITCH)

  function created(proposed, sizeMetres = 100) {
    return child(1, ditch, 'Created', sizeMetres, { ...DITCH, ...proposed })
  }

  it.each([
    ['a lower condition', { condition: 'Poor', advanceYears: 10 }],
    ['a shorter length', { advanceYears: 30 }, 60],
    [
      'more encroachment and a lower condition',
      { condition: 'Poor', watercourseEncroachment: 'Major', advanceYears: 15 }
    ],
    ['another River Type', { type: 'Canals', advanceYears: 10 }]
  ])(
    'nulls 10 or more years in advance on a Created watercourse with %s',
    (_, proposed, sizeMetres) => {
      const feature = created(proposed, sizeMetres)
      const document = { watercourses: [feature] }

      expect(
        nullDisallowedWatercourseAdvance(document, { watercourses: [ditch] })
      ).toEqual([feature])
      expect(feature.proposed.advanceYears).toBeNull()
    }
  )

  it.each([
    [
      'an encroachment-only change',
      { watercourseEncroachment: 'Major', advanceYears: 30 }
    ],
    ['an advance under 10 years', { condition: 'Poor', advanceYears: 9 }],
    ['no advance', { condition: 'Poor', advanceYears: null }]
  ])('keeps the advance on %s', (_, proposed) => {
    const feature = created(proposed)

    expect(
      nullDisallowedWatercourseAdvance(
        { watercourses: [feature] },
        { watercourses: [ditch] }
      )
    ).toEqual([])
    expect(feature.proposed.advanceYears).toBe(proposed.advanceYears)
  })

  it('keeps the advance on an encroachment-only change drawn in pieces: together they are its length', () => {
    const encroached = { ...DITCH, watercourseEncroachment: 'Major' }
    const pieces = [
      child(1, ditch, 'Created', 50, { ...encroached, advanceYears: 10 }),
      child(2, ditch, 'Created', 50, { ...encroached, advanceYears: 10 })
    ]

    expect(
      nullDisallowedWatercourseAdvance(
        { watercourses: pieces },
        { watercourses: [ditch] }
      )
    ).toEqual([])
    expect(pieces.map((piece) => piece.proposed.advanceYears)).toEqual([10, 10])
  })

  it('nulls the advance on pieces shorter than their parent together', () => {
    const encroached = { ...DITCH, watercourseEncroachment: 'Major' }
    const pieces = [
      child(1, ditch, 'Created', 50, { ...encroached, advanceYears: 10 }),
      child(2, ditch, 'Created', 40, { ...encroached, advanceYears: 10 })
    ]

    expect(
      nullDisallowedWatercourseAdvance(
        { watercourses: pieces },
        { watercourses: [ditch] }
      )
    ).toEqual(pieces)
    expect(pieces.map((piece) => piece.proposed.advanceYears)).toEqual([
      null,
      null
    ])
  })

  it('leaves a Created watercourse with no parent, and an Enhanced one, alone', () => {
    const unlinked = {
      ...created({ condition: 'Poor', advanceYears: 20 }),
      parentFeatureId: undefined
    }
    const enhanced = {
      ...created({ condition: 'Good', advanceYears: 20 }),
      retentionCategory: 'Enhanced'
    }

    expect(
      nullDisallowedWatercourseAdvance(
        { watercourses: [unlinked, enhanced] },
        { watercourses: [ditch] }
      )
    ).toEqual([])
  })
})

describe('applyLineageOutcomes', () => {
  it('nulls the advance the guide does not allow, with a warning, and records the lost habitats', () => {
    const ditch = line(1, 100, DITCH)
    const lost = line(2, 50, { ...DITCH, ref: 'R002' })
    const feature = child(1, ditch, 'Created', 100, {
      ...DITCH,
      condition: 'Poor',
      advanceYears: 10
    })
    const document = { watercourses: [feature] }
    const logger = { warn: vi.fn() }

    applyLineageOutcomes(document, { watercourses: [ditch, lost] }, logger)

    expect(feature.proposed.advanceYears).toBeNull()
    expect(logger.warn).toHaveBeenCalledOnce()
    expect(
      document.lostHabitats.map((entry) => [entry.ref, entry.outcome])
    ).toEqual([
      ['L001', LOST_OUTCOME.lostAndRecreated],
      ['R002', LOST_OUTCOME.removed]
    ])
    expect(
      document.baselineOutcomes.map((entry) => entry.lost.sizeMetres)
    ).toEqual([100, 50])
  })
})

describe('baselineHabitatOutcomes', () => {
  /** A baseline parcel priced at 8 units. */
  const priced = (n, size = 1000, units = 8) => ({
    ...parcel(n, size),
    units
  })

  it('shares a parent’s size and units between what is retained, enhanced and lost', () => {
    const area = priced(1)

    expect(
      baselineHabitatOutcomes(
        {
          habitats: [
            child(1, area, 'Retained', 500),
            child(2, area, 'Enhanced', 200),
            child(3, area, 'Created', 300, { type: 'Mixed scrub' })
          ]
        },
        { habitats: [area] }
      )
    ).toEqual([
      {
        layer: 'habitats',
        featureId: area.featureId,
        retained: { sizeSquareMetres: 500, units: 4 },
        enhanced: { sizeSquareMetres: 200, units: 1.6 },
        lost: { sizeSquareMetres: 300, units: 2.4 }
      }
    ])
  })

  it('gives every baseline habitat an entry, one kept whole with nothing lost', () => {
    const area = priced(1)
    const hedge = { ...line(2, 100), units: 2 }
    const ditch = { ...line(3, 50, DITCH), units: 1 }

    const outcomes = baselineHabitatOutcomes(
      {
        habitats: [child(1, area, 'Retained', 1000)],
        hedgerows: [child(2, hedge, 'Enhanced', 100)]
      },
      { habitats: [area], hedgerows: [hedge], watercourses: [ditch] }
    )

    expect(outcomes).toEqual([
      expect.objectContaining({
        layer: 'habitats',
        retained: { sizeSquareMetres: 1000, units: 8 },
        enhanced: { sizeSquareMetres: 0, units: 0 },
        lost: { sizeSquareMetres: 0, units: 0 }
      }),
      expect.objectContaining({
        layer: 'hedgerows',
        retained: { sizeMetres: 0, units: 0 },
        enhanced: { sizeMetres: 100, units: 2 },
        lost: { sizeMetres: 0, units: 0 }
      }),
      expect.objectContaining({
        layer: 'watercourses',
        featureId: ditch.featureId,
        retained: { sizeMetres: 0, units: 0 },
        enhanced: { sizeMetres: 0, units: 0 },
        lost: { sizeMetres: 50, units: 1 }
      })
    ])
  })

  it('loses nothing to a sliver, as the lost habitats record it, and shares it all between what is kept', () => {
    const area = priced(1)

    const [outcome] = baselineHabitatOutcomes(
      {
        habitats: [
          child(1, area, 'Retained', 749.5),
          child(2, area, 'Enhanced', 250)
        ]
      },
      { habitats: [area] }
    )

    expect(outcome.lost).toEqual({ sizeSquareMetres: 0, units: 0 })
    expect(outcome.retained.sizeSquareMetres).toBeCloseTo(
      (1000 * 749.5) / 999.5
    )
    expect(outcome.enhanced.sizeSquareMetres).toBeCloseTo((1000 * 250) / 999.5)
    // The three add up to the parcel, as on the Metric's baseline sheet.
    expect(outcome.retained.units + outcome.enhanced.units).toBeCloseTo(8)
  })

  it('enhances no more than the whole of a watercourse its Enhanced child is longer than', () => {
    const ditch = { ...line(1, 100, DITCH), units: 3 }

    const [outcome] = baselineHabitatOutcomes(
      { watercourses: [child(1, ditch, 'Enhanced', 120)] },
      { watercourses: [ditch] }
    )

    expect(outcome.enhanced).toEqual({ sizeMetres: 100, units: 3 })
    expect(outcome.retained).toEqual({ sizeMetres: 0, units: 0 })
    expect(outcome.lost).toEqual({ sizeMetres: 0, units: 0 })
  })

  it('shares a watercourse re-meandered in part between its Retained and Enhanced parts, longer together than it', () => {
    const ditch = { ...line(1, 100, DITCH), units: 3 }

    const [outcome] = baselineHabitatOutcomes(
      {
        watercourses: [
          child(1, ditch, 'Retained', 40),
          child(2, ditch, 'Enhanced', 80)
        ]
      },
      { watercourses: [ditch] }
    )

    expect(outcome.retained.sizeMetres).toBeCloseTo(100 / 3)
    expect(outcome.retained.units).toBeCloseTo(1)
    expect(outcome.enhanced.sizeMetres).toBeCloseTo(200 / 3)
    expect(outcome.enhanced.units).toBeCloseTo(2)
    expect(outcome.lost).toEqual({ sizeMetres: 0, units: 0 })
  })

  it('keeps a tree whole by a point with no size, as the lost habitats do', () => {
    const tree = {
      featureId: id(1),
      ref: 'T001',
      type: 'Urban tree',
      sizeSquareMetres: 163,
      units: 0.5
    }

    const [outcome] = baselineHabitatOutcomes(
      { trees: [child(1, tree, 'Enhanced', 0)] },
      { trees: [tree] }
    )

    expect(outcome.enhanced).toEqual({ sizeSquareMetres: 163, units: 0.5 })
    expect(outcome.lost).toEqual({ sizeSquareMetres: 0, units: 0 })
  })

  it('counts a tree kept by its point as kept whole, and a felled tree as lost', () => {
    const tree = (n) => ({
      featureId: id(n),
      ref: `T00${n}`,
      type: 'Urban tree',
      treeSize: 'Medium',
      sizeSquareMetres: 163,
      units: 0.5
    })
    const kept = tree(1)
    const felled = tree(2)

    expect(
      baselineHabitatOutcomes(
        { trees: [child(1, kept, 'Retained', 163)] },
        { trees: [kept, felled] }
      ).map(({ retained, lost }) => [retained.units, lost.units])
    ).toEqual([
      [0.5, 0],
      [0, 0.5]
    ])
  })

  it('gives no units for a parent with none, or no size to share them by', () => {
    const unpriced = { ...parcel(1), units: null }
    const sizeless = { ...parcel(2, 0), units: 4 }

    expect(
      baselineHabitatOutcomes({}, { habitats: [unpriced, sizeless] }).map(
        (outcome) => outcome.lost
      )
    ).toEqual([
      { sizeSquareMetres: 1000, units: null },
      { sizeSquareMetres: 0, units: null }
    ])
  })

  it('records nothing for a project with no baseline', () => {
    expect(baselineHabitatOutcomes({ habitats: [] }, undefined)).toEqual([])
  })
})
