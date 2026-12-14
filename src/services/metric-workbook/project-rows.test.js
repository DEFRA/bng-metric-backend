import { describe, expect, test } from 'vitest'

import { metricRowsFromProject } from './project-rows.js'

const LOW = 'Area/compensation not in local strategy/ no local strategy'
const HIGH = 'Formally identified in local strategy'
const TEMPLATE = { name: 'bng-service', version: '1.0' }

const area = (overrides) => ({
  broadType: 'Grassland',
  type: 'Modified grassland',
  condition: 'Poor',
  strategicSignificance: 'Low',
  sizeSquareMetres: 20_000,
  ...overrides
})

const hedgerow = (overrides) => ({
  type: 'Native hedgerow',
  condition: 'Poor',
  strategicSignificance: 'Low',
  sizeMetres: 400,
  ...overrides
})

const watercourse = (overrides) => ({
  type: 'Ditches',
  condition: 'Moderate',
  strategicSignificance: 'Low',
  watercourseEncroachment: 'No Encroachment',
  riparianEncroachment: 'No Encroachment/No Encroachment',
  sizeMetres: 300,
  ...overrides
})

function post(retentionCategory, overrides = {}, proposed = {}) {
  return {
    retentionCategory,
    ...overrides,
    proposed: {
      strategicSignificance: LOW,
      strategicSignificanceCategory: 'Low',
      advanceYears: null,
      delayYears: null,
      ...proposed
    }
  }
}

describe('metricRowsFromProject — a legacy upload, linked by ref', () => {
  const rows = metricRowsFromProject({
    baseline: {
      habitats: [
        area({ ref: 'H1', irreplaceable: true }),
        area({ ref: 'H2', sizeSquareMetres: 5000 }),
        area({ ref: 'H3', sizeSquareMetres: 8000 })
      ],
      hedgerows: [hedgerow({ ref: 'HG1' })],
      watercourses: [watercourse({ ref: 'R1' })]
    },
    postIntervention: {
      habitats: [
        post('Retained', { ref: 'H1', sizeSquareMetres: 20_000 }),
        post(
          'Enhanced',
          { ref: 'H2', sizeSquareMetres: 5000 },
          {
            broadType: 'Grassland',
            type: 'Other neutral grassland',
            condition: 'Moderate',
            strategicSignificanceCategory: 'High',
            advanceYears: 2
          }
        ),
        // A legacy Lost area habitat, stored as Created under its ref.
        post(
          'Created',
          { ref: 'H3', sizeSquareMetres: 8000 },
          { broadType: 'Urban', type: 'Vegetated garden', condition: 'Poor' }
        ),
        post(
          'Created',
          { ref: 'H4', sizeSquareMetres: 1000 },
          {
            broadType: 'Woodland and forest',
            type: 'Other woodland; broadleaved',
            condition: 'Good',
            delayYears: 3
          }
        )
      ],
      // HG1 has no post-intervention row: it is lost.
      hedgerows: [],
      watercourses: [
        post(
          'Enhanced',
          { ref: 'R1', sizeMetres: 300 },
          {
            type: 'Ditches',
            condition: 'Good',
            watercourseEncroachment: 'Minor',
            riparianEncroachment: 'Minor/No Encroachment'
          }
        )
      ]
    }
  })

  test('writes each baseline habitat at Low strategic significance, in hectares, with its own reference', () => {
    expect(rows.habitatBaseline).toEqual([
      {
        reference: 'H1',
        broadHabitat: 'Grassland',
        habitatType: 'Modified grassland',
        irreplaceable: 'Yes',
        size: 2,
        condition: 'Poor',
        strategicSignificance: LOW,
        userComments: null,
        retained: 2
      },
      {
        reference: 'H2',
        broadHabitat: 'Grassland',
        habitatType: 'Modified grassland',
        irreplaceable: 'No',
        size: 0.5,
        condition: 'Poor',
        strategicSignificance: LOW,
        userComments: null,
        enhanced: 0.5
      },
      {
        reference: 'H3',
        broadHabitat: 'Grassland',
        habitatType: 'Modified grassland',
        irreplaceable: 'No',
        size: 0.8,
        condition: 'Poor',
        strategicSignificance: LOW,
        userComments: null
      }
    ])
  })

  test('pairs each enhanced baseline habitat with its enhancement row', () => {
    expect(rows.habitatEnhancement).toEqual([
      {
        reference: 'H2',
        broadHabitat: 'Grassland',
        habitatType: 'Other neutral grassland',
        size: 0.5,
        condition: 'Moderate',
        strategicSignificance: HIGH,
        advanceYears: 2,
        delayYears: 0,
        userComments: null
      }
    ])
  })

  test('writes every Created habitat as a creation, a lost one’s replacement included', () => {
    expect(
      rows.habitatCreation.map((r) => [r.reference, r.habitatType])
    ).toEqual([
      ['H3', 'Vegetated garden'],
      ['H4', 'Other woodland; broadleaved']
    ])
    expect(rows.habitatCreation[1]).toMatchObject({
      size: 0.1,
      advanceYears: 0,
      delayYears: 3
    })
  })

  test('writes a hedgerow nothing carries forward as lost, in kilometres', () => {
    expect(rows.hedgerowBaseline).toEqual([
      {
        reference: 'HG1',
        habitatType: 'Native hedgerow',
        size: 0.4,
        condition: 'Poor',
        strategicSignificance: LOW,
        userComments: null
      }
    ])
    expect(rows.hedgerowCreation).toEqual([])
    expect(rows.hedgerowEnhancement).toEqual([])
  })

  test('writes watercourse encroachments in the metric’s own spelling', () => {
    expect(rows.watercourseBaseline[0]).toMatchObject({
      riparianEncroachment: 'No Encroachment/ No Encroachment',
      watercourseEncroachment: 'No Encroachment',
      enhanced: 0.3
    })
    expect(rows.watercourseEnhancement[0]).toMatchObject({
      riparianEncroachment: 'Minor/ No Encroachment',
      watercourseEncroachment: 'Minor',
      condition: 'Good'
    })
  })
})

describe('metricRowsFromProject — a legacy hedgerow or watercourse marked Lost', () => {
  // As a legacy file stores it: no category of its own, and Lost on its
  // baseline, which reads as Created. The service counts it as lost.
  const lost = (overrides) => ({
    ...overrides,
    baseline: { retentionCategory: 'Lost' },
    proposed: { type: 'Native hedgerow', condition: 'Good' }
  })
  const rows = metricRowsFromProject({
    baseline: {
      hedgerows: [hedgerow({ ref: 'HG1' })],
      watercourses: [watercourse({ ref: 'R1' })]
    },
    postIntervention: {
      hedgerows: [
        lost({ ref: 'HG1', sizeMetres: 400 }),
        post(
          'Created',
          { ref: 'HG2', sizeMetres: 100 },
          { type: 'Native hedgerow', condition: 'Good' }
        )
      ],
      watercourses: [lost({ ref: 'R1', sizeMetres: 300 })]
    }
  })

  test('writes no creation row for it, and keeps a truly Created one', () => {
    expect(rows.hedgerowCreation.map((row) => row.reference)).toEqual(['HG2'])
    expect(rows.watercourseCreation).toEqual([])
  })

  test('leaves its baseline row lost: neither retained nor enhanced', () => {
    for (const row of [...rows.hedgerowBaseline, ...rows.watercourseBaseline]) {
      expect(row).not.toHaveProperty('retained')
      expect(row).not.toHaveProperty('enhanced')
    }
    expect(rows.hedgerowEnhancement).toEqual([])
    expect(rows.watercourseEnhancement).toEqual([])
  })
})

describe('metricRowsFromProject — a BNG Service template upload, linked by parent', () => {
  const rows = metricRowsFromProject({
    baseline: {
      habitats: [area({ featureId: 'a1', ref: 'H1' })],
      trees: [
        {
          featureId: 't1',
          ref: 'T1',
          type: 'Urban tree',
          broadType: 'Individual trees',
          treeSize: 'Small',
          condition: 'Moderate',
          strategicSignificance: 'Low',
          sizeSquareMetres: 41
        }
      ],
      verticalHabitats: [
        area({
          featureId: 'v1',
          ref: 'V1',
          broadType: 'Urban',
          type: 'Ground based green wall',
          sizeSquareMetres: 250
        })
      ],
      hedgerows: [hedgerow({ featureId: 'g1', ref: 'HG1' })],
      watercourses: [watercourse({ featureId: 'w1', ref: 'R1' })]
    },
    postIntervention: {
      template: TEMPLATE,
      habitats: [
        // A habitat that gets worse in part: the rest of it is retained.
        post('Retained', {
          ref: 'H1',
          parentFeatureId: 'a1',
          sizeSquareMetres: 12_000
        }),
        post(
          'Created',
          { ref: 'H1b', parentFeatureId: 'a1', sizeSquareMetres: 8000 },
          {
            broadType: 'Grassland',
            type: 'Modified grassland',
            condition: 'Poor',
            advanceYears: 30,
            advanceYearsIs30Plus: true
          }
        )
      ],
      trees: [
        post(
          'Retained',
          { ref: 'T1', parentFeatureId: 't1', sizeSquareMetres: 41 },
          { treeSize: 'Small' }
        )
      ],
      verticalHabitats: [
        post(
          'Enhanced',
          { ref: 'V1', parentFeatureId: 'v1', sizeSquareMetres: 250 },
          {
            broadType: 'Urban',
            type: 'Ground based green wall',
            condition: 'Moderate'
          }
        )
      ],
      hedgerows: [
        post('Retained', {
          ref: 'HG1',
          parentFeatureId: 'g1',
          sizeMetres: 250
        })
      ],
      watercourses: [
        post(
          'Enhanced',
          { ref: 'R1', parentFeatureId: 'w1', sizeMetres: 450 },
          { type: 'Ditches', condition: 'Good' }
        )
      ]
    }
  })

  test('places a habitat kept in part by its parts’ sizes', () => {
    expect(rows.habitatBaseline[0]).toMatchObject({
      reference: 'H1',
      size: 2,
      retained: 1.2
    })
    expect(rows.habitatBaseline[0]).not.toHaveProperty('enhanced')
    expect(rows.habitatCreation).toEqual([
      expect.objectContaining({
        reference: 'H1b',
        size: 0.8,
        advanceYears: '30+'
      })
    ])
  })

  test('writes trees and vertical area habitats on the area habitat sheets', () => {
    expect(rows.habitatBaseline.map((r) => r.reference)).toEqual([
      'H1',
      'V1',
      'T1'
    ])
    expect(rows.habitatBaseline[2]).toMatchObject({
      broadHabitat: 'Individual trees',
      habitatType: 'Urban tree',
      size: 0.0041,
      retained: 0.0041
    })
    expect(rows.habitatBaseline[1]).toMatchObject({
      broadHabitat: 'Urban',
      size: 0.025,
      enhanced: 0.025
    })
    expect(rows.habitatEnhancement).toEqual([
      expect.objectContaining({ reference: 'V1', condition: 'Moderate' })
    ])
  })

  test('places a template hedgerow by its parts, so a shorter one loses the rest', () => {
    expect(rows.hedgerowBaseline[0]).toMatchObject({
      size: 0.4,
      retained: 0.25
    })
  })

  test('enhances a template watercourse by its length as drawn', () => {
    expect(rows.watercourseBaseline[0]).toMatchObject({
      size: 0.3,
      enhanced: 0.45
    })
    expect(rows.watercourseEnhancement).toHaveLength(1)
  })
})

// BMD-1141 testing: a feature Retained by one drawn smaller than it, as
// default-site.gpkg's R007, keeps only that size, and loses the rest.
describe('metricRowsFromProject — a template feature Retained by a smaller one', () => {
  const project = (watercourses) =>
    metricRowsFromProject({
      baseline: {
        watercourses: [
          watercourse({ featureId: 'w7', ref: 'R007', sizeMetres: 134.9 }),
          watercourse({ featureId: 'w5', ref: 'R005', sizeMetres: 108.5 })
        ]
      },
      postIntervention: { template: TEMPLATE, watercourses }
    })

  test('retains a watercourse redrawn shorter by its own length, so the rest is lost', () => {
    const rows = project([
      post('Retained', {
        ref: 'R007',
        parentFeatureId: 'w7',
        sizeMetres: 106.7
      })
    ])

    expect(rows.watercourseBaseline[0].size).toBeCloseTo(0.1349, 6)
    expect(rows.watercourseBaseline[0].retained).toBeCloseTo(0.1067, 6)
  })

  test('retains a watercourse redrawn short by under a centimetre in full', () => {
    const rows = project([
      post('Retained', {
        ref: 'R007',
        parentFeatureId: 'w7',
        sizeMetres: 134.895
      })
    ])

    expect(rows.watercourseBaseline[0].retained).toBeCloseTo(0.1349, 6)
  })

  // A tree is one tree: a Retained one keeps it whole, whatever area its
  // point was saved with, so retained and size are the same measure.
  test('retains a tree in full, even when its Retained point has less area', () => {
    const rows = metricRowsFromProject({
      baseline: {
        trees: [
          {
            featureId: 't1',
            ref: 'T1',
            type: 'Urban tree',
            treeSize: 'Medium',
            condition: 'Moderate',
            sizeSquareMetres: 115
          }
        ]
      },
      postIntervention: {
        template: TEMPLATE,
        trees: [
          post(
            'Retained',
            { ref: 'T1', parentFeatureId: 't1', sizeSquareMetres: 41 },
            { treeSize: 'Small' }
          )
        ]
      }
    })

    expect(rows.habitatBaseline[0]).toMatchObject({
      size: 0.0115,
      retained: 0.0115
    })
  })

  test('retains an area habitat redrawn smaller by its own area', () => {
    const rows = metricRowsFromProject({
      baseline: { habitats: [area({ featureId: 'a1', ref: 'H1' })] },
      postIntervention: {
        template: TEMPLATE,
        habitats: [
          post('Retained', {
            ref: 'H1',
            parentFeatureId: 'a1',
            sizeSquareMetres: 15_000
          })
        ]
      }
    })

    expect(rows.habitatBaseline[0]).toMatchObject({ size: 2, retained: 1.5 })
  })
})

// BMD-1117, BMD-1129: a tree whose size class was cleared keeps its area but
// has no units, so the metric is given no size to price it by.
describe('metricRowsFromProject — trees with no size class', () => {
  const tree = (overrides) => ({
    type: 'Urban tree',
    broadType: 'Individual trees',
    treeSize: 'Medium',
    condition: 'Moderate',
    strategicSignificance: 'Low',
    sizeSquareMetres: 163,
    ...overrides
  })
  const rows = metricRowsFromProject({
    baseline: {
      trees: [
        tree({ featureId: 't1', ref: 'T1', treeSize: null }),
        tree({ featureId: 't2', ref: 'T2' })
      ]
    },
    postIntervention: {
      template: TEMPLATE,
      trees: [
        post(
          'Retained',
          { ref: 'T1', parentFeatureId: 't1', sizeSquareMetres: 163 },
          { treeSize: null }
        ),
        post(
          'Created',
          { ref: 'T3', sizeSquareMetres: 41 },
          {
            broadType: 'Individual trees',
            type: 'Urban tree',
            condition: 'Poor',
            treeSize: null
          }
        ),
        post(
          'Created',
          { ref: 'T4', sizeSquareMetres: 41 },
          {
            broadType: 'Individual trees',
            type: 'Urban tree',
            condition: 'Poor',
            treeSize: 'Small'
          }
        )
      ]
    }
  })

  test('writes a baseline tree with no size class, and what retains it, with no size', () => {
    expect(rows.habitatBaseline[0]).toMatchObject({
      reference: 'T1',
      habitatType: 'Urban tree',
      size: null,
      retained: null
    })
    expect(rows.habitatBaseline[1]).toMatchObject({
      reference: 'T2',
      size: 0.0163
    })
  })

  test('writes a Created tree with no size class with no size', () => {
    expect(rows.habitatCreation).toEqual([
      expect.objectContaining({ reference: 'T3', size: null }),
      expect.objectContaining({ reference: 'T4', size: 0.0041 })
    ])
  })
})

describe('metricRowsFromProject — a project with no post-intervention', () => {
  test('writes the baseline alone, with nothing retained, created or enhanced (BMD-1141 AC12)', () => {
    const rows = metricRowsFromProject({
      baseline: {
        habitats: [area({ ref: 'H1' })],
        hedgerows: [hedgerow({ ref: 'HG1' })]
      }
    })

    expect(rows.habitatBaseline).toHaveLength(1)
    expect(rows.hedgerowBaseline).toHaveLength(1)
    for (const row of [...rows.habitatBaseline, ...rows.hedgerowBaseline]) {
      expect(row).not.toHaveProperty('retained')
      expect(row).not.toHaveProperty('enhanced')
    }
    for (const key of [
      'habitatCreation',
      'habitatEnhancement',
      'hedgerowCreation',
      'hedgerowEnhancement',
      'watercourseBaseline',
      'watercourseCreation',
      'watercourseEnhancement'
    ]) {
      expect(rows[key], key).toEqual([])
    }
  })
})

describe('metricRowsFromProject — an incomplete feature', () => {
  test('writes what it has and leaves the rest blank', () => {
    const rows = metricRowsFromProject({
      baseline: { habitats: [] },
      postIntervention: {
        habitats: [
          post(
            'Created',
            { ref: 'H9', sizeSquareMetres: null },
            { strategicSignificance: null, strategicSignificanceCategory: null }
          )
        ]
      }
    })

    expect(rows.habitatCreation).toEqual([
      {
        reference: 'H9',
        broadHabitat: null,
        habitatType: null,
        size: null,
        condition: null,
        strategicSignificance: null,
        advanceYears: 0,
        delayYears: 0,
        userComments: null
      }
    ])
  })

  // bng-library's writer pairs enhancement rows with the baseline rows whose
  // `enhanced` is above 0, and refuses a workbook whose counts differ.
  const enhancedCount = (baselineRows) =>
    baselineRows.filter((row) => row.enhanced > 0).length

  test.each([
    ['with no size', null],
    ['of no size', 0]
  ])(
    'gives a legacy Enhanced habitat %s no enhancement row, so the rows still pair',
    (_label, sizeSquareMetres) => {
      const rows = metricRowsFromProject({
        baseline: { habitats: [area({ ref: 'H1', sizeSquareMetres })] },
        postIntervention: {
          habitats: [post('Enhanced', { ref: 'H1', sizeSquareMetres })]
        }
      })

      expect(rows.habitatEnhancement).toEqual([])
      expect(enhancedCount(rows.habitatBaseline)).toBe(0)
    }
  )

  test('gives a template Enhanced hedgerow with no length no enhancement row, so the rows still pair', () => {
    const rows = metricRowsFromProject({
      baseline: {
        hedgerows: [
          hedgerow({ featureId: 'g1', ref: 'HG1' }),
          hedgerow({ featureId: 'g2', ref: 'HG2' })
        ]
      },
      postIntervention: {
        template: TEMPLATE,
        hedgerows: [
          post('Enhanced', {
            ref: 'HG1',
            parentFeatureId: 'g1',
            sizeMetres: null
          }),
          post('Enhanced', {
            ref: 'HG2',
            parentFeatureId: 'g2',
            sizeMetres: 400
          })
        ]
      }
    })

    expect(rows.hedgerowEnhancement).toHaveLength(1)
    expect(rows.hedgerowEnhancement).toHaveLength(
      enhancedCount(rows.hedgerowBaseline)
    )
  })
})

// BMD-1141 testing: watercourse-enhancement-unit-loss.gpkg's H003 is kept by
// two Retained parts whose areas add up to a hair more than it, so their sum
// left the metric a negative loss. The service retains exactly its size.
describe('metricRowsFromProject — a template feature Retained in parts', () => {
  const H003_SQUARE_METRES = 15353.150828419173
  const rowsFor = (layer, parent, children) =>
    metricRowsFromProject({
      baseline: { [layer]: [parent] },
      postIntervention: { template: TEMPLATE, [layer]: children }
    })

  test('retains a parcel kept by parts drawn a hair larger than it by exactly its own size', () => {
    const rows = rowsFor(
      'habitats',
      area({
        featureId: 'h3',
        ref: 'H003',
        sizeSquareMetres: H003_SQUARE_METRES
      }),
      [
        post('Retained', {
          ref: 'H003',
          parentFeatureId: 'h3',
          sizeSquareMetres: 6907.400133655186
        }),
        post('Retained', {
          ref: 'H003',
          parentFeatureId: 'h3',
          sizeSquareMetres: 8445.75069476689
        })
      ]
    )

    const [row] = rows.habitatBaseline
    expect(row.retained).toBe(row.size)
    expect(row.size).toBe(H003_SQUARE_METRES / 10_000)
  })

  test('retains a parcel partly replaced by the size of its Retained part', () => {
    const rows = rowsFor(
      'habitats',
      area({ featureId: 'h1', ref: 'H1', sizeSquareMetres: 20_000 }),
      [
        post('Retained', {
          ref: 'H1',
          parentFeatureId: 'h1',
          sizeSquareMetres: 15_000
        }),
        post('Created', {
          ref: 'H1',
          parentFeatureId: 'h1',
          sizeSquareMetres: 5000
        })
      ]
    )

    expect(rows.habitatBaseline[0]).toMatchObject({ size: 2, retained: 1.5 })
  })

  test('retains a hedgerow redrawn short by a sliver by all of its length', () => {
    const rows = rowsFor(
      'hedgerows',
      hedgerow({ featureId: 'g1', ref: 'HG1', sizeMetres: 400 }),
      [
        post('Retained', {
          ref: 'HG1',
          parentFeatureId: 'g1',
          sizeMetres: 399.995
        })
      ]
    )

    expect(rows.hedgerowBaseline[0]).toMatchObject({
      size: 0.4,
      retained: 0.4
    })
  })

  test('retains a hedgerow redrawn shorter by its drawn length', () => {
    const rows = rowsFor(
      'hedgerows',
      hedgerow({ featureId: 'g1', ref: 'HG1', sizeMetres: 400 }),
      [
        post('Retained', {
          ref: 'HG1',
          parentFeatureId: 'g1',
          sizeMetres: 300
        })
      ]
    )

    expect(rows.hedgerowBaseline[0].retained).toBeCloseTo(0.3, 9)
  })

  test('keeps a parcel kept by Retained and Enhanced parts by both as drawn, so they follow one rule', () => {
    const rows = rowsFor(
      'habitats',
      area({ featureId: 'h1', ref: 'H1', sizeSquareMetres: 100 }),
      [
        post('Retained', {
          ref: 'H1',
          parentFeatureId: 'h1',
          sizeSquareMetres: 60.001
        }),
        post('Enhanced', {
          ref: 'H1',
          parentFeatureId: 'h1',
          sizeSquareMetres: 40.001
        })
      ]
    )

    expect(rows.habitatBaseline[0].retained).toBe(60.001 / 10_000)
    expect(rows.habitatBaseline[0].enhanced).toBe(40.001 / 10_000)
  })

  test('keeps a tree with no size class, kept in parts, unsized', () => {
    const rows = rowsFor(
      'trees',
      area({
        featureId: 't1',
        ref: 'T1',
        type: 'Urban tree',
        broadType: 'Individual trees',
        treeSize: null,
        sizeSquareMetres: 163
      }),
      [
        post(
          'Retained',
          { ref: 'T1', parentFeatureId: 't1', sizeSquareMetres: 163 },
          { treeSize: null }
        ),
        post(
          'Created',
          { ref: 'T1', parentFeatureId: 't1', sizeSquareMetres: 41 },
          {
            broadType: 'Individual trees',
            type: 'Urban tree',
            condition: 'Poor',
            treeSize: null
          }
        )
      ]
    )

    const [row] = rows.habitatBaseline
    expect(row.size).toBeNull()
    expect(row.retained).toBe(0)
  })
})

// BMD-1206: the metric refuses a baseline watercourse row both retained and
// enhanced ("Split retained and enhanced into separate entries"), so one
// kept by a Retained part and an Enhanced one, or by several Enhanced parts,
// is split into sections, as bng-library's BNG Service reader writes it.
describe('metricRowsFromProject — a template watercourse kept in sections', () => {
  const ditch = watercourse({ featureId: 'w1', ref: 'R1', sizeMetres: 100 })
  const part = (retentionCategory, ref, sizeMetres, proposed = {}) =>
    post(
      retentionCategory,
      { ref, parentFeatureId: 'w1', sizeMetres },
      { type: 'Ditches', condition: 'Good', ...proposed }
    )
  const rowsFor = (layer, parents, children, template = TEMPLATE) =>
    metricRowsFromProject({
      baseline: { [layer]: parents },
      postIntervention: { template, [layer]: children }
    })

  test('splits a ditch 40m Retained and 60m re-meandered onto 90m into a retained section and an enhanced one', () => {
    const rows = rowsFor(
      'watercourses',
      [ditch],
      [part('Retained', 'R1a', 40), part('Enhanced', 'R1b', 90)]
    )

    expect(rows.watercourseBaseline).toHaveLength(2)
    const [retained, enhanced] = rows.watercourseBaseline
    expect(retained).toMatchObject({
      reference: 'R1 (section 1)',
      habitatType: 'Ditches',
      condition: 'Moderate',
      size: 0.04,
      retained: 0.04
    })
    expect(retained).not.toHaveProperty('enhanced')
    expect(enhanced).toMatchObject({
      reference: 'R1 (section 2)',
      condition: 'Moderate',
      enhanced: 0.09
    })
    expect(enhanced.size).toBeCloseTo(0.06, 12)
    expect(enhanced).not.toHaveProperty('retained')
    expect(rows.watercourseEnhancement).toEqual([
      expect.objectContaining({
        reference: 'R1b',
        condition: 'Good',
        size: 0.09
      })
    ])
  })

  test('shares the rest of the ditch between its Enhanced parts by their drawn lengths, each with its own enhancement row', () => {
    const rows = rowsFor(
      'watercourses',
      [ditch],
      [
        part('Enhanced', 'R1a', 30),
        part('Enhanced', 'R1b', 90, { condition: 'Fairly Good' })
      ]
    )

    const sections = rows.watercourseBaseline
    expect(sections.map((row) => row.reference)).toEqual([
      'R1 (section 1)',
      'R1 (section 2)'
    ])
    expect(sections[0].size).toBeCloseTo(0.025, 12)
    expect(sections[1].size).toBeCloseTo(0.075, 12)
    expect(sections.map((row) => row.enhanced)).toEqual([0.03, 0.09])
    expect(
      rows.watercourseEnhancement.map(({ reference, condition, size }) => ({
        reference,
        condition,
        size
      }))
    ).toEqual([
      { reference: 'R1a', condition: 'Good', size: 0.03 },
      { reference: 'R1b', condition: 'Fairly Good', size: 0.09 }
    ])
  })

  // The service gives an Enhanced part no units when the Retained parts take
  // its parent's whole length (linear-baseline-length-by-ref.js).
  test('retains a ditch whole, with no enhancement, where Retained parts drawn a hair longer leave its Enhanced part none of it', () => {
    const rows = rowsFor(
      'watercourses',
      [ditch],
      [part('Retained', 'R1a', 100.004), part('Enhanced', 'R1b', 20)]
    )

    expect(rows.watercourseBaseline).toEqual([
      expect.objectContaining({ reference: 'R1', size: 0.1, retained: 0.1 })
    ])
    expect(rows.watercourseBaseline[0]).not.toHaveProperty('enhanced')
    expect(rows.watercourseEnhancement).toEqual([])
  })

  test('leaves other watercourses on the sheet as they were, in order', () => {
    const rows = rowsFor(
      'watercourses',
      [
        watercourse({ featureId: 'w0', ref: 'R0', sizeMetres: 50 }),
        ditch,
        watercourse({ featureId: 'w2', ref: 'R2', sizeMetres: 200 })
      ],
      [
        part('Retained', 'R1a', 40),
        part('Enhanced', 'R1b', 90),
        post('Retained', { ref: 'R2', parentFeatureId: 'w2', sizeMetres: 200 })
      ]
    )

    expect(rows.watercourseBaseline.map((row) => row.reference)).toEqual([
      'R0',
      'R1 (section 1)',
      'R1 (section 2)',
      'R2'
    ])
    expect(rows.watercourseBaseline[3]).toMatchObject({
      size: 0.2,
      retained: 0.2
    })
  })

  test('does not split a watercourse whose Enhanced part has no length drawn', () => {
    const rows = rowsFor(
      'watercourses',
      [ditch],
      [part('Retained', 'R1a', 40), part('Enhanced', 'R1b', null)]
    )

    expect(rows.watercourseBaseline).toEqual([
      expect.objectContaining({ reference: 'R1', size: 0.1, retained: 0.04 })
    ])
    expect(rows.watercourseEnhancement).toEqual([])
  })

  test('does not split a hedgerow kept by a Retained part and an Enhanced one', () => {
    const rows = rowsFor(
      'hedgerows',
      [hedgerow({ featureId: 'w1', ref: 'HG1', sizeMetres: 400 })],
      [
        post('Retained', {
          ref: 'HG1a',
          parentFeatureId: 'w1',
          sizeMetres: 250
        }),
        post('Enhanced', {
          ref: 'HG1b',
          parentFeatureId: 'w1',
          sizeMetres: 150
        })
      ]
    )

    expect(rows.hedgerowBaseline).toEqual([
      expect.objectContaining({
        reference: 'HG1',
        retained: 0.25,
        enhanced: 0.15
      })
    ])
    expect(rows.hedgerowEnhancement).toHaveLength(1)
  })

  test('does not split a legacy watercourse, which is not linked by parent', () => {
    const rows = metricRowsFromProject({
      baseline: { watercourses: [ditch] },
      postIntervention: {
        watercourses: [
          post('Retained', { ref: 'R1', sizeMetres: 40 }),
          post('Enhanced', { ref: 'R1', sizeMetres: 60 })
        ]
      }
    })

    expect(rows.watercourseBaseline).toHaveLength(1)
    expect(rows.watercourseBaseline[0].reference).toBe('R1')
  })
})

// The metric has a User comments column on each input sheet: the export
// fills it with each habitat's comment, as the user saw and edited it.
describe('metricRowsFromProject — user comments', () => {
  test('writes a template upload’s comments on its baseline, creation and enhancement rows', () => {
    const rows = metricRowsFromProject({
      baseline: {
        habitats: [
          area({ featureId: 'a1', ref: 'H1', comment: 'Kept as it is' }),
          area({ featureId: 'a2', ref: 'H2', comment: 'Grazed pasture' }),
          area({ featureId: 'a3', ref: 'H3' })
        ]
      },
      postIntervention: {
        template: TEMPLATE,
        habitats: [
          post('Retained', {
            ref: 'H1',
            parentFeatureId: 'a1',
            sizeSquareMetres: 20_000,
            comment: 'Imported copy'
          }),
          post(
            'Enhanced',
            {
              ref: 'H2',
              parentFeatureId: 'a2',
              sizeSquareMetres: 20_000,
              comment: 'Reseeded with wildflowers'
            },
            { broadType: 'Grassland', type: 'Other neutral grassland' }
          ),
          post(
            'Created',
            { ref: 'H4', sizeSquareMetres: 1000, comment: 'New pond' },
            { broadType: 'Lakes', type: 'Ponds (non-priority habitat)' }
          )
        ]
      }
    })

    expect(rows.habitatBaseline.map((row) => row.userComments)).toEqual([
      'Kept as it is',
      'Grazed pasture',
      null
    ])
    expect(rows.habitatEnhancement).toEqual([
      expect.objectContaining({
        reference: 'H2',
        userComments: 'Reseeded with wildflowers'
      })
    ])
    expect(rows.habitatCreation).toEqual([
      expect.objectContaining({ reference: 'H4', userComments: 'New pond' })
    ])
  })

  test('writes a legacy upload’s comments where the service keeps them', () => {
    const rows = metricRowsFromProject({
      baseline: {
        hedgerows: [hedgerow({ ref: 'HG1', comment: 'Gappy in places' })]
      },
      postIntervention: {
        hedgerows: [
          post('Enhanced', {
            ref: 'HG1',
            sizeMetres: 400,
            comment: 'Gaps planted up'
          })
        ]
      }
    })

    expect(rows.hedgerowBaseline[0].userComments).toBe('Gappy in places')
    expect(rows.hedgerowEnhancement[0].userComments).toBe('Gaps planted up')
  })

  test('keeps every Enhanced part’s comment on the one enhancement row they share', () => {
    const rows = metricRowsFromProject({
      baseline: { hedgerows: [hedgerow({ featureId: 'g1', ref: 'HG1' })] },
      postIntervention: {
        template: TEMPLATE,
        hedgerows: [
          post('Enhanced', {
            ref: 'HG1a',
            parentFeatureId: 'g1',
            sizeMetres: 150,
            comment: 'Laid'
          }),
          post('Enhanced', {
            ref: 'HG1b',
            parentFeatureId: 'g1',
            sizeMetres: 150,
            comment: null
          }),
          post('Enhanced', {
            ref: 'HG1c',
            parentFeatureId: 'g1',
            sizeMetres: 100,
            comment: 'Laid'
          }),
          post('Enhanced', {
            ref: 'HG1d',
            parentFeatureId: 'g1',
            sizeMetres: 100,
            comment: 'Gapped up'
          })
        ]
      }
    })

    expect(rows.hedgerowEnhancement).toHaveLength(1)
    expect(rows.hedgerowEnhancement[0].userComments).toBe('Laid\nGapped up')
  })

  test('writes a watercourse’s comment on each of its sections, and each Enhanced part’s on its own enhancement row', () => {
    const rows = metricRowsFromProject({
      baseline: {
        watercourses: [
          watercourse({
            featureId: 'w1',
            ref: 'R1',
            sizeMetres: 100,
            comment: 'Straightened ditch'
          })
        ]
      },
      postIntervention: {
        template: TEMPLATE,
        watercourses: [
          post('Retained', {
            ref: 'R1a',
            parentFeatureId: 'w1',
            sizeMetres: 40
          }),
          post(
            'Enhanced',
            {
              ref: 'R1b',
              parentFeatureId: 'w1',
              sizeMetres: 90,
              comment: 'Re-meandered'
            },
            { type: 'Ditches', condition: 'Good' }
          )
        ]
      }
    })

    expect(rows.watercourseBaseline.map((row) => row.userComments)).toEqual([
      'Straightened ditch',
      'Straightened ditch'
    ])
    expect(rows.watercourseEnhancement[0].userComments).toBe('Re-meandered')
  })
})
