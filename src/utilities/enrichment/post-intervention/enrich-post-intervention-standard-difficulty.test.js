import { describe, expect, it } from 'vitest'

import { enrichPostInterventionDocumentWithUnits } from './enrich-post-intervention-units.js'
import {
  makeCreatedAreaHabitat,
  makeCreatedHedgerow,
  makeCreatedWatercourse,
  makeDoc,
  makeEnhancedHabitat
} from './enrich-post-intervention-units.fixtures.js'

function withProposed(feature, proposed) {
  return { ...feature, proposed: { ...feature.proposed, ...proposed } }
}

function pricedProposed(layer, feature) {
  const doc = makeDoc({ [layer]: [feature] })
  enrichPostInterventionDocumentWithUnits(doc)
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
})
