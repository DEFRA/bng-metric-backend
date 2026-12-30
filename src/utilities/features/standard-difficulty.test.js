import { describe, expect, it } from 'vitest'

import {
  postInterventionWithStandardDifficulty,
  withStandardDifficulty
} from './standard-difficulty.js'

// Hazel scrub is Medium to create and Low to enhance. Created five years in
// advance it is priced on Low, the band a feature priced before pricing stored
// the standard one has as its only difficulty.
function pricedBeforeStandardDifficulty(overrides = {}) {
  return {
    featureId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    retentionCategory: 'Created',
    proposed: {
      broadType: 'Heathland and shrub',
      type: 'Hazel scrub',
      condition: 'Moderate',
      advanceYears: 5,
      delayYears: 0,
      difficulty: 'Low',
      difficultyMultiplier: 1
    },
    ...overrides
  }
}

function withProposed(proposed, overrides = {}) {
  const feature = pricedBeforeStandardDifficulty(overrides)
  return { ...feature, proposed: { ...feature.proposed, ...proposed } }
}

describe('withStandardDifficulty', () => {
  it('fills in the Creation band of a created area habitat', () => {
    const filled = withStandardDifficulty(
      pricedBeforeStandardDifficulty(),
      'habitats'
    )
    expect(filled.proposed.standardDifficulty).toBe('Medium')
    expect(filled.proposed.difficulty).toBe('Low')
    expect(filled.proposed.difficultyMultiplier).toBe(1)
  })

  it('fills in the Enhancement band of an enhanced area habitat', () => {
    const feature = withProposed(
      {
        broadType: 'Grassland',
        type: 'Lowland calcareous grassland',
        difficulty: 'Low'
      },
      { retentionCategory: 'Enhanced' }
    )
    expect(
      withStandardDifficulty(feature, 'habitats').proposed.standardDifficulty
    ).toBe('High')
  })

  it('finds an area habitat named with its broad habitat', () => {
    const feature = withProposed({ type: 'Heathland and shrub - Hazel scrub' })
    expect(
      withStandardDifficulty(feature, 'habitats').proposed.standardDifficulty
    ).toBe('Medium')
  })

  it.each(['trees', 'verticalHabitats'])(
    'looks up %s as area habitats',
    (layer) => {
      expect(
        withStandardDifficulty(pricedBeforeStandardDifficulty(), layer).proposed
          .standardDifficulty
      ).toBe('Medium')
    }
  )

  it('fills in the Creation band of a created watercourse', () => {
    const feature = withProposed({
      broadType: undefined,
      type: 'Other rivers and streams'
    })
    expect(
      withStandardDifficulty(feature, 'watercourses').proposed
        .standardDifficulty
    ).toBe('High')
  })

  it('fills in the Enhancement band of an enhanced hedgerow', () => {
    const feature = withProposed(
      { broadType: undefined, type: 'Native hedgerow' },
      { retentionCategory: 'Enhanced' }
    )
    expect(
      withStandardDifficulty(feature, 'hedgerows').proposed.standardDifficulty
    ).toBe('Low')
  })

  it('keeps a stored standard difficulty', () => {
    const feature = withProposed({ standardDifficulty: 'High' })
    expect(withStandardDifficulty(feature, 'habitats')).toBe(feature)
  })

  it('leaves a feature that was not priced alone', () => {
    const feature = withProposed({ difficulty: null })
    expect(withStandardDifficulty(feature, 'habitats')).toBe(feature)
  })

  it('leaves a retained feature alone', () => {
    const feature = pricedBeforeStandardDifficulty({
      retentionCategory: 'Retained'
    })
    expect(withStandardDifficulty(feature, 'habitats')).toBe(feature)
  })

  it('leaves a habitat type the metric does not list alone', () => {
    const feature = withProposed({ type: 'Not a habitat' })
    expect(withStandardDifficulty(feature, 'habitats')).toBe(feature)
  })

  it('leaves a habitat with no difficulty reference data alone, without throwing', () => {
    // The metric knows Coastal lagoons but gives it no difficulty, and its
    // lookup throws a plain Error rather than a BaselineLookupError. A read
    // must still return the feature.
    const feature = withProposed({
      broadType: 'Coastal lagoons',
      type: 'Coastal lagoons'
    })
    expect(withStandardDifficulty(feature, 'habitats')).toBe(feature)
  })

  it('leaves a feature on a layer it does not know alone', () => {
    const feature = pricedBeforeStandardDifficulty()
    expect(withStandardDifficulty(feature, 'redLine')).toBe(feature)
  })

  it('does not change the feature it was given', () => {
    const feature = pricedBeforeStandardDifficulty()
    withStandardDifficulty(feature, 'habitats')
    expect(feature.proposed).not.toHaveProperty('standardDifficulty')
  })
})

describe('postInterventionWithStandardDifficulty', () => {
  it('fills in each layer’s features', () => {
    const watercourse = withProposed({
      broadType: undefined,
      type: 'Other rivers and streams'
    })
    const filled = postInterventionWithStandardDifficulty({
      habitats: [pricedBeforeStandardDifficulty()],
      watercourses: [watercourse],
      unitsTotals: { habitats: 1 }
    })
    expect(filled.habitats[0].proposed.standardDifficulty).toBe('Medium')
    expect(filled.watercourses[0].proposed.standardDifficulty).toBe('High')
    expect(filled.unitsTotals).toEqual({ habitats: 1 })
  })

  it('passes a missing document through', () => {
    expect(postInterventionWithStandardDifficulty(undefined)).toBeUndefined()
  })
})
