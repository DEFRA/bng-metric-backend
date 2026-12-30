import { describe, expect, test, vi } from 'vitest'

import {
  SIDE,
  attributesOf,
  buildSite,
  cappedLayers,
  joinLayer,
  readSiteData
} from './site-data.js'
import { summariseUnitTypes } from './unit-summary.js'

vi.mock('../../db/project-geometry.js', async (importOriginal) => {
  const original = await importOriginal()
  return { ...original, readProjectGeometry: vi.fn() }
})

const { readProjectGeometry } = await import('../../db/project-geometry.js')

const SQUARE = {
  type: 'MultiPolygon',
  coordinates: [
    [
      [
        [0, 0],
        [10, 0],
        [10, 10],
        [0, 0]
      ]
    ]
  ]
}

function emptyGeometry(overrides = {}) {
  return {
    redLine: null,
    redLineAreaSqm: 0,
    layers: {
      habitats: [],
      hedgerows: [],
      watercourses: [],
      trees: [],
      verticalHabitats: []
    },
    ...overrides
  }
}

describe('#attributesOf', () => {
  test('reads a baseline feature straight off the document', () => {
    expect(
      attributesOf({
        ref: 'A1',
        type: 'Modified grassland',
        condition: 'Poor',
        sizeSquareMetres: 10_000
      })
    ).toEqual({
      ref: 'A1',
      type: 'Modified grassland',
      broadType: null,
      condition: 'Poor',
      treeSize: null,
      distinctiveness: null,
      strategicSignificance: 'Low',
      strategicSignificanceScore: 1,
      retentionCategory: null,
      units: null,
      sizeSquareMetres: 10_000,
      sizeMetres: null,
      treeCount: null,
      distinctivenessScore: null,
      conditionScore: null,
      standardDifficulty: null,
      difficulty: null,
      difficultyMultiplier: null,
      standardTimeToTargetCondition: null,
      finalTimeToTargetCondition: null,
      advanceOrDelay: null,
      status: null,
      comment: null
    })
  })

  test('prefers the proposed values on a post-intervention feature', () => {
    // The post-intervention document keeps the baseline values alongside the
    // proposed ones. The report is about what the parcel will become.
    const attributes = attributesOf({
      ref: 'A1',
      type: 'Cereal crops',
      condition: 'Poor',
      sizeSquareMetres: 10_000,
      proposed: { type: 'Other neutral grassland', condition: 'Good' }
    })

    expect(attributes.type).toBe('Other neutral grassland')
    expect(attributes.condition).toBe('Good')
  })

  test('carries a missing value through as null rather than inventing one', () => {
    expect(attributesOf({}, SIDE.POST_INTERVENTION)).toEqual({
      ref: null,
      type: null,
      broadType: null,
      condition: null,
      treeSize: null,
      distinctiveness: null,
      strategicSignificance: null,
      strategicSignificanceScore: null,
      retentionCategory: null,
      units: null,
      sizeSquareMetres: null,
      sizeMetres: null,
      treeCount: null,
      distinctivenessScore: null,
      conditionScore: null,
      standardDifficulty: null,
      difficulty: null,
      difficultyMultiplier: null,
      standardTimeToTargetCondition: null,
      finalTimeToTargetCondition: null,
      advanceOrDelay: null,
      status: null,
      comment: null
    })
  })

  test("reads an individual tree's size class, proposed or baseline", () => {
    // A post-intervention tree nests its size class under `proposed`, as it
    // does every other value; a baseline tree carries it at the top level.
    expect(
      attributesOf(
        {
          ref: 'T1',
          sizeSquareMetres: 41,
          proposed: { type: 'Rural tree', treeSize: 'Small' }
        },
        SIDE.POST_INTERVENTION
      )
    ).toMatchObject({ type: 'Rural tree', treeSize: 'Small' })
    expect(
      attributesOf({ ref: 'T1', type: 'Urban tree', treeSize: 'Very large' })
    ).toMatchObject({ treeSize: 'Very large' })
  })

  test('gives a tree point one tree, and no other layer a count', () => {
    expect(attributesOf({ ref: 'T1' }, SIDE.BASELINE, 'trees').treeCount).toBe(
      1
    )
    // A count a project stored before is not read: each point is one tree.
    expect(
      attributesOf({ ref: 'T1', count: 3 }, SIDE.BASELINE, 'trees').treeCount
    ).toBe(1)
    expect(
      attributesOf({ ref: 'A1' }, SIDE.BASELINE, 'habitats').treeCount
    ).toBeNull()
  })

  test('carries the enriched values the card layout shows', () => {
    // distinctiveness and units are written back by the enrichment step from
    // the metric engine, so they exist only on a calculated project.
    const attributes = attributesOf({
      ref: 'A1',
      type: 'Modified grassland',
      broadType: 'Grassland',
      condition: 'Poor',
      distinctiveness: 'Low',
      retentionCategory: 'Retained',
      units: 3.6
    })

    expect(attributes).toMatchObject({
      broadType: 'Grassland',
      distinctiveness: 'Low',
      retentionCategory: 'Retained',
      units: 3.6
    })
  })

  test('prefers proposed values for the enriched fields too', () => {
    const attributes = attributesOf({
      distinctiveness: 'Low',
      units: 3.6,
      proposed: { distinctiveness: 'Medium', units: 8.2 }
    })

    expect(attributes.distinctiveness).toBe('Medium')
    expect(attributes.units).toBe(8.2)
  })

  test('carries the calculation fields the card layout shows', () => {
    // The "how was this number arrived at" set. Written by the enrichment step
    // onto `proposed`, so they exist only on a calculated post-intervention
    // feature — which is why every one of them is optional on a card.
    const attributes = attributesOf({
      ref: 'A1',
      proposed: {
        condition: 'Good',
        conditionScore: 3,
        distinctiveness: 'Medium',
        distinctivenessScore: 4,
        standardDifficulty: 'High',
        difficulty: 'Medium',
        difficultyMultiplier: 0.67,
        standardTimeToTargetCondition: '10',
        finalTimeToTargetCondition: '8 years (0.7)',
        advanceOrDelay: 'Advance - 2 years'
      }
    })

    expect(attributes).toMatchObject({
      conditionScore: 3,
      distinctivenessScore: 4,
      standardDifficulty: 'High',
      difficulty: 'Medium',
      difficultyMultiplier: 0.67,
      standardTimeToTargetCondition: '10',
      finalTimeToTargetCondition: '8 years (0.7)',
      advanceOrDelay: 'Advance - 2 years'
    })
  })

  test('reads the surveyed-and-recorded fields off the feature itself', () => {
    // These come from the GeoPackage columns rather than the engine, so they
    // are read from the feature and never from `proposed`.
    const attributes = attributesOf({
      status: 'Complete',
      comment: 'Adjoins the watercourse on the north edge.',
      proposed: { comment: 'Ignored' }
    })

    expect(attributes).toMatchObject({
      status: 'Complete',
      comment: 'Adjoins the watercourse on the north edge.'
    })
  })

  test('rejects a non-finite difficulty multiplier the way it rejects units', () => {
    expect(
      attributesOf({ difficultyMultiplier: Number.NaN }).difficultyMultiplier
    ).toBeNull()
  })

  test('rejects non-finite units the same way it rejects a bad size', () => {
    expect(attributesOf({ units: Number.NaN }).units).toBeNull()
  })

  test('rejects a non-finite size instead of formatting NaN onto the page', () => {
    expect(
      attributesOf({ sizeSquareMetres: Number.NaN }).sizeSquareMetres
    ).toBeNull()
  })
})

// BMD-1051: the report shows the strategic significance a parcel was priced
// at, as the screens do, never the label the GeoPackage carried.
describe('#attributesOf strategic significance', () => {
  const FORMALLY_IDENTIFIED = 'Formally identified in local strategy'

  test('shows a baseline parcel at Low (1) whatever was imported', () => {
    const attributes = attributesOf(
      { strategicSignificance: FORMALLY_IDENTIFIED },
      SIDE.BASELINE
    )

    expect(attributes).toMatchObject({
      strategicSignificance: 'Low',
      strategicSignificanceScore: 1
    })
  })

  test('shows a Retained parcel at Low (1) whatever was imported', () => {
    const attributes = attributesOf(
      {
        retentionCategory: 'Retained',
        proposed: { strategicSignificance: FORMALLY_IDENTIFIED }
      },
      SIDE.POST_INTERVENTION
    )

    expect(attributes).toMatchObject({
      strategicSignificance: 'Low',
      strategicSignificanceScore: 1
    })
  })

  test('shows a created or enhanced parcel at the category it was priced at', () => {
    const attributes = attributesOf(
      {
        retentionCategory: 'Created',
        proposed: {
          strategicSignificance: FORMALLY_IDENTIFIED,
          strategicSignificanceCategory: 'High',
          strategicSignificanceScore: 1.15
        }
      },
      SIDE.POST_INTERVENTION
    )

    expect(attributes).toMatchObject({
      strategicSignificance: 'High',
      strategicSignificanceScore: 1.15
    })
  })

  test('shows nothing for a value rejected on import', () => {
    // The import nulled it and kept what was rejected aside; neither the
    // rejected label nor the baseline's value stands in for it.
    const attributes = attributesOf(
      {
        retentionCategory: 'Enhanced',
        strategicSignificance: FORMALLY_IDENTIFIED,
        proposed: {
          strategicSignificance: null,
          strategicSignificanceCategory: null,
          strategicSignificanceScore: null,
          rejectedStrategicSignificance:
            'Location ecologically desirable but not in local strategy'
        }
      },
      SIDE.POST_INTERVENTION
    )

    expect(attributes).toMatchObject({
      strategicSignificance: null,
      strategicSignificanceScore: null
    })
  })

  test('tells the two sides apart when joining a layer', () => {
    const feature = {
      featureId: 'f1',
      retentionCategory: 'Created',
      proposed: {
        strategicSignificanceCategory: 'High',
        strategicSignificanceScore: 1.15
      }
    }
    const geometry = [{ featureId: 'f1', geometry: SQUARE }]

    expect(
      joinLayer([feature], geometry, SIDE.BASELINE)[0].properties
        .strategicSignificance
    ).toBe('Low')
    expect(
      joinLayer([feature], geometry, SIDE.POST_INTERVENTION)[0].properties
        .strategicSignificance
    ).toBe('High')
  })
})

describe('#joinLayer', () => {
  test('matches attributes to geometry by featureId, not by order', () => {
    const joined = joinLayer(
      [
        { featureId: 'b', ref: 'A2' },
        { featureId: 'a', ref: 'A1' }
      ],
      [
        { featureId: 'a', geometry: SQUARE },
        { featureId: 'b', geometry: SQUARE }
      ]
    )

    expect(joined.map((feature) => feature.properties.ref)).toEqual([
      'A2',
      'A1'
    ])
  })

  test('drops a feature with no geometry rather than drawing nothing somewhere', () => {
    const joined = joinLayer([{ featureId: 'ghost', ref: 'A9' }], [])

    expect(joined).toEqual([])
  })

  test('drops geometry with no attributes rather than listing a blank row', () => {
    const joined = joinLayer([], [{ featureId: 'orphan', geometry: SQUARE }])

    expect(joined).toEqual([])
  })

  test('treats a missing layer as empty', () => {
    expect(joinLayer(undefined, [])).toEqual([])
  })
})

describe('#buildSite', () => {
  test('returns null when the document has no such side', () => {
    expect(buildSite(null, emptyGeometry(), 'Test Farm')).toBeNull()
  })

  test('carries the units through untouched', () => {
    const units = { habitatsTotal: 12.5 }

    const site = buildSite({ units }, emptyGeometry(), 'Test Farm')

    expect(site.units).toBe(units)
    expect(site.siteName).toBe('Test Farm')
  })

  test('builds every layer, even the ones the document does not mention', () => {
    const site = buildSite({}, emptyGeometry(), 'Test Farm')

    expect(Object.keys(site.layers).sort()).toEqual([
      'habitats',
      'hedgerows',
      'trees',
      'verticalHabitats',
      'watercourses'
    ])
  })

  // Dropping these lost the report's Met / Not-met tag entirely.
  test('carries the trading-rules figures through untouched', () => {
    const tradingRules = {
      areaHabitats: { low: { cumulativeAvailability: 2 } }
    }

    const site = buildSite({ tradingRules }, emptyGeometry(), 'Test Farm')

    expect(site.tradingRules).toBe(tradingRules)
  })

  test('has null trading rules when the document carries none', () => {
    expect(buildSite({}, emptyGeometry(), 'Test Farm').tradingRules).toBeNull()
  })
})

// The unit-summary tests build the post-intervention side by hand, so nothing
// checked the shape buildSite really passes it. These tests join the two.
describe('the site model feeds the report summary', () => {
  const AREA_HABITATS_IN_SURPLUS = {
    habitatTypes: [],
    medium: {
      broadHabitats: [{ broadHabitat: 'Lakes', netUnitChange: 4 }],
      surplus: 4,
      deficit: 0
    },
    low: { netUnitChange: 2, cumulativeAvailability: 6 }
  }

  const summaryFor = (key, baseline, postIntervention) =>
    summariseUnitTypes(baseline, postIntervention).find(
      (summary) => summary.key === key
    )

  test('a Met status survives the trip from document to summary', () => {
    const baseline = buildSite(
      { units: { habitatsTotal: 10 } },
      emptyGeometry(),
      'Test Farm'
    )
    const postIntervention = buildSite(
      {
        units: { habitatsTotal: 18.5, habitatsNetUnitChangePercentage: 44.23 },
        tradingRules: { areaHabitats: AREA_HABITATS_IN_SURPLUS }
      },
      emptyGeometry(),
      'Test Farm'
    )

    expect(
      summaryFor('habitats', baseline, postIntervention).tradingRulesStatus
    ).toEqual({ text: 'Met', met: true })
  })

  test('a project with no post-intervention side is Not met, not untagged', () => {
    const baseline = buildSite(
      { units: { habitatsTotal: 10 } },
      emptyGeometry(),
      'Test Farm'
    )

    expect(summaryFor('habitats', baseline, null).tradingRulesStatus).toEqual({
      text: 'Not met',
      met: false
    })
  })
})

describe('#attributesOf blank proposed values', () => {
  test('falls back to the baseline when a proposed value is blank', () => {
    // A blank proposed value means "not proposed", not "proposed to be
    // blank". `??` accepts the empty string as an answer and suppresses the
    // baseline behind it, which reported a parcel with no type and no
    // condition while the screen showed both. Raised in review on #297.
    const attributes = attributesOf({
      type: 'Baseline type',
      condition: 'Poor',
      proposed: { type: '', condition: '' }
    })

    expect(attributes.type).toBe('Baseline type')
    expect(attributes.condition).toBe('Poor')
  })

  test('applies the same rule to every proposed field, numbers included', () => {
    const attributes = attributesOf({
      distinctiveness: 'Low',
      distinctivenessScore: 2,
      units: 3.6,
      retentionCategory: 'Retained',
      proposed: {
        distinctiveness: '',
        distinctivenessScore: '',
        units: '',
        retentionCategory: ''
      }
    })

    expect(attributes.distinctiveness).toBe('Low')
    expect(attributes.distinctivenessScore).toBe(2)
    expect(attributes.units).toBe(3.6)
    expect(attributes.retentionCategory).toBe('Retained')
  })

  test('still prefers a proposed value that is genuinely there', () => {
    // The blank test must not swallow real answers — including falsy ones a
    // careless truthiness check would drop.
    const attributes = attributesOf({
      type: 'Baseline type',
      units: 3.6,
      proposed: { type: 'Proposed type', units: 0 }
    })

    expect(attributes.type).toBe('Proposed type')
    expect(attributes.units).toBe(0)
  })

  test('reports a blank baseline value as it stands, like the screen', () => {
    // The frontend's sourceValue returns the feature's own value untested, so
    // a blank at the top level reaches the page as a blank. The report says
    // the same thing rather than inventing an absence.
    expect(attributesOf({ type: '' }).type).toBe('')
  })
})

describe('#documentCounts', () => {
  test('counts what the project holds, not what the report drew', () => {
    const site = buildSite(
      {
        habitats: [{ featureId: 'f1' }, { featureId: 'f2' }],
        hedgerows: [{ featureId: 'f3' }]
      },
      emptyGeometry(),
      'Test Farm'
    )

    // None of these joined to geometry, so the report draws nothing — but the
    // project still holds them, and the summary tiles decide whether a site
    // has hedgerows at all from this.
    expect(site.layers.habitats).toEqual([])
    expect(site.documentCounts).toEqual({
      habitats: 2,
      hedgerows: 1,
      watercourses: 0,
      verticalHabitats: 0,
      trees: 0
    })
  })
})

describe('#cappedLayers', () => {
  test('is empty for a site that arrived whole', () => {
    const site = buildSite({ habitats: [] }, emptyGeometry(), 'Test Farm')

    expect(site.capped).toEqual([])
  })

  test('counts what is shown against what the project holds', () => {
    const document = {
      habitats: [
        { featureId: 'f1', ref: 'A1' },
        { featureId: 'f2', ref: 'A2' },
        { featureId: 'f3', ref: 'A3' }
      ]
    }
    const geometry = emptyGeometry({
      cappedLayers: ['habitats'],
      layers: {
        habitats: [
          { featureId: 'f1', geometry: SQUARE },
          { featureId: 'f2', geometry: SQUARE }
        ],
        hedgerows: [],
        watercourses: [],
        trees: [],
        verticalHabitats: []
      }
    })

    // The denominator is the document's own list, which this request has
    // already read — so the report can say "2 of 3" without a second query
    // per layer counting rows PostGIS was told not to return.
    expect(cappedLayers(document, geometry, { habitats: [{}, {}] })).toEqual([
      { layer: 'habitats', shown: 2, total: 3 }
    ])
    expect(buildSite(document, geometry, 'Test Farm').capped).toEqual([
      { layer: 'habitats', shown: 2, total: 3 }
    ])
  })
})

describe('#readSiteData', () => {
  test('reads only the baseline when there is no post-intervention document', async () => {
    readProjectGeometry.mockResolvedValue(emptyGeometry())

    const site = await readSiteData(
      {},
      {
        id: 'project-1',
        project: { name: 'Test Farm', baseline: { habitats: [] } }
      }
    )

    expect(site.postIntervention).toBeNull()
    expect(readProjectGeometry).toHaveBeenCalledTimes(1)
    expect(readProjectGeometry).toHaveBeenCalledWith(
      {},
      'project-1',
      'baseline'
    )
  })

  test('reads both sides when the project has both', async () => {
    readProjectGeometry.mockResolvedValue(emptyGeometry())

    const site = await readSiteData(
      {},
      {
        id: 'project-1',
        project: {
          name: 'Test Farm',
          baseline: { habitats: [] },
          postIntervention: { habitats: [] }
        }
      }
    )

    expect(site.baseline).not.toBeNull()
    expect(site.postIntervention).not.toBeNull()
    expect(readProjectGeometry).toHaveBeenCalledTimes(2)
  })

  test('prices strategic significance on the side each feature belongs to', async () => {
    const feature = {
      featureId: 'f1',
      retentionCategory: 'Created',
      proposed: {
        strategicSignificanceCategory: 'High',
        strategicSignificanceScore: 1.15
      }
    }
    readProjectGeometry.mockResolvedValue(
      emptyGeometry({
        layers: {
          habitats: [{ featureId: 'f1', geometry: SQUARE }],
          hedgerows: [],
          watercourses: [],
          trees: [],
          verticalHabitats: []
        }
      })
    )

    const site = await readSiteData(
      {},
      {
        id: 'project-1',
        project: {
          baseline: { habitats: [feature] },
          postIntervention: { habitats: [feature] }
        }
      }
    )

    expect(
      site.baseline.layers.habitats[0].properties.strategicSignificance
    ).toBe('Low')
    expect(
      site.postIntervention.layers.habitats[0].properties.strategicSignificance
    ).toBe('High')
  })

  test('fills in the standard difficulty of a feature priced before it was stored', async () => {
    // Hazel scrub created 5 years in advance is priced on Low, though it is
    // Medium to create.
    const pricedBefore = {
      featureId: 'f1',
      retentionCategory: 'Created',
      proposed: {
        broadType: 'Heathland and shrub',
        type: 'Hazel scrub',
        advanceYears: 5,
        difficulty: 'Low',
        difficultyMultiplier: 1
      }
    }
    readProjectGeometry.mockResolvedValue(
      emptyGeometry({
        layers: {
          habitats: [{ featureId: 'f1', geometry: SQUARE }],
          hedgerows: [],
          watercourses: [],
          trees: [],
          verticalHabitats: []
        }
      })
    )
    const project = {
      baseline: { habitats: [] },
      postIntervention: { habitats: [pricedBefore] }
    }

    const site = await readSiteData({}, { id: 'project-1', project })

    expect(site.postIntervention.layers.habitats[0].properties).toMatchObject({
      standardDifficulty: 'Medium',
      difficulty: 'Low',
      difficultyMultiplier: 1
    })
    expect(project.postIntervention.habitats[0].proposed).not.toHaveProperty(
      'standardDifficulty'
    )
  })

  test('falls back to a generic site name rather than rendering "undefined"', async () => {
    readProjectGeometry.mockResolvedValue(emptyGeometry())

    const site = await readSiteData({}, { id: 'project-1', project: {} })

    expect(site.siteName).toBe('BNG site')
  })
})
