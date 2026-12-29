import { describe, expect, it, vi } from 'vitest'

import * as bngMetricEngine from 'bng-library/metric'

import { enrichPostInterventionDocumentWithUnits } from './enrich-post-intervention-units.js'
import {
  makeCreatedAreaHabitat,
  makeCreatedHedgerow,
  makeCreatedWatercourse,
  makeDoc,
  makeEnhancedHabitat,
  makeEnhancedHedgerow,
  makeEnhancedWatercourse
} from './enrich-post-intervention-units.fixtures.js'

function withProposed(feature, proposed) {
  return { ...feature, proposed: { ...feature.proposed, ...proposed } }
}

// The baseline lengths an enhanced hedgerow (HW1) or watercourse (R1) is
// priced against, keyed by its parent.
const BASELINE_LENGTH_BY_ID = new Map([
  ['HW1', 1],
  ['R1', 1]
])

function pricedProposed(layer, feature) {
  const doc = makeDoc({ [layer]: [feature] })
  enrichPostInterventionDocumentWithUnits(doc, undefined, {
    baselineLengthById: BASELINE_LENGTH_BY_ID
  })
  return doc[layer][0].proposed
}

describe('pricing stores the standard difficulty beside the applied one', () => {
  it('keeps a created habitat’s Creation band when an advance lowers the applied band', () => {
    // Five years' advance takes Hazel scrub to Poor, so it is priced on its
    // Enhancement band, Low (x1). Its standard band is Medium.
    const proposed = pricedProposed(
      'habitats',
      withProposed(makeCreatedAreaHabitat(), {
        broadType: 'Heathland and shrub',
        type: 'Hazel scrub',
        condition: 'Moderate',
        advanceYears: 5
      })
    )
    expect(proposed.difficulty).toBe('Low')
    expect(proposed.difficultyMultiplier).toBe(1)
    expect(proposed.standardDifficulty).toBe('Medium')
  })

  it('gives the same band for both when no advance changes it', () => {
    const proposed = pricedProposed(
      'habitats',
      withProposed(makeCreatedAreaHabitat(), {
        broadType: 'Heathland and shrub',
        type: 'Hazel scrub',
        condition: 'Moderate'
      })
    )
    expect(proposed.difficulty).toBe('Medium')
    expect(proposed.standardDifficulty).toBe('Medium')
  })

  it('stores an enhanced habitat’s Enhancement band', () => {
    const proposed = pricedProposed('habitats', makeEnhancedHabitat())
    expect(proposed.standardDifficulty).toBe(proposed.difficulty)
    expect(proposed.standardDifficulty).toBeTruthy()
  })

  it('keeps a created watercourse’s Creation band when an advance covers its target', () => {
    const proposed = pricedProposed(
      'watercourses',
      withProposed(makeCreatedWatercourse(), { advanceYears: 5 })
    )
    expect(proposed.difficulty).toBe('Low')
    expect(proposed.standardDifficulty).toBe('High')
  })

  it('stores a created hedgerow’s Creation band', () => {
    const proposed = pricedProposed('hedgerows', makeCreatedHedgerow())
    expect(proposed.standardDifficulty).toBe('Low')
  })

  it('stores an enhanced hedgerow’s Enhancement band', () => {
    const proposed = pricedProposed('hedgerows', makeEnhancedHedgerow())
    expect(proposed.difficulty).toBe('Low')
    expect(proposed.standardDifficulty).toBe('Low')
  })

  it('keeps an enhanced watercourse’s Enhancement band when an advance covers its target', () => {
    // Priority habitat from Moderate to Good takes 4 years, and is Medium to
    // enhance.
    const proposed = pricedProposed(
      'watercourses',
      withProposed(makeEnhancedWatercourse(), { advanceYears: 4 })
    )
    expect(proposed.difficulty).toBe('Low')
    expect(proposed.standardDifficulty).toBe('Medium')
  })
})

describe('a calculation the engine fails clears the stored standard difficulty', () => {
  it.each([
    ['a lookup failure', new bngMetricEngine.BaselineLookupError('refused')],
    ['an unexpected error', new TypeError('engine unavailable')]
  ])('on %s', (_reason, error) => {
    const feature = withProposed(makeCreatedAreaHabitat(), {
      broadType: 'Heathland and shrub',
      type: 'Hazel scrub',
      condition: 'Moderate'
    })
    const doc = makeDoc({ habitats: [feature] })
    enrichPostInterventionDocumentWithUnits(doc)
    expect(doc.habitats[0].proposed.standardDifficulty).toBe('Medium')

    vi.spyOn(
      bngMetricEngine,
      'calculateCreatedAreaHabitatPostIntervention'
    ).mockImplementation(() => {
      throw error
    })
    try {
      enrichPostInterventionDocumentWithUnits(doc, { warn: vi.fn() })
    } finally {
      vi.restoreAllMocks()
    }

    expect(doc.habitats[0].status).toBe('Incomplete')
    expect(doc.habitats[0].proposed.standardDifficulty).toBeNull()
  })
})
