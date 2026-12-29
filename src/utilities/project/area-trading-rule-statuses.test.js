import { describe, expect, test } from 'vitest'

import { areaTradingRuleStatuses } from './area-trading-rule-statuses.js'
import { enrichPostInterventionAreaTradingRules } from '../enrichment/post-intervention/enrich-post-intervention-area-trading-rules.js'

const NEUTRAL_GRASSLAND = {
  broadType: 'Grassland',
  type: 'Other neutral grassland'
} // Medium
const MODIFIED_GRASSLAND = {
  broadType: 'Grassland',
  type: 'Modified grassland'
} // Low
const RESERVOIRS = { broadType: 'Lakes', type: 'Reservoirs' } // Medium
const ALLOTMENTS = { broadType: 'Urban', type: 'Allotments' } // Low

/** A baseline area habitat that is kept as it is. */
const retained = (habitat, units) => ({
  retentionCategory: 'Retained',
  units,
  baseline: habitat,
  proposed: { broadType: null, type: null }
})

/** A post-intervention area habitat with nothing in the baseline. */
const created = (habitat, units) => ({
  retentionCategory: 'Created',
  units,
  baseline: { broadType: null, type: null },
  proposed: habitat
})

/**
 * The statuses for a site, from figures the enrichment works out from its
 * baseline and post-intervention habitats, as an upload would.
 */
function statusesFor(baselineHabitats, postInterventionHabitats) {
  const postIntervention = { habitats: postInterventionHabitats }
  enrichPostInterventionAreaTradingRules(postIntervention, {
    habitats: baselineHabitats
  })
  return {
    figures: postIntervention.tradingRules.areaHabitats,
    statuses: areaTradingRuleStatuses(postIntervention)
  }
}

const distinctivenessOf = (figures, habitatType) =>
  figures.habitatTypes.find((entry) => entry.habitatType === habitatType)
    ?.distinctiveness

/** Lakes in deficit; the Low band has units to spare. */
const MEDIUM_IN_DEFICIT = {
  habitatTypes: [],
  medium: {
    broadHabitats: [{ broadHabitat: 'Lakes', netUnitChange: -4 }],
    surplus: 0,
    deficit: -4
  },
  low: { netUnitChange: 2, cumulativeAvailability: 2 }
}

const ALL_IN_SURPLUS = {
  habitatTypes: [],
  medium: {
    broadHabitats: [{ broadHabitat: 'Lakes', netUnitChange: 4 }],
    surplus: 4,
    deficit: 0
  },
  low: { netUnitChange: 2, cumulativeAvailability: 6 }
}

const withFigures = (areaHabitats) => ({ tradingRules: { areaHabitats } })

describe('areaTradingRuleStatuses', () => {
  test('fails the site when a Medium broad habitat is in deficit', () => {
    // The Low band passes on its own figure, and the site still fails. That
    // pairing is the whole point of deriving in one place: applying the Low
    // rule alone would report this site compliant.
    expect(areaTradingRuleStatuses(withFigures(MEDIUM_IN_DEFICIT))).toEqual({
      medium: 'Not met',
      low: 'Met',
      overall: 'Not met'
    })
  })

  test('passes the site when nothing is in deficit', () => {
    expect(areaTradingRuleStatuses(withFigures(ALL_IN_SURPLUS))).toEqual({
      medium: 'Met',
      low: 'Met',
      overall: 'Met'
    })
  })

  describe('a distinctiveness group with habitats in post-intervention only (BMD-1242)', () => {
    test('reads Met for a Medium group that is only in post-intervention', () => {
      // BMD-1242 AC1. The baseline has only a Low habitat; a Medium one is
      // created. The Medium group cannot be in deficit.
      const { figures, statuses } = statusesFor(
        [{ ...ALLOTMENTS, units: 2 }],
        [retained(ALLOTMENTS, 2), created(RESERVOIRS, 1.5)]
      )

      expect(distinctivenessOf(figures, 'Lakes - Reservoirs')).toBe('Medium')
      expect(statuses).toEqual({ medium: 'Met', low: 'Met', overall: 'Met' })
    })

    test('reads Met for a Low group that is only in post-intervention', () => {
      // BMD-1242 AC1. The baseline has only a Medium habitat; a Low one is
      // created.
      const { figures, statuses } = statusesFor(
        [{ ...NEUTRAL_GRASSLAND, units: 3 }],
        [retained(NEUTRAL_GRASSLAND, 3), created(MODIFIED_GRASSLAND, 0.8)]
      )

      expect(distinctivenessOf(figures, 'Grassland - Modified grassland')).toBe(
        'Low'
      )
      expect(statuses).toEqual({ medium: 'Met', low: 'Met', overall: 'Met' })
    })

    test('still fails the site on a group in baseline that is in deficit', () => {
      // BMD-1242 AC4 and AC5. The Low group is only in post-intervention and
      // reads Met, but the Medium habitat in baseline is lost, so the Medium
      // group, and the site, are Not met as before.
      const { figures, statuses } = statusesFor(
        [{ ...NEUTRAL_GRASSLAND, units: 3 }],
        [created(MODIFIED_GRASSLAND, 0.8)]
      )

      expect(figures.medium.deficit).toBe(-3)
      expect(statuses).toEqual({
        medium: 'Not met',
        low: 'Met',
        overall: 'Not met'
      })
    })
  })

  test('is Not met with no post-intervention document', () => {
    // Nothing has been delivered to trade against. Neither band is derived,
    // because each rule needs both files.
    const expected = { medium: null, low: null, overall: 'Not met' }

    expect(areaTradingRuleStatuses(undefined)).toEqual(expected)
    expect(areaTradingRuleStatuses(null)).toEqual(expected)
  })

  test.each([
    ['no trading rules at all', {}],
    ['trading rules for another module only', { tradingRules: {} }],
    ['an area-habitats key that is absent', { tradingRules: { hedgerows: {} } }]
  ])('has no verdict for %s', (_label, postIntervention) => {
    // A file was uploaded but the figures were never calculated. Unknown is
    // not failed: a red "Not met" here would claim the site was assessed.
    expect(areaTradingRuleStatuses(postIntervention)).toEqual({
      medium: null,
      low: null,
      overall: null
    })
  })

  test('does not hand back a shared object callers could mutate', () => {
    const first = areaTradingRuleStatuses({})
    first.overall = 'Met'

    expect(areaTradingRuleStatuses({}).overall).toBeNull()
  })
})
