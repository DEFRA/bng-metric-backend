import { describe, expect, it } from 'vitest'

import { ERROR_CODES } from '../../errors.js'
import { checkLineageRules } from './lineage-rules.js'

const TABLES = {
  baseline: {
    areas: 'Area Habitats Baseline',
    verticalHabitats: 'Vertical Area Habitats Baseline',
    hedgerows: 'Hedgerows Baseline',
    watercourses: 'Watercourses Baseline',
    trees: 'Individual Trees Baseline'
  },
  postIntervention: {
    areas: 'Area Habitats Post-Intervention',
    verticalHabitats: 'Vertical Area Habitats Post-Intervention',
    hedgerows: 'Hedgerows Post-Intervention',
    watercourses: 'Watercourses Post-Intervention',
    trees: 'Individual Trees Post-Intervention'
  }
}

const PARCEL = {
  type: 'Polygon',
  coordinates: [
    [
      [0, 0],
      [100, 0],
      [100, 100],
      [0, 0]
    ]
  ]
}

/** A straight line along the x axis, `metres` long. */
const line = (metres, from = 0) => ({
  type: 'LineString',
  coordinates: [
    [from, 0],
    [from + metres, 0]
  ]
})

const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

function parcel(n, overrides = {}) {
  return {
    properties: {
      fid: n,
      'Habitat Ref': `H00${n}`,
      'Baseline Broad Habitat Type': 'Grassland',
      'Baseline Habitat Type': 'Other neutral grassland',
      'Baseline Condition': 'Moderate',
      feature_uuid: uuid(n),
      ...overrides
    },
    nativeGeometry: PARCEL
  }
}

function hedge(n, metres, overrides = {}) {
  return {
    properties: {
      fid: n,
      'Habitat Ref': `HG00${n}`,
      'Baseline Hedge Type': 'Native hedgerow',
      'Baseline Condition': 'Good',
      feature_uuid: uuid(100 + n),
      ...overrides
    },
    nativeGeometry: line(metres)
  }
}

/** A green wall along a line, with its area typed in, in hectares. */
function wall(n, hectares, overrides = {}) {
  return {
    properties: {
      fid: n,
      'Habitat Ref': `V00${n}`,
      'Baseline Broad Habitat Type': 'Urban',
      'Baseline Habitat Type': 'Facade-bound green wall',
      'Baseline Condition': 'Moderate',
      Area: hectares,
      feature_uuid: uuid(300 + n),
      ...overrides
    },
    nativeGeometry: line(10)
  }
}

function river(n, metres, overrides = {}) {
  return {
    properties: {
      fid: n,
      'Habitat Ref': `R00${n}`,
      'Baseline River Type': 'Ditches',
      'Baseline Condition': 'Moderate',
      'Baseline Encroachment into Watercourse': 'No Encroachment',
      'Baseline Encroachment into riparian zone':
        'No Encroachment/No Encroachment',
      feature_uuid: uuid(200 + n),
      ...overrides
    },
    nativeGeometry: line(metres)
  }
}

const POINT = { type: 'Point', coordinates: [50, 50] }

/** A baseline tree point: one tree. */
function tree(n, overrides = {}) {
  return {
    properties: {
      fid: n,
      'Habitat Ref': `T00${n}`,
      'Baseline Tree Size': 'Medium',
      'Baseline Rural or Urban Tree': 'Urban tree',
      'Baseline Condition': 'Moderate',
      feature_uuid: uuid(400 + n),
      ...overrides
    },
    nativeGeometry: POINT
  }
}

/** A post-intervention tree copied from `parent`, Retained unless overridden. */
function treeChild(parent, overrides = {}) {
  return {
    properties: {
      fid: parent.properties.fid,
      'Habitat Ref': parent.properties['Habitat Ref'],
      'Retention Category': 'Retained',
      'Proposed Tree Size': parent.properties['Baseline Tree Size'],
      'Proposed Rural or Urban Tree':
        parent.properties['Baseline Rural or Urban Tree'],
      'Proposed Condition': parent.properties['Baseline Condition'],
      parent_uuid: parent.properties.feature_uuid,
      ...overrides
    },
    nativeGeometry: POINT
  }
}

/** A post-intervention row copied from `parent`, Retained unless overridden. */
function child(parent, layer, { geometry, ...overrides } = {}) {
  const proposed = {
    areas: {
      'Proposed Broad Habitat Type': 'Grassland',
      'Proposed Habitat Type':
        parent.properties['Baseline Habitat Type'] ?? null
    },
    verticalHabitats: {
      'Proposed Broad Habitat Type': 'Urban',
      'Proposed Habitat Type':
        parent.properties['Baseline Habitat Type'] ?? null,
      Area: parent.properties.Area
    },
    hedgerows: {
      'Proposed Hedge Type': parent.properties['Baseline Hedge Type'] ?? null
    },
    watercourses: {
      'Proposed River Type': parent.properties['Baseline River Type'] ?? null,
      'Proposed Encroachment into Watercourse':
        parent.properties['Baseline Encroachment into Watercourse'],
      'Proposed Encroachment into riparian zone':
        parent.properties['Baseline Encroachment into riparian zone']
    }
  }[layer]
  return {
    properties: {
      fid: parent.properties.fid,
      'Habitat Ref': parent.properties['Habitat Ref'],
      'Retention Category': 'Retained',
      'Proposed Condition': parent.properties['Baseline Condition'],
      ...proposed,
      parent_uuid: parent.properties.feature_uuid,
      ...overrides
    },
    nativeGeometry: geometry ?? parent.nativeGeometry
  }
}

/** A Created row of its parent's type, linked to it: a degraded row. */
const degraded = (parent, layer, overrides = {}) =>
  child(parent, layer, {
    'Retention Category': 'Created',
    'Habitat created in advance/years': '30+',
    ...overrides
  })

function check(baseline, postIntervention) {
  return checkLineageRules(
    { ...baseline, layerTables: TABLES.baseline },
    { ...postIntervention, layerTables: TABLES.postIntervention }
  )
}

const codes = (errors) => errors.map((error) => error.code)

describe('checkLineageRules', () => {
  it('passes habitats that are retained, enhanced and created from nothing', () => {
    const area = parcel(1)
    const hedgerow = hedge(1, 100)
    const ditch = river(1, 100)

    expect(
      check(
        { areas: [area], hedgerows: [hedgerow], watercourses: [ditch] },
        {
          areas: [
            child(area, 'areas', { 'Retention Category': 'Enhanced' }),
            child(parcel(9), 'areas', {
              'Retention Category': 'Created',
              parent_uuid: null
            })
          ],
          hedgerows: [child(hedgerow, 'hedgerows')],
          watercourses: [child(ditch, 'watercourses')]
        }
      )
    ).toEqual([])
  })

  it('passes a baseline area habitat or hedgerow with no child: it is lost', () => {
    expect(
      check({ areas: [parcel(1)], hedgerows: [hedge(1, 50)] }, {})
    ).toEqual([])
  })

  describe('hedgerows', () => {
    it('passes children that together are their parent’s length, Created ones included', () => {
      const parent = hedge(1, 100)

      expect(
        check(
          { hedgerows: [parent] },
          {
            hedgerows: [
              child(parent, 'hedgerows', { geometry: line(60) }),
              degraded(parent, 'hedgerows', {
                'Proposed Condition': 'Poor',
                geometry: line(40, 60)
              })
            ]
          }
        )
      ).toEqual([])
    })

    it('refuses a parent shorter than its children together, counting a Created child', () => {
      const parent = hedge(1, 100)

      const errors = check(
        { hedgerows: [parent] },
        {
          hedgerows: [
            child(parent, 'hedgerows', { 'Habitat Ref': 'HG001a' }),
            child(parent, 'hedgerows', {
              'Habitat Ref': 'HG001b',
              'Retention Category': 'Created',
              'Proposed Hedge Type': 'Species-rich native hedgerow',
              geometry: line(20)
            })
          ]
        }
      )

      expect(errors).toEqual([
        {
          code: ERROR_CODES.STAGED_HEDGEROW_CHILDREN_TOO_LONG,
          message:
            'One or more baseline hedgerows are shorter than the post-intervention hedgerows linked to them together: Hedgerows Baseline HG001 (Native hedgerow), copied to HG001a, HG001b (100 m, linked 120 m)',
          details: {
            count: 1,
            sample: [
              {
                layer: 'hedgerows',
                table: 'Hedgerows Baseline',
                fid: 1,
                ref: 'HG001',
                habitatType: 'Native hedgerow',
                childRefs: ['HG001a', 'HG001b'],
                lengthMetres: 100,
                childLengthMetres: 120
              }
            ]
          }
        }
      ])
    })
  })

  describe('vertical area habitats', () => {
    it('passes children whose typed areas together are no more than their parent’s', () => {
      const parent = wall(1, 0.004)

      expect(
        check(
          { verticalHabitats: [parent] },
          {
            verticalHabitats: [
              child(parent, 'verticalHabitats', {
                'Habitat Ref': 'V001a',
                Area: 0.0025
              }),
              child(parent, 'verticalHabitats', {
                'Habitat Ref': 'V001b',
                'Retention Category': 'Enhanced',
                Area: 0.0015
              })
            ]
          }
        )
      ).toEqual([])
    })

    it('passes a baseline vertical area habitat with no child: it is removed', () => {
      expect(check({ verticalHabitats: [wall(1, 0.004)] }, {})).toEqual([])
    })

    it('refuses a parent smaller than its children together, counting a Created child', () => {
      const parent = wall(1, 0.004)

      const errors = check(
        { verticalHabitats: [parent] },
        {
          verticalHabitats: [
            child(parent, 'verticalHabitats', { 'Habitat Ref': 'V001a' }),
            child(parent, 'verticalHabitats', {
              'Habitat Ref': 'V001b',
              'Retention Category': 'Created',
              'Proposed Habitat Type': 'Ground based green wall',
              Area: 0.00101
            })
          ]
        }
      )

      expect(errors).toEqual([
        {
          code: ERROR_CODES.STAGED_VERTICAL_CHILDREN_TOO_LARGE,
          message:
            'One or more baseline vertical area habitats have a smaller Area (ha) than the post-intervention vertical area habitats linked to them together: Vertical Area Habitats Baseline V001 (Facade-bound green wall), copied to V001a, V001b (0.004 ha, linked 0.00501 ha)',
          details: {
            count: 1,
            sample: [
              {
                layer: 'verticalHabitats',
                table: 'Vertical Area Habitats Baseline',
                fid: 1,
                ref: 'V001',
                habitatType: 'Facade-bound green wall',
                childRefs: ['V001a', 'V001b'],
                areaSquareMetres: 40,
                childAreaSquareMetres: 50.1
              }
            ]
          }
        }
      ])
    })

    it('reads a row’s area from Area only, never Shape_Area, as the upload check and the extract do', () => {
      const parent = wall(1, 0.004)
      // Shape_Area is in the CRS's square metres: read as hectares, these
      // children would be far larger than their parent.
      const piece = (ref, squareMetres) =>
        child(parent, 'verticalHabitats', {
          'Habitat Ref': ref,
          Area: undefined,
          Shape_Area: squareMetres
        })

      expect(
        check(
          { verticalHabitats: [parent] },
          { verticalHabitats: [piece('V001a', 25), piece('V001b', 25)] }
        )
      ).toEqual([])
    })

    it('passes a vertical area habitat Created in its own type in a lower condition, 30+ years in advance', () => {
      const parent = wall(1, 40)

      expect(
        check(
          { verticalHabitats: [parent] },
          {
            verticalHabitats: [
              degraded(parent, 'verticalHabitats', {
                'Habitat Ref': 'V001a',
                'Proposed Condition': 'Poor'
              })
            ]
          }
        )
      ).toEqual([])
    })
  })

  describe('individual trees', () => {
    /** A Newly Planted tree linked to `parent`: planting in its place. */
    const plantedTree = (parent, ref) =>
      treeChild(parent, {
        'Habitat Ref': ref,
        'Retention Category': 'Created',
        Category: 'Newly Planted'
      })

    it.each(['Retained', 'Enhanced'])(
      'passes a tree kept by one %s point, whatever is planted in its place',
      (retentionCategory) => {
        const parent = tree(1)

        expect(
          check(
            { trees: [parent] },
            {
              trees: [
                treeChild(parent, {
                  'Habitat Ref': 'T001a',
                  'Retention Category': retentionCategory,
                  'Proposed Condition':
                    retentionCategory === 'Enhanced' ? 'Good' : 'Moderate'
                }),
                plantedTree(parent, 'T001b'),
                plantedTree(parent, 'T001c')
              ]
            }
          )
        ).toEqual([])
      }
    )

    it('passes a baseline tree with no child: it is felled', () => {
      expect(check({ trees: [tree(1)] }, { trees: [] })).toEqual([])
    })

    it('refuses a tree kept by more than one point, as a point is one tree', () => {
      const parent = tree(1)

      const errors = check(
        { trees: [parent] },
        {
          trees: [
            treeChild(parent, { 'Habitat Ref': 'T001a' }),
            treeChild(parent, {
              'Habitat Ref': 'T001b',
              'Retention Category': 'Enhanced',
              'Proposed Condition': 'Good'
            }),
            plantedTree(parent, 'T001c')
          ]
        }
      )

      expect(errors).toEqual([
        {
          code: ERROR_CODES.STAGED_TREE_CHILDREN_TOO_MANY,
          message:
            'One or more baseline trees have more than one Retained or Enhanced tree linked to them. A baseline tree is one tree, so only one Retained or Enhanced tree can be linked to it: Individual Trees Baseline T001 (Urban tree), copied to T001a, T001b',
          details: {
            count: 1,
            sample: [
              {
                layer: 'trees',
                table: 'Individual Trees Baseline',
                fid: 1,
                ref: 'T001',
                habitatType: 'Urban tree',
                childRefs: ['T001a', 'T001b']
              }
            ]
          }
        }
      ])
    })

    it('does not hold a Newly Planted tree linked to a parent to the guide’s steps for a tree that gets worse: it is planting', () => {
      const parent = tree(1)

      expect(
        check(
          { trees: [parent] },
          {
            trees: [
              treeChild(parent, {
                'Retention Category': 'Created',
                Category: 'Newly Planted',
                'Proposed Condition': 'Moderate'
              })
            ]
          }
        )
      ).toEqual([])
    })

    /** The parent tree recorded as lost, and Created again as Existing. */
    const existingCreated = (parent, overrides = {}) =>
      treeChild(parent, {
        'Retention Category': 'Created',
        Category: 'Existing',
        'Proposed Condition': 'Poor',
        'Habitat Created/Enhanced in advance/years': '30+',
        ...overrides
      })

    it.each([
      ['in a lower condition, 30+ years in advance', {}],
      // "30+" is 30 years, as the import parses it and the edit rule reads
      // it (apply-feature-update.test.js).
      [
        'in a lower condition, 30 years in advance as text',
        { 'Habitat Created/Enhanced in advance/years': '30' }
      ],
      [
        'in a lower condition, 30 years in advance as a number',
        { 'Habitat Created/Enhanced in advance/years': 30 }
      ],
      [
        'in the other setting, in a lower condition, 30+ years in advance',
        { 'Proposed Rural or Urban Tree': 'Rural tree' }
      ],
      [
        'put back after a delay, in the same condition, not in advance',
        {
          'Proposed Condition': 'Moderate',
          'Habitat Created/Enhanced in advance/years': '0',
          'Delay in starting habitat creation/enhancement in years': '5'
        }
      ],
      [
        'with no Proposed Condition, left Incomplete',
        { 'Proposed Condition': null }
      ]
    ])('passes an Existing tree Created over its parent %s', (_, overrides) => {
      const parent = tree(1)

      expect(
        check(
          { trees: [parent] },
          { trees: [existingCreated(parent, overrides)] }
        )
      ).toEqual([])
    })

    it.each([
      ['in the same condition', { 'Proposed Condition': 'Moderate' }],
      ['in a better condition', { 'Proposed Condition': 'Good' }],
      [
        'in a lower condition, 5 years in advance',
        { 'Habitat Created/Enhanced in advance/years': '5' }
      ],
      [
        'in a lower condition, 29 years in advance',
        { 'Habitat Created/Enhanced in advance/years': 29 }
      ],
      [
        'in a lower condition, with no years in advance',
        { 'Habitat Created/Enhanced in advance/years': null }
      ]
    ])(
      'refuses an Existing tree Created over its parent %s, with no delay, naming it and its parent',
      (_, overrides) => {
        const parent = tree(1)

        const errors = check(
          { trees: [parent] },
          {
            trees: [
              existingCreated(parent, { 'Habitat Ref': 'T001a', ...overrides })
            ]
          }
        )

        expect(errors).toEqual([
          {
            code: ERROR_CODES.STAGED_TREE_DEGRADE_NOT_VALID,
            message:
              'One or more Existing trees are Created over their baseline tree, but not in a lower condition or not created 30+ years in advance, as the Metric guide asks for a tree whose condition gets worse. Lower its condition and set its years created in advance to 30+, or, if it is a new tree planted in its place, set its Category to Newly Planted: Individual Trees Post-Intervention T001a (Urban tree), copied from T001',
            details: {
              count: 1,
              sample: [
                {
                  layer: 'trees',
                  table: 'Individual Trees Post-Intervention',
                  fid: 1,
                  ref: 'T001a',
                  habitatType: 'Urban tree',
                  parentRef: 'T001'
                }
              ]
            }
          }
        ])
      }
    )

    it('holds an Existing tree Created in the other setting to the same steps: it is still its baseline tree', () => {
      const parent = tree(1)

      const errors = check(
        { trees: [parent] },
        {
          trees: [
            existingCreated(parent, {
              'Proposed Rural or Urban Tree': 'Rural tree',
              'Proposed Condition': 'Moderate'
            })
          ]
        }
      )

      expect(codes(errors)).toEqual([ERROR_CODES.STAGED_TREE_DEGRADE_NOT_VALID])
      expect(errors[0].details.sample[0]).toMatchObject({
        ref: 'T001',
        habitatType: 'Rural tree',
        parentRef: 'T001'
      })
    })

    it.each(['Retained', 'Enhanced'])(
      'refuses a tree both kept by a %s point and Created again as Existing, as it would be scored twice',
      (retentionCategory) => {
        const parent = tree(1)

        const errors = check(
          { trees: [parent] },
          {
            trees: [
              treeChild(parent, {
                'Habitat Ref': 'T001a',
                'Retention Category': retentionCategory,
                'Proposed Condition':
                  retentionCategory === 'Enhanced' ? 'Good' : 'Moderate'
              }),
              existingCreated(parent, { 'Habitat Ref': 'T001b' }),
              plantedTree(parent, 'T001c')
            ]
          }
        )

        expect(errors).toEqual([
          {
            code: ERROR_CODES.STAGED_TREE_RECORDED_TWICE,
            message:
              'One or more baseline trees have an Existing tree Created over them and another Retained, Enhanced or Existing tree linked to them, so the same tree is scored twice. A baseline tree is one tree: either kept, as one Retained or Enhanced tree, or lost and created again, as one Existing tree Created. Record a new tree planted beside it as Newly Planted: Individual Trees Baseline T001 (Urban tree), copied to T001a, T001b',
            details: {
              count: 1,
              sample: [
                {
                  layer: 'trees',
                  table: 'Individual Trees Baseline',
                  fid: 1,
                  ref: 'T001',
                  habitatType: 'Urban tree',
                  childRefs: ['T001a', 'T001b']
                }
              ]
            }
          }
        ])
      }
    )

    it('refuses a tree Created again as Existing twice, as it would be scored twice', () => {
      const parent = tree(1)

      const errors = check(
        { trees: [parent] },
        {
          trees: [
            existingCreated(parent, { 'Habitat Ref': 'T001a' }),
            existingCreated(parent, {
              'Habitat Ref': 'T001b',
              'Proposed Rural or Urban Tree': 'Rural tree'
            })
          ]
        }
      )

      expect(codes(errors)).toEqual([ERROR_CODES.STAGED_TREE_RECORDED_TWICE])
      expect(errors[0].details.sample[0].childRefs).toEqual(['T001a', 'T001b'])
    })

    it('passes a tree Created again as Existing once, whatever is planted in its place', () => {
      const parent = tree(1)

      expect(
        check(
          { trees: [parent] },
          {
            trees: [
              existingCreated(parent, { 'Habitat Ref': 'T001a' }),
              plantedTree(parent, 'T001b'),
              plantedTree(parent, 'T001c')
            ]
          }
        )
      ).toEqual([])
    })

    it('reports a tree kept twice and Created again as Existing under both rules', () => {
      const parent = tree(1)

      const errors = check(
        { trees: [parent] },
        {
          trees: [
            treeChild(parent, { 'Habitat Ref': 'T001a' }),
            treeChild(parent, { 'Habitat Ref': 'T001b' }),
            existingCreated(parent, { 'Habitat Ref': 'T001c' })
          ]
        }
      )

      expect(codes(errors)).toEqual([
        ERROR_CODES.STAGED_TREE_CHILDREN_TOO_MANY,
        ERROR_CODES.STAGED_TREE_RECORDED_TWICE
      ])
      expect(errors[1].details.sample[0].childRefs).toEqual([
        'T001a',
        'T001b',
        'T001c'
      ])
    })
  })

  describe('watercourses', () => {
    it('refuses a parent with both a Retained or Enhanced part and a Created part', () => {
      const parent = river(4, 100)

      const errors = check(
        { watercourses: [parent] },
        {
          watercourses: [
            child(parent, 'watercourses', {
              'Retention Category': 'Enhanced',
              geometry: line(50)
            }),
            degraded(parent, 'watercourses', {
              'Proposed Condition': 'Poor',
              geometry: line(50, 50)
            })
          ]
        }
      )

      expect(codes(errors)).toEqual([
        ERROR_CODES.STAGED_WATERCOURSE_RETAINED_AND_CREATED
      ])
      expect(errors[0].details.sample).toEqual([
        expect.objectContaining({
          table: 'Watercourses Baseline',
          ref: 'R004',
          habitatType: 'Ditches',
          childRefs: ['R004', 'R004']
        })
      ])
    })

    it('passes a parent whose only children are Created: it is lost in full', () => {
      const parent = river(1, 100)

      expect(
        check(
          { watercourses: [parent] },
          {
            watercourses: [
              degraded(parent, 'watercourses', { 'Proposed Condition': 'Poor' })
            ]
          }
        )
      ).toEqual([])
    })

    it.each(['Ditches', 'Canals', ' canals '])(
      'passes a %s with no child: it can be permanently lost',
      (type) => {
        expect(
          check(
            { watercourses: [river(1, 100, { 'Baseline River Type': type })] },
            {}
          )
        ).toEqual([])
      }
    )

    it.each(['Other rivers and streams', 'Priority habitat', 'Culvert'])(
      'refuses a %s with no child: natural rivers cannot be permanently lost',
      (type) => {
        const errors = check(
          {
            watercourses: [
              river(1, 100, { 'Baseline River Type': type }),
              river(2, 100)
            ]
          },
          {}
        )

        expect(errors).toEqual([
          {
            code: ERROR_CODES.STAGED_NATURAL_WATERCOURSE_LOST,
            message: `One or more baseline watercourses have no post-intervention habitat, but only a canal or a ditch can be permanently lost. Record each as Retained, Enhanced or Created: Watercourses Baseline R001 (${type})`,
            details: {
              count: 1,
              sample: [
                {
                  layer: 'watercourses',
                  table: 'Watercourses Baseline',
                  fid: 1,
                  ref: 'R001',
                  habitatType: type,
                  childRefs: []
                }
              ]
            }
          }
        ])
      }
    )

    it('passes a natural river that continues', () => {
      const parent = river(1, 100, { 'Baseline River Type': 'Culvert' })

      expect(
        check(
          { watercourses: [parent] },
          { watercourses: [child(parent, 'watercourses')] }
        )
      ).toEqual([])
    })
  })

  // A habitat that gets worse is recorded as its parent lost and created again
  // in its own type, in a lower condition, 30+ years in advance (guide,
  // "Habitat retention"). Linked to its parent, the row is on the parent's
  // land, where a habitat cleared and put back gives a delay ("Advance and
  // delay"), so a same-type row with no delay is held to those steps.
  describe('a Created row of its parent’s own type', () => {
    const LAYERS = [
      ['an area habitat', 'areas', () => parcel(1), 'Area Habitats'],
      ['a hedgerow', 'hedgerows', () => hedge(1, 100), 'Hedgerows'],
      [
        'a vertical area habitat',
        'verticalHabitats',
        () => wall(1, 40),
        'Vertical Area Habitats'
      ]
    ]

    describe.each(LAYERS)('%s', (_, layer, parentOf, tableStem) => {
      it.each([
        ['in its parent’s condition', {}],
        ['in a better condition', { 'Proposed Condition': 'Good' }],
        [
          'in a lower condition, 5 years in advance',
          {
            'Proposed Condition': 'Poor',
            'Habitat created in advance/years': '5'
          }
        ],
        [
          'in a lower condition, with no years in advance',
          {
            'Proposed Condition': 'Poor',
            'Habitat created in advance/years': null
          }
        ]
      ])(
        'refuses one %s, with no delay, naming it and its parent',
        (__, overrides) => {
          const parent = parentOf()

          const errors = check(
            { [layer]: [parent] },
            { [layer]: [degraded(parent, layer, overrides)] }
          )

          expect(codes(errors)).toEqual([
            ERROR_CODES.STAGED_HABITAT_DEGRADE_NOT_VALID
          ])
          expect(errors[0].details.sample).toEqual([
            expect.objectContaining({
              layer,
              table: `${tableStem} Post-Intervention`,
              parentRef: parent.properties['Habitat Ref']
            })
          ])
        }
      )

      it.each([
        [
          'in a lower condition, 30+ years in advance',
          { 'Proposed Condition': 'Poor' }
        ],
        [
          'in a lower condition, 30 years in advance',
          {
            'Proposed Condition': 'Poor',
            'Habitat created in advance/years': '30'
          }
        ],
        [
          'put back after a delay, in its parent’s condition',
          {
            'Habitat created in advance/years': '0',
            'Delay in starting habitat creation/years': '2'
          }
        ],
        [
          'with no Proposed Condition, left Incomplete',
          { 'Proposed Condition': null }
        ]
      ])('passes one %s', (__, overrides) => {
        const parent = parentOf()

        expect(
          check(
            { [layer]: [parent] },
            { [layer]: [degraded(parent, layer, overrides)] }
          )
        ).toEqual([])
      })
    })

    it('passes an area habitat Created in another habitat type: it is a creation, not the parent getting worse', () => {
      const parent = parcel(1)

      expect(
        check(
          { areas: [parent] },
          {
            areas: [
              degraded(parent, 'areas', {
                'Proposed Habitat Type': 'Modified grassland',
                'Habitat created in advance/years': '0'
              })
            ]
          }
        )
      ).toEqual([])
    })

    it('passes a habitat the Metric gives no condition score, Created in its own type', () => {
      const parent = parcel(1, { 'Baseline Condition': 'N/A - Other' })

      expect(
        check(
          { areas: [parent] },
          {
            areas: [
              degraded(parent, 'areas', {
                'Proposed Condition': 'N/A - Other',
                'Habitat created in advance/years': '0'
              })
            ]
          }
        )
      ).toEqual([])
    })

    it('passes a watercourse Created in its own River Type with no change, whole or in pieces', () => {
      const parent = river(1, 100)
      const piece = (fid, ref, metres, from = 0) =>
        degraded(parent, 'watercourses', {
          fid,
          'Habitat Ref': ref,
          'Habitat created in advance/years': '0',
          geometry: line(metres, from)
        })

      expect(
        check(
          { watercourses: [parent] },
          { watercourses: [piece(1, 'R001', 100)] }
        )
      ).toEqual([])
      expect(
        check(
          { watercourses: [parent] },
          {
            watercourses: [piece(1, 'R001a', 50), piece(2, 'R001b', 50, 50)]
          }
        )
      ).toEqual([])
    })
  })

  it('ignores a row whose parent_uuid names no single baseline feature: the parent checks report it', () => {
    const parent = river(1, 100, { 'Baseline River Type': 'Canals' })
    const twin = river(2, 100, {
      'Baseline River Type': 'Canals',
      feature_uuid: parent.properties.feature_uuid
    })

    expect(
      check(
        { watercourses: [parent, twin] },
        {
          watercourses: [
            degraded(parent, 'watercourses'),
            degraded(parent, 'watercourses', { parent_uuid: uuid(999) })
          ]
        }
      )
    ).toEqual([])
  })
})
