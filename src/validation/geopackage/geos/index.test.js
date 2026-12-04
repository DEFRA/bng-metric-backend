import { describe, expect, it } from 'vitest'

import { ERROR_CODES } from '../errors.js'
import {
  WATERCOURSE_OUTSIDE_TOLERANCE_M,
  WATERCOURSE_UNSPECIFIED_OUTSIDE_TOLERANCE_M
} from '../geometry-constants.js'
import { validateGeoPackageLayersGeos } from './index.js'
import {
  EDGE,
  HALF,
  SELF_INTERSECTING,
  X0,
  Y0,
  layers,
  line,
  point,
  polygon,
  square,
  validLayers
} from './test-fixtures.js'

/** Error codes raised for `input`, in the order the engine emits them. */
async function codesFor(input, options) {
  const { errors } = await validateGeoPackageLayersGeos(input, options)
  return errors.map((error) => error.code)
}

/** The single error object for `code`, or undefined. */
async function errorFor(input, code) {
  const { errors } = await validateGeoPackageLayersGeos(input)
  return errors.find((error) => error.code === code)
}

describe('validateGeoPackageLayersGeos — happy path', () => {
  it('accepts a redline exactly filled by one parcel', async () => {
    const result = await validateGeoPackageLayersGeos(validLayers())
    expect(result).toMatchObject({ valid: true, errors: [] })
  })

  it('accepts a redline tiled by parcels sharing edges', async () => {
    const result = await validateGeoPackageLayersGeos(
      layers({
        redline: [polygon(square(X0, Y0, EDGE))],
        areas: [
          polygon(square(X0, Y0, HALF), { fid: 1 }),
          polygon(square(X0 + HALF, Y0, HALF), { fid: 2 }),
          polygon(square(X0, Y0 + HALF, HALF), { fid: 3 }),
          polygon(square(X0 + HALF, Y0 + HALF, HALF), { fid: 4 })
        ]
      })
    )
    expect(result.errors).toEqual([])
  })

  it('reports the GEOS version it ran on, for divergence triage', async () => {
    const { geosVersion } = await validateGeoPackageLayersGeos(validLayers())
    expect(geosVersion).toMatch(/^\d+\.\d+\.\d+/)
  })
})

describe('validateGeoPackageLayersGeos — redline-level errors', () => {
  it('detects an empty redline layer as NO_REDLINE', async () => {
    expect(await codesFor(layers({ areas: [polygon(square())] }))).toContain(
      ERROR_CODES.NO_REDLINE
    )
  })

  it('reports nothing about containment when there is no redline to contain anything', async () => {
    // The SQL guards every containment CTE on `redl.geom IS NOT NULL`, so a
    // file with no redline is not also told its parcels escape it.
    const codes = await codesFor(
      layers({
        areas: [polygon(square())],
        trees: [point([0, 0])],
        hedgerows: [
          line([
            [0, 0],
            [1, 1]
          ])
        ]
      })
    )
    expect(codes).toEqual([ERROR_CODES.NO_REDLINE])
  })

  it('detects a self-intersecting redline, with the reason and location', async () => {
    const error = await errorFor(
      layers({
        redline: [polygon(SELF_INTERSECTING)],
        areas: [polygon(square())]
      }),
      ERROR_CODES.REDLINE_INVALID_GEOMETRY
    )
    expect(error.message).toContain('Self-intersection')
    expect(error.message).toMatch(/POINT\(\d+ \d+\)/)
  })

  it('detects a redline outside England', async () => {
    // Mid-Atlantic, in British National Grid units.
    expect(
      await codesFor(
        layers({
          redline: [polygon(square(0, 0, EDGE))],
          areas: [polygon(square(0, 0, EDGE))]
        })
      )
    ).toContain(ERROR_CODES.REDLINE_OUTSIDE_ENGLAND)
  })

  it('detects a redline over the 100 sq km cap, and names its area', async () => {
    const tenKm = 10_000 + 1
    const error = await errorFor(
      layers({ redline: [polygon(square(X0, Y0, tenKm))] }),
      ERROR_CODES.REDLINE_AREA_TOO_LARGE
    )
    expect(error.message).toMatch(/exceeds the 100 sq km limit/)
  })
})

describe('validateGeoPackageLayersGeos — habitat parcel errors', () => {
  it('detects an empty habitat layer as NO_HABITAT_AREAS', async () => {
    expect(await codesFor(layers({ redline: [polygon(square())] }))).toContain(
      ERROR_CODES.NO_HABITAT_AREAS
    )
  })

  it('detects invalid area habitat geometry, listing each offender', async () => {
    const error = await errorFor(
      layers({
        redline: [polygon(square())],
        areas: [polygon(SELF_INTERSECTING, { fid: 1, 'Parcel Ref': 'H001' })]
      }),
      ERROR_CODES.AREA_PARCELS_INVALID_GEOMETRY
    )
    expect(error.details.count).toBe(1)
    expect(error.details.sample[0]).toMatchObject({
      idx: 0,
      fid: '1',
      feature_ref: 'H001'
    })
    expect(error.message).toContain('Feature Ref H001')
  })

  it('detects overlapping parcels as a pair', async () => {
    const error = await errorFor(
      layers({
        redline: [polygon(square())],
        areas: [
          polygon(square(), { fid: 1, 'Parcel Ref': 'A' }),
          polygon(square(X0 + HALF, Y0 + HALF), { fid: 2, 'Parcel Ref': 'B' })
        ]
      }),
      ERROR_CODES.PARCEL_OVERLAPS
    )
    expect(error.details.sample).toEqual([
      {
        idx_a: 0,
        fid_a: '1',
        feature_ref_a: 'A',
        idx_b: 1,
        fid_b: '2',
        feature_ref_b: 'B'
      }
    ])
  })

  it('does not flag parcels that merely share an edge', async () => {
    expect(
      await codesFor(
        layers({
          redline: [polygon(square(X0, Y0, EDGE))],
          areas: [
            polygon(square(X0, Y0, HALF)),
            polygon(square(X0 + HALF, Y0, HALF)),
            polygon(square(X0, Y0 + HALF, HALF)),
            polygon(square(X0 + HALF, Y0 + HALF, HALF))
          ]
        })
      )
    ).not.toContain(ERROR_CODES.PARCEL_OVERLAPS)
  })

  it('ignores an overlap below the tolerance, rather than any pair that meets', async () => {
    // 100 m x 0.004 m = 0.4 sq m of shared interior, under OVERLAP_TOLERANCE_SQ_M.
    // The pair's interiors DO meet, so it reaches the overlay; what clears it is
    // the tolerance. Guards the cheap DE-9IM pre-filter against being mistaken
    // for the decision itself.
    expect(
      await codesFor(
        layers({
          redline: [polygon(square(X0, Y0, EDGE * 2))],
          areas: [
            polygon(square(X0, Y0, EDGE), { fid: 1 }),
            polygon(
              [
                [X0, Y0 + EDGE - 0.004],
                [X0 + EDGE, Y0 + EDGE - 0.004],
                [X0 + EDGE, Y0 + EDGE * 2],
                [X0, Y0 + EDGE * 2],
                [X0, Y0 + EDGE - 0.004]
              ],
              { fid: 2 }
            )
          ]
        })
      )
    ).not.toContain(ERROR_CODES.PARCEL_OVERLAPS)
  })

  it('flags a parcel wholly inside another, which is containment and not overlap', async () => {
    // DE-9IM "overlaps" is false here — neither shape sticks out of the other —
    // but the shared area is the whole inner parcel. The pre-filter asks only
    // whether the interiors meet, so this is caught; a filter written in terms of
    // GEOSOverlaps would miss it entirely.
    const error = await errorFor(
      layers({
        redline: [polygon(square())],
        areas: [
          polygon(square(X0, Y0, EDGE), { fid: 1, 'Parcel Ref': 'OUTER' }),
          polygon(square(X0 + 10, Y0 + 10, 20), {
            fid: 2,
            'Parcel Ref': 'INNER'
          })
        ]
      }),
      ERROR_CODES.PARCEL_OVERLAPS
    )
    expect(error.details.count).toBe(1)
  })

  it('compares overlaps on the repaired geometry, so a broken parcel is still checked', async () => {
    // The bow-tie repairs into two triangles meeting at (X0+50, Y0+50); the
    // neighbour covers the upper one. GEOS cannot evaluate this pair at all
    // against the raw ring.
    const error = await errorFor(
      layers({
        redline: [polygon(square())],
        areas: [
          polygon(SELF_INTERSECTING, { fid: 1 }),
          polygon(square(X0 + 10, Y0 + 60, 30), { fid: 2 })
        ]
      }),
      ERROR_CODES.PARCEL_OVERLAPS
    )
    expect(error.details.count).toBe(1)
  })

  it('detects a parcel under the 1 sq m minimum, and names its area', async () => {
    const error = await errorFor(
      layers({
        redline: [polygon(square())],
        areas: [
          polygon(square(), { fid: 1 }),
          polygon(square(X0 + 10, Y0 + 10, 0.9), {
            fid: 2,
            'Parcel Ref': 'H002'
          })
        ]
      }),
      ERROR_CODES.AREA_PARCELS_TOO_SMALL
    )
    expect(error.details.sample[0].area_sqm).toBeCloseTo(0.81, 6)
    expect(error.message).toContain('~0.81 sq m')
  })

  it('accepts a long thin parcel whose area clears the minimum', async () => {
    const thin = [
      [X0, Y0],
      [X0 + 100, Y0],
      [X0 + 100, Y0 + 1],
      [X0, Y0 + 1],
      [X0, Y0]
    ]
    expect(
      await codesFor(
        layers({ redline: [polygon(thin)], areas: [polygon(thin)] })
      )
    ).not.toContain(ERROR_CODES.AREA_PARCELS_TOO_SMALL)
  })

  it('detects a parcel escaping the redline, with the escape area and location', async () => {
    const error = await errorFor(
      layers({
        redline: [polygon(square(X0, Y0, EDGE))],
        areas: [
          polygon(square(X0, Y0, EDGE * 2), { fid: 1, 'Parcel Ref': 'H001' })
        ]
      }),
      ERROR_CODES.AREA_PARCELS_OUTSIDE_REDLINE
    )
    expect(error.details.sample[0].escape_area_sqm).toBeCloseTo(30_000, 3)
    expect(error.details.sample[0].escape_location_wkt).toMatch(/^POLYGON\(\(/)
  })

  it('detects the same escaping land as slivers, cut by piece rather than by parcel', async () => {
    const error = await errorFor(
      layers({
        redline: [polygon(square(X0, Y0, EDGE))],
        areas: [polygon(square(X0, Y0, EDGE * 2))]
      }),
      ERROR_CODES.SLIVERS_OUTSIDE_REDLINE
    )
    expect(error.details.count).toBe(1)
    expect(error.details.sample[0].area_sqm).toBeCloseTo(30_000, 3)
  })

  it('does not flag parcels that share the redline edge exactly', async () => {
    expect(await codesFor(validLayers())).not.toContain(
      ERROR_CODES.SLIVERS_OUTSIDE_REDLINE
    )
  })

  it('still finds a sliver assembled from escapes that are individually under tolerance', async () => {
    // Two parcels, each overhanging the redline by 50 m x 0.006 m = 0.3 sq m —
    // below PARCEL_OUTSIDE_TOLERANCE_SQ_M, so neither is reported as a parcel
    // outside the redline. Together they form one 0.6 sq m strip, which is over
    // it. This is the whole reason the check is cut by piece as well as by
    // parcel, and it is the case the dissolve must never be skipped for: the
    // parcels are not COVERED, so the short-circuit does not apply to them.
    const overhang = (x) => [
      [x, Y0],
      [x + HALF, Y0],
      [x + HALF, Y0 + EDGE + 0.006],
      [x, Y0 + EDGE + 0.006],
      [x, Y0]
    ]
    const codes = await codesFor(
      layers({
        redline: [polygon(square(X0, Y0, EDGE))],
        areas: [
          polygon(overhang(X0), { fid: 1 }),
          polygon(overhang(X0 + HALF), { fid: 2 })
        ]
      })
    )
    expect(codes).toContain(ERROR_CODES.SLIVERS_OUTSIDE_REDLINE)
    expect(codes).not.toContain(ERROR_CODES.AREA_PARCELS_OUTSIDE_REDLINE)
  })

  it('detects an area sum mismatch, naming both totals', async () => {
    const error = await errorFor(
      layers({
        redline: [polygon(square(X0, Y0, EDGE))],
        areas: [polygon(square(X0, Y0, HALF))]
      }),
      ERROR_CODES.AREA_SUM_MISMATCH
    )
    expect(error.message).toContain('2500.00 sq m')
    expect(error.message).toContain('10000.00 sq m')
  })
})

describe('validateGeoPackageLayersGeos — non-area layers outside the redline', () => {
  const inside = validLayers()

  it('detects a hedgerow outside the redline', async () => {
    expect(
      await codesFor({
        ...inside,
        hedgerows: [
          line(
            [
              [X0 + 200, Y0],
              [X0 + 300, Y0]
            ],
            { fid: 1 }
          )
        ]
      })
    ).toContain(ERROR_CODES.HEDGEROWS_OUTSIDE_REDLINE)
  })

  it('detects a watercourse outside the redline', async () => {
    expect(
      await codesFor({
        ...inside,
        watercourses: [
          line(
            [
              [X0 + 200, Y0],
              [X0 + 300, Y0]
            ],
            { fid: 1 }
          )
        ]
      })
    ).toContain(ERROR_CODES.WATERCOURSES_OUTSIDE_REDLINE)
  })

  // BMD-1212: a re-meandered channel is longer than its baseline, and may
  // wander; the red line check holds it all the same. A ditch may lie 5 m
  // outside the redline (BMD-1109), so the bend runs further than that.
  it('detects a re-meandered ditch whose bend runs 6 m outside the redline', async () => {
    const meander = [
      [X0 + 10, Y0 + 10],
      [X0 + 40, Y0 + 10],
      [X0 + 50, Y0 - 6],
      [X0 + 60, Y0 + 10],
      [X0 + 90, Y0 + 10]
    ]

    expect(
      await codesFor({
        ...inside,
        watercourses: [
          line(meander, {
            fid: 1,
            'Baseline River Type': 'Ditches',
            'Retention Category': 'Enhanced',
            'Enhancement Type': 'Enhanced by Realignment'
          })
        ]
      })
    ).toContain(ERROR_CODES.WATERCOURSES_OUTSIDE_REDLINE)
  })

  it('passes a re-meandered watercourse whose bends stay inside the redline', async () => {
    const meander = [
      [X0 + 10, Y0 + 10],
      [X0 + 40, Y0 + 10],
      [X0 + 50, Y0 + 30],
      [X0 + 60, Y0 + 10],
      [X0 + 90, Y0 + 10]
    ]

    expect(
      await codesFor({
        ...inside,
        watercourses: [
          line(meander, {
            fid: 1,
            'Retention Category': 'Enhanced',
            'Enhancement Type': 'Enhanced by Realignment'
          })
        ]
      })
    ).not.toContain(ERROR_CODES.WATERCOURSES_OUTSIDE_REDLINE)
  })

  it('detects an IGGI outside the redline', async () => {
    expect(
      await codesFor({
        ...inside,
        iggis: [polygon(square(X0 + 200, Y0 + 200, EDGE), { fid: 1 })]
      })
    ).toContain(ERROR_CODES.IGGIS_OUTSIDE_REDLINE)
  })

  it('detects a vertical area habitat outside the redline, naming it by its Habitat Ref', async () => {
    const error = await errorFor(
      {
        ...inside,
        verticalHabitats: [
          line(
            [
              [X0 + 200, Y0],
              [X0 + 230, Y0]
            ],
            { fid: 1, 'Parcel Ref': 'V002' }
          )
        ]
      },
      ERROR_CODES.VERTICAL_HABITATS_OUTSIDE_REDLINE
    )
    expect(error.message).toBe(
      'One or more vertical area habitats are not entirely within the redline boundary: Feature Ref V002'
    )
  })

  it('passes a vertical area habitat along the inside of the redline', async () => {
    expect(
      await codesFor({
        ...inside,
        verticalHabitats: [
          line([
            [X0 + 10, Y0 + 10],
            [X0 + 40, Y0 + 10]
          ])
        ]
      })
    ).toEqual([])
  })

  it('detects a tree outside the redline', async () => {
    expect(
      await codesFor({
        ...inside,
        trees: [point([X0 + 200, Y0 + 200], { fid: 1, 'Tree Ref': 'T002' })]
      })
    ).toContain(ERROR_CODES.TREES_OUTSIDE_REDLINE)
  })

  it('names the offending tree by its Tree Ref', async () => {
    const error = await errorFor(
      {
        ...inside,
        trees: [point([X0 + 200, Y0 + 200], { 'Tree Ref': 'T002' })]
      },
      ERROR_CODES.TREES_OUTSIDE_REDLINE
    )
    expect(error.message).toContain('Feature Ref T002')
  })
})

describe('validateGeoPackageLayersGeos — boundary tolerance', () => {
  const inside = validLayers()

  it('passes a hedgerow whose endpoint lies exactly on the redline edge', async () => {
    expect(
      await codesFor({
        ...inside,
        hedgerows: [
          line([
            [X0 + 10, Y0 + 10],
            [X0 + EDGE, Y0 + 10]
          ])
        ]
      })
    ).toEqual([])
  })

  it('passes a hedgerow escaping by 5 cm, under the 10 cm tolerance', async () => {
    expect(
      await codesFor({
        ...inside,
        hedgerows: [
          line([
            [X0 + 10, Y0 + 10],
            [X0 + EDGE + 0.05, Y0 + 10]
          ])
        ]
      })
    ).toEqual([])
  })

  it('flags a hedgerow escaping by 50 cm', async () => {
    expect(
      await codesFor({
        ...inside,
        hedgerows: [
          line([
            [X0 + 10, Y0 + 10],
            [X0 + EDGE + 0.5, Y0 + 10]
          ])
        ]
      })
    ).toContain(ERROR_CODES.HEDGEROWS_OUTSIDE_REDLINE)
  })

  it('passes a tree placed exactly on the redline edge', async () => {
    expect(
      await codesFor({ ...inside, trees: [point([X0 + EDGE, Y0 + HALF])] })
    ).toEqual([])
  })

  it('flags a tree 50 cm outside the redline edge', async () => {
    expect(
      await codesFor({
        ...inside,
        trees: [point([X0 + EDGE + 0.5, Y0 + HALF])]
      })
    ).toContain(ERROR_CODES.TREES_OUTSIDE_REDLINE)
  })

  it('passes an IGGI sharing an edge with the redline', async () => {
    expect(
      await codesFor({
        ...inside,
        iggis: [polygon(square(X0, Y0, HALF))]
      })
    ).toEqual([])
  })

  it('accepts a small gap left between the parcels and the redline', async () => {
    // A 2 mm gap along two edges of a 100 m square leaves 0.4 sq m uncovered —
    // under the 0.5 sq m sliver tolerance, and under the 0.5 sq m area-sum one.
    const gap = 0.002
    expect(
      await codesFor(
        layers({
          redline: [polygon(square(X0, Y0, EDGE))],
          areas: [polygon(square(X0, Y0 + gap, EDGE - gap))]
        })
      )
    ).toEqual([])
  })
})

describe('validateGeoPackageLayersGeos — coordinate systems', () => {
  it('accepts an EPSG:4326 file without spuriously flagging it', async () => {
    // A small square near Maidenhead, in WGS84 degrees.
    const ring = [
      [-0.72, 51.52],
      [-0.7185, 51.52],
      [-0.7185, 51.5209],
      [-0.72, 51.5209],
      [-0.72, 51.52]
    ]
    const result = await validateGeoPackageLayersGeos(
      layers({
        redline: [polygon(ring, {}, 4326)],
        areas: [polygon(ring, { fid: 1 }, 4326)]
      })
    )
    expect(result).toMatchObject({ valid: true, errors: [] })
  })
})

describe('validateGeoPackageLayersGeos — error ordering', () => {
  it('emits codes in the shared engine order, not in check order', async () => {
    const codes = await codesFor(
      layers({
        redline: [polygon(square(0, 0, EDGE))],
        areas: [
          polygon(square(0, 0, EDGE), { fid: 1 }),
          polygon(square(HALF, HALF, EDGE), { fid: 2 })
        ]
      })
    )
    expect(codes).toEqual([
      ERROR_CODES.REDLINE_OUTSIDE_ENGLAND,
      ERROR_CODES.PARCEL_OVERLAPS,
      ERROR_CODES.SLIVERS_OUTSIDE_REDLINE,
      ERROR_CODES.AREA_PARCELS_OUTSIDE_REDLINE,
      ERROR_CODES.AREA_SUM_MISMATCH
    ])
  })
})

describe('validateGeoPackageLayersGeos — habitat sizes', () => {
  it('returns nothing extra unless asked', async () => {
    const result = await validateGeoPackageLayersGeos(validLayers())
    expect(result.sizes).toBeUndefined()
  })

  it('measures areas and lengths off the same repaired geometry as the checks', async () => {
    const { sizes } = await validateGeoPackageLayersGeos(
      layers({
        redline: [polygon(square())],
        areas: [polygon(square(), { fid: 1 })],
        hedgerows: [
          line(
            [
              [X0, Y0],
              [X0 + 30, Y0]
            ],
            { fid: 2 }
          )
        ],
        watercourses: [
          line(
            [
              [X0, Y0],
              [X0, Y0 + 40]
            ],
            { fid: 3 }
          )
        ]
      }),
      { includeSizes: true }
    )
    expect(sizes.areas).toEqual([{ idx: 0, value: 10_000 }])
    expect(sizes.hedgerows).toEqual([{ idx: 0, value: 30 }])
    expect(sizes.watercourses).toEqual([{ idx: 0, value: 40 }])
  })

  it('keys sizes by array position, so a feature without geometry does not shift them', async () => {
    const { sizes } = await validateGeoPackageLayersGeos(
      layers({
        redline: [polygon(square())],
        areas: [
          { type: 'Feature', properties: {}, nativeGeometry: null },
          polygon(square(), { fid: 2 })
        ]
      }),
      { includeSizes: true }
    )
    expect(sizes.areas).toEqual([{ idx: 1, value: 10_000 }])
  })
})

// BMD-1109: a watercourse may lie outside the redline, up to a distance set by
// its type. The redline is the square from (X0, Y0) to (X0 + EDGE, Y0 + EDGE),
// and each line below is named for how far beyond its east edge it reaches.
describe('validateGeoPackageLayersGeos — watercourse tolerance outside the redline', () => {
  const EAST = X0 + EDGE
  const CANAL_M = 10
  const DITCH_M = 5
  const JUST_OVER_M = 0.01
  const CANALS = { 'Baseline River Type': 'Canals' }
  const DITCHES = { 'Baseline River Type': 'Ditches' }
  const CULVERT = { 'Baseline River Type': 'Culvert' }

  /** A line from inside the redline to `metres` beyond its east edge. */
  const crossingTo = (metres) => [
    [X0 + HALF, Y0 + HALF],
    [EAST + metres, Y0 + HALF]
  ]

  /** A line wholly outside the redline, `metres` beyond its east edge. */
  const alongsideAt = (metres) => [
    [EAST + metres, Y0 + 10],
    [EAST + metres, Y0 + 90]
  ]

  const POST_INTERVENTION = { variant: 'postIntervention' }

  const codesForWatercourse = (coordinates, properties, options) =>
    codesFor(
      validLayers({
        watercourses: [line(coordinates, { fid: 1, ...properties })]
      }),
      options
    )

  it.each([
    ['a canal crossing to exactly 10 m', crossingTo(CANAL_M), CANALS],
    ['a canal wholly outside, exactly 10 m away', alongsideAt(CANAL_M), CANALS],
    ['a canal wholly outside, 4 m away', alongsideAt(4), CANALS],
    ['a ditch crossing to exactly 5 m', crossingTo(DITCH_M), DITCHES],
    ['a ditch wholly outside, exactly 5 m away', alongsideAt(DITCH_M), DITCHES],
    ['a culvert ending on the redline', crossingTo(0), CULVERT],
    [
      'a type written in another case, with spaces',
      crossingTo(CANAL_M),
      { 'Baseline River Type': ' canals ' }
    ]
  ])('passes %s', async (_name, coordinates, properties) => {
    expect(await codesForWatercourse(coordinates, properties)).not.toContain(
      ERROR_CODES.WATERCOURSES_OUTSIDE_REDLINE
    )
  })

  it.each([
    ['a canal crossing beyond 10 m', crossingTo(CANAL_M + JUST_OVER_M), CANALS],
    [
      'a canal wholly outside, beyond 10 m',
      alongsideAt(CANAL_M + JUST_OVER_M),
      CANALS
    ],
    ['a ditch crossing beyond 5 m', crossingTo(DITCH_M + JUST_OVER_M), DITCHES],
    ['a ditch at the canal distance', alongsideAt(CANAL_M), DITCHES],
    ['a culvert crossing 50 cm out', crossingTo(0.5), CULVERT],
    ['a culvert wholly outside, 1 m away', alongsideAt(1), CULVERT],
    [
      'a type with no tolerance of its own',
      crossingTo(1),
      { 'Baseline River Type': 'Other rivers and streams' }
    ]
  ])('refuses %s', async (_name, coordinates, properties) => {
    expect(await codesForWatercourse(coordinates, properties)).toContain(
      ERROR_CODES.WATERCOURSES_OUTSIDE_REDLINE
    )
  })

  // A type with no distance of its own keeps the rule the other linear layers
  // follow: it is refused when more than 10 cm of its length lies outside the
  // redline (OUTSIDE_BOUNDARY_TOLERANCE_M), so a line QGIS has snapped to the
  // boundary still passes. Strict containment in its place would refuse the
  // 5 cm cases here.
  describe('a type with no distance keeps the 10 cm snapping allowance', () => {
    const UNLISTED = { 'Baseline River Type': 'Other rivers and streams' }
    const UNDER_ALLOWANCE_M = 0.05
    const OVER_ALLOWANCE_M = 0.11

    it.each([
      ['a culvert', CULVERT],
      ['a type the table does not list', UNLISTED]
    ])(
      'passes %s with 5 cm of its length outside the redline',
      async (_name, properties) => {
        expect(
          await codesForWatercourse(crossingTo(UNDER_ALLOWANCE_M), properties)
        ).not.toContain(ERROR_CODES.WATERCOURSES_OUTSIDE_REDLINE)
      }
    )

    it.each([
      ['a culvert', CULVERT],
      ['a type the table does not list', UNLISTED]
    ])(
      'refuses %s with 11 cm of its length outside the redline',
      async (_name, properties) => {
        expect(
          await codesForWatercourse(crossingTo(OVER_ALLOWANCE_M), properties)
        ).toContain(ERROR_CODES.WATERCOURSES_OUTSIDE_REDLINE)
      }
    )
  })

  // Nothing covers an empty geometry, so a covers-test alone would call an
  // empty line outside the redline. It has no length outside it, and passed
  // before watercourses had distances of their own.
  it.each([
    ['a canal', CANALS],
    ['a ditch', DITCHES],
    ['a culvert', CULVERT],
    ['a watercourse with no type', {}]
  ])(
    'does not call %s with an empty line outside the redline',
    async (_name, properties) => {
      expect(await codesForWatercourse([], properties)).not.toContain(
        ERROR_CODES.WATERCOURSES_OUTSIDE_REDLINE
      )
    }
  )

  // AC9 and AC10: the type is not required on upload, so a watercourse may
  // arrive with none. It is given the widest distance, a canal's, as the file
  // cannot say which applies.
  describe('a watercourse with no type', () => {
    const NO_TYPE = {}
    const BLANK = { 'Baseline River Type': '  ' }
    const NULL_TYPE = { 'Baseline River Type': null }
    const BLANK_AT_BOTH_STAGES = {
      'Baseline River Type': '',
      'Proposed River Type': ' '
    }

    it.each([
      ['crossing to exactly 10 m', crossingTo(CANAL_M), NO_TYPE],
      ['wholly outside, exactly 10 m away', alongsideAt(CANAL_M), NO_TYPE],
      ['with a type of only spaces', crossingTo(CANAL_M), BLANK],
      ['with a null type', crossingTo(CANAL_M), NULL_TYPE]
    ])('passes one %s', async (_name, coordinates, properties) => {
      expect(await codesForWatercourse(coordinates, properties)).not.toContain(
        ERROR_CODES.WATERCOURSES_OUTSIDE_REDLINE
      )
    })

    it.each([
      ['crossing beyond 10 m', crossingTo(CANAL_M + JUST_OVER_M), NO_TYPE],
      [
        'wholly outside, beyond 10 m',
        alongsideAt(CANAL_M + JUST_OVER_M),
        NO_TYPE
      ],
      ['with a type of only spaces', crossingTo(CANAL_M + JUST_OVER_M), BLANK]
    ])('refuses one %s', async (_name, coordinates, properties) => {
      expect(await codesForWatercourse(coordinates, properties)).toContain(
        ERROR_CODES.WATERCOURSES_OUTSIDE_REDLINE
      )
    })

    // AC9 and AC10 name 10 m, and the docs call it the widest distance any
    // type has. If the table changes, this says the two no longer agree.
    it('is allowed the widest distance any type has, which the ticket sets at 10 m', () => {
      expect(WATERCOURSE_UNSPECIFIED_OUTSIDE_TOLERANCE_M).toBe(
        Math.max(...Object.values(WATERCOURSE_OUTSIDE_TOLERANCE_M))
      )
      expect(WATERCOURSE_UNSPECIFIED_OUTSIDE_TOLERANCE_M).toBe(CANAL_M)
    })

    // A legacy file writes a placeholder where no type was chosen. It is no
    // type, as a blank is: the values the baseline rows are filtered by.
    it.each(['N/A', '(no selection)', 'To be created', ' null '])(
      'reads the placeholder "%s" as no type: allowed 10 m, and no more',
      async (placeholder) => {
        const properties = { 'Baseline River Type': placeholder }

        expect(
          await codesForWatercourse(crossingTo(CANAL_M), properties)
        ).not.toContain(ERROR_CODES.WATERCOURSES_OUTSIDE_REDLINE)
        expect(
          await codesForWatercourse(
            crossingTo(CANAL_M + JUST_OVER_M),
            properties
          )
        ).toContain(ERROR_CODES.WATERCOURSES_OUTSIDE_REDLINE)
      }
    )

    it('reads a placeholder proposed type as blank, and falls back to the baseline type', async () => {
      const properties = {
        'Baseline River Type': 'Ditches',
        'Proposed River Type': '(no selection)'
      }

      expect(
        await codesForWatercourse(
          crossingTo(DITCH_M),
          properties,
          POST_INTERVENTION
        )
      ).not.toContain(ERROR_CODES.WATERCOURSES_OUTSIDE_REDLINE)
      expect(
        await codesForWatercourse(
          crossingTo(DITCH_M + JUST_OVER_M),
          properties,
          POST_INTERVENTION
        )
      ).toContain(ERROR_CODES.WATERCOURSES_OUTSIDE_REDLINE)
    })

    // A Created row of a legacy file: nothing proposed yet, and a placeholder
    // where its baseline type would be.
    it('gives a legacy Created watercourse with no proposed type 10 m, though its baseline type is a placeholder', async () => {
      const properties = {
        'Retention Category': 'Created',
        'Baseline River Type': 'To be created',
        'Proposed River Type': ''
      }
      const legacy = { variant: 'postIntervention', derivesBaseline: true }

      expect(
        await codesForWatercourse(crossingTo(1), properties, legacy)
      ).not.toContain(ERROR_CODES.WATERCOURSES_OUTSIDE_REDLINE)
      expect(
        await codesForWatercourse(
          crossingTo(CANAL_M + JUST_OVER_M),
          properties,
          legacy
        )
      ).toContain(ERROR_CODES.WATERCOURSES_OUTSIDE_REDLINE)
    })

    it('gives a post-intervention watercourse 10 m only when both its types are blank', async () => {
      expect(
        await codesForWatercourse(
          crossingTo(CANAL_M),
          BLANK_AT_BOTH_STAGES,
          POST_INTERVENTION
        )
      ).not.toContain(ERROR_CODES.WATERCOURSES_OUTSIDE_REDLINE)
      expect(
        await codesForWatercourse(
          crossingTo(CANAL_M),
          { 'Baseline River Type': 'Ditches', 'Proposed River Type': ' ' },
          POST_INTERVENTION
        )
      ).toContain(ERROR_CODES.WATERCOURSES_OUTSIDE_REDLINE)
    })

    // The type comes from the uploaded file, and the distances are looked up
    // by it, in lower case. A name every object inherits must find nothing, as
    // any other unlisted type does, and be held inside the redline. These are
    // the two such names that are already lower case.
    it.each(['constructor', '__proto__'])(
      'holds a watercourse whose type is "%s" inside the redline, as any unlisted type',
      async (type) => {
        const properties = { 'Baseline River Type': type }

        expect(await codesForWatercourse(crossingTo(1), properties)).toContain(
          ERROR_CODES.WATERCOURSES_OUTSIDE_REDLINE
        )
        expect(
          await codesForWatercourse(crossingTo(-10), properties)
        ).not.toContain(ERROR_CODES.WATERCOURSES_OUTSIDE_REDLINE)
      }
    )

    it('does not give a named type it does not list the same 10 m', async () => {
      expect(
        await codesForWatercourse(crossingTo(1), {
          'Baseline River Type': 'Other rivers and streams'
        })
      ).toContain(ERROR_CODES.WATERCOURSES_OUTSIDE_REDLINE)
    })
  })

  describe('which type sets the distance', () => {
    const CULVERT_TO_DITCH = {
      'Baseline River Type': 'Culvert',
      'Proposed River Type': 'Ditches'
    }
    const DITCH_TO_CULVERT = {
      'Baseline River Type': 'Ditches',
      'Proposed River Type': 'Culvert'
    }
    const outside = (codes) =>
      codes.includes(ERROR_CODES.WATERCOURSES_OUTSIDE_REDLINE)

    it('holds a post-intervention watercourse to its proposed type', async () => {
      expect(
        outside(
          await codesForWatercourse(
            crossingTo(DITCH_M),
            CULVERT_TO_DITCH,
            POST_INTERVENTION
          )
        )
      ).toBe(false)
      expect(
        outside(
          await codesForWatercourse(
            crossingTo(DITCH_M),
            DITCH_TO_CULVERT,
            POST_INTERVENTION
          )
        )
      ).toBe(true)
    })

    it('holds a post-intervention watercourse with a blank proposed type to its baseline type', async () => {
      expect(
        outside(
          await codesForWatercourse(
            crossingTo(6),
            { 'Baseline River Type': 'Canals', 'Proposed River Type': ' ' },
            POST_INTERVENTION
          )
        )
      ).toBe(false)
    })

    // A legacy file carries the proposed design in the same layer, so a
    // baseline upload sees both columns and must read the baseline one.
    it('holds a baseline watercourse to its baseline type, whatever it is proposed as', async () => {
      expect(
        outside(
          await codesForWatercourse(crossingTo(DITCH_M), DITCH_TO_CULVERT)
        )
      ).toBe(false)
      expect(
        outside(
          await codesForWatercourse(crossingTo(DITCH_M), CULVERT_TO_DITCH)
        )
      ).toBe(true)
    })
  })

  // A legacy post-intervention file is saved twice: as the post-intervention
  // document, and as the baseline derived from the same rows. One line serves
  // both, so it is held to the type of each document it is saved to.
  describe('a legacy post-intervention file, whose baseline is derived from the same rows', () => {
    const LEGACY_POST_INTERVENTION = {
      variant: 'postIntervention',
      derivesBaseline: true
    }
    const EIGHT_M = 8
    const row = (retention, baselineType, proposedType) => ({
      'Retention Category': retention,
      'Baseline River Type': baselineType,
      'Proposed River Type': proposedType
    })
    const refused = async (metres, properties, options) =>
      (
        await codesForWatercourse(crossingTo(metres), properties, options)
      ).includes(ERROR_CODES.WATERCOURSES_OUTSIDE_REDLINE)

    it.each([
      [
        'a Lost ditch proposed as a canal, 8 m out: saved as a baseline ditch alone',
        row('Lost', 'Ditches', 'Canals'),
        EIGHT_M
      ],
      [
        'an Enhanced ditch proposed as a canal, 8 m out: its baseline is a ditch',
        row('Enhanced', 'Ditches', 'Canals'),
        EIGHT_M
      ],
      [
        'an Enhanced canal proposed as a ditch, 8 m out: it is saved as a ditch',
        row('Enhanced', 'Canals', 'Ditches'),
        EIGHT_M
      ],
      [
        'a Retained culvert proposed as a ditch, 3 m out: its baseline is a culvert',
        row('Retained', 'Culvert', 'Ditches'),
        3
      ],
      [
        'a Created ditch 8 m out, whatever its baseline columns hold',
        row('Created', 'Canals', 'Ditches'),
        EIGHT_M
      ]
    ])('refuses %s', async (_name, properties, metres) => {
      expect(await refused(metres, properties, LEGACY_POST_INTERVENTION)).toBe(
        true
      )
    })

    it.each([
      [
        'a Lost canal proposed as a ditch, 8 m out: no post-intervention document holds it',
        row('Lost', 'Canals', 'Ditches'),
        EIGHT_M
      ],
      [
        'an Enhanced canal that stays a canal, 8 m out',
        row('Enhanced', 'Canals', 'Canals'),
        EIGHT_M
      ],
      [
        'an Enhanced ditch proposed as a canal, 5 m out: within both',
        row('Enhanced', 'Ditches', 'Canals'),
        DITCH_M
      ],
      [
        'a Created canal 8 m out, with a placeholder for its baseline type',
        row('Created', 'To be created', 'Canals'),
        EIGHT_M
      ],
      // Its baseline columns are saved nowhere, so a ditch's 5 m there must
      // not shorten the canal's 10 m.
      [
        'a Created canal 8 m out, though its baseline columns say ditch',
        row('Created', 'Ditches', 'Canals'),
        EIGHT_M
      ]
    ])('passes %s', async (_name, properties, metres) => {
      expect(await refused(metres, properties, LEGACY_POST_INTERVENTION)).toBe(
        false
      )
    })

    // A Lost row with no baseline type is saved to neither document. It is
    // still checked, against its proposed type: every line in the file is,
    // so one drawn well outside the site is reported rather than dropped.
    it('still checks a Lost row that no document saves, against its proposed type', async () => {
      const unsaved = (proposedType) =>
        row('Lost', 'To be created', proposedType)

      expect(
        await refused(1, unsaved('Culvert'), LEGACY_POST_INTERVENTION)
      ).toBe(true)
      expect(
        await refused(EIGHT_M, unsaved('Canals'), LEGACY_POST_INTERVENTION)
      ).toBe(false)
    })

    // A Created row has no baseline habitat: its baseline columns are saved
    // nowhere, whatever they hold. With no proposed type it is saved as a
    // watercourse with no type, so that is the distance it gets.
    it('gives a Created row with no proposed type 10 m, though its baseline columns say ditch', async () => {
      const created = row('Created', 'Ditches', '')

      expect(await refused(EIGHT_M, created, LEGACY_POST_INTERVENTION)).toBe(
        false
      )
      expect(
        await refused(CANAL_M + JUST_OVER_M, created, LEGACY_POST_INTERVENTION)
      ).toBe(true)
      // The same at a post-intervention stage whose baseline is not derived.
      expect(await refused(EIGHT_M, created, POST_INTERVENTION)).toBe(false)
    })

    it('still holds an Enhanced row with no proposed type to its baseline type', async () => {
      const enhanced = row('Enhanced', 'Ditches', '')

      expect(await refused(EIGHT_M, enhanced, LEGACY_POST_INTERVENTION)).toBe(
        true
      )
      expect(await refused(EIGHT_M, enhanced, POST_INTERVENTION)).toBe(true)
      expect(await refused(DITCH_M, enhanced, POST_INTERVENTION)).toBe(false)
    })

    // A BNG Service template file's baseline is in tables of its own, checked
    // as a baseline, so its post-intervention rows answer for themselves.
    it('does not hold a row to its baseline type when the baseline is not derived from it', async () => {
      expect(
        await refused(
          EIGHT_M,
          row('Lost', 'Ditches', 'Canals'),
          POST_INTERVENTION
        )
      ).toBe(false)
    })

    it('does not apply to a baseline upload, which reads the baseline type alone', async () => {
      expect(
        await refused(EIGHT_M, row('Lost', 'Canals', 'Ditches'), {
          variant: 'baseline',
          derivesBaseline: true
        })
      ).toBe(false)
    })
  })

  // The distance is measured to the redline, so off a corner it is the
  // diagonal that counts: 8 m east and 8 m north is 11.3 m away.
  it('measures the distance off a corner along the diagonal', async () => {
    const offCorner = (metres) => [
      [X0 + HALF, Y0 + HALF],
      [EAST + metres, Y0 + EDGE + metres]
    ]

    expect(await codesForWatercourse(offCorner(7), CANALS)).not.toContain(
      ERROR_CODES.WATERCOURSES_OUTSIDE_REDLINE
    )
    expect(await codesForWatercourse(offCorner(8), CANALS)).toContain(
      ERROR_CODES.WATERCOURSES_OUTSIDE_REDLINE
    )
  })

  // Where the grown redline rounds a corner, GEOS draws the arc as chords,
  // which fall inside it and furthest midway between two of its vertices. The
  // segment count and the millimetre allowance exist so a watercourse exactly
  // on its distance passes even there; with GEOS's default of 8 segments, or
  // with no allowance, the first of these fails.
  describe('exactly on the distance, off a corner', () => {
    const QUARTER_TURN_DEGREES = 90
    const SEGMENTS = 64
    const STEP_DEGREES = QUARTER_TURN_DEGREES / SEGMENTS
    const DEGREES_TO_RADIANS = Math.PI / 180
    // The arc's vertices fall on whole steps; half a step on is mid-chord.
    const ON_A_VERTEX = 32 * STEP_DEGREES
    const MID_CHORD = 31.5 * STEP_DEGREES
    // Beyond the millimetre allowed for floating point.
    const BEYOND_ALLOWANCE_M = 0.002

    /** A line from inside the redline to `metres` off its north-east corner. */
    const offCornerAt = (metres, degrees) => [
      [X0 + HALF, Y0 + HALF],
      [
        EAST + metres * Math.cos(degrees * DEGREES_TO_RADIANS),
        Y0 + EDGE + metres * Math.sin(degrees * DEGREES_TO_RADIANS)
      ]
    ]

    it.each([
      ['a canal', CANAL_M, CANALS],
      ['a ditch', DITCH_M, DITCHES]
    ])(
      'passes %s midway between two vertices of the arc',
      async (_name, metres, type) => {
        expect(
          await codesForWatercourse(offCornerAt(metres, MID_CHORD), type)
        ).not.toContain(ERROR_CODES.WATERCOURSES_OUTSIDE_REDLINE)
      }
    )

    it.each([
      ['a canal midway between two vertices', CANAL_M, MID_CHORD, CANALS],
      ['a canal on a vertex', CANAL_M, ON_A_VERTEX, CANALS],
      ['a ditch midway between two vertices', DITCH_M, MID_CHORD, DITCHES],
      ['a ditch on a vertex', DITCH_M, ON_A_VERTEX, DITCHES]
    ])(
      'refuses %s, 2 mm beyond its distance',
      async (_name, metres, degrees, type) => {
        expect(
          await codesForWatercourse(
            offCornerAt(metres + BEYOND_ALLOWANCE_M, degrees),
            type
          )
        ).toContain(ERROR_CODES.WATERCOURSES_OUTSIDE_REDLINE)
      }
    )

    it('refuses a canal 2 mm beyond its distance off a straight edge', async () => {
      expect(
        await codesForWatercourse(
          crossingTo(CANAL_M + BEYOND_ALLOWANCE_M),
          CANALS
        )
      ).toContain(ERROR_CODES.WATERCOURSES_OUTSIDE_REDLINE)
    })
  })

  it('names only the watercourse beyond its tolerance', async () => {
    const error = await errorFor(
      validLayers({
        watercourses: [
          line(alongsideAt(DITCH_M), {
            fid: 1,
            'Parcel Ref': 'R001',
            ...CANALS
          }),
          line(alongsideAt(CANAL_M), {
            fid: 2,
            'Parcel Ref': 'R002',
            ...DITCHES
          }),
          line(crossingTo(DITCH_M), {
            fid: 3,
            'Parcel Ref': 'R003',
            ...DITCHES
          })
        ]
      }),
      ERROR_CODES.WATERCOURSES_OUTSIDE_REDLINE
    )

    expect(error.details.count).toBe(1)
    expect(error.details.sample[0].feature_ref).toBe('R002')
  })
})
