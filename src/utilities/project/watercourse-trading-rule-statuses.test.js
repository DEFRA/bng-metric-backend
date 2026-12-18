import { describe, expect, test } from 'vitest'

import { watercourseTradingRuleStatuses } from './watercourse-trading-rule-statuses.js'
import { enrichPostInterventionWatercourseTradingRules } from '../enrichment/post-intervention/enrich-post-intervention-watercourse-trading-rules.js'

const MEDIUM_IN_DEFICIT = {
  habitats: [],
  medium: { surplus: 0, deficit: -4 },
  low: { netUnitChange: 2, cumulativeAvailability: 2 }
}

const LOW_IN_DEFICIT = {
  habitats: [],
  medium: { surplus: 4, deficit: 0 },
  low: { netUnitChange: -6, cumulativeAvailability: -2 }
}

const ALL_IN_SURPLUS = {
  habitats: [],
  medium: { surplus: 4, deficit: 0 },
  low: { netUnitChange: 2, cumulativeAvailability: 6 }
}

const withFigures = (watercourses) => ({
  watercourses: [{ type: 'Ditches' }],
  tradingRules: { watercourses }
})

const baselineWith = (...bands) => ({
  watercourses: bands.map((distinctiveness) => ({ distinctiveness }))
})

const NONE = { medium: null, low: null, overall: null }

describe('watercourseTradingRuleStatuses', () => {
  test('fails the Medium band when its deficit is below zero', () => {
    expect(
      watercourseTradingRuleStatuses(
        withFigures(MEDIUM_IN_DEFICIT),
        baselineWith('Medium', 'Low')
      )
    ).toEqual({ medium: 'Not met', low: 'Met', overall: 'Not met' })
  })

  test('fails the Low band when cumulative availability is below zero', () => {
    expect(
      watercourseTradingRuleStatuses(
        withFigures(LOW_IN_DEFICIT),
        baselineWith('Medium', 'Low')
      )
    ).toEqual({ medium: 'Met', low: 'Not met', overall: 'Not met' })
  })

  test('passes when neither band is in deficit', () => {
    expect(
      watercourseTradingRuleStatuses(
        withFigures(ALL_IN_SURPLUS),
        baselineWith('Medium')
      )
    ).toEqual({ medium: 'Met', low: 'Met', overall: 'Met' })
  })

  test('is null when the post-intervention file has watercourses and the baseline has none', () => {
    expect(
      watercourseTradingRuleStatuses(withFigures(ALL_IN_SURPLUS), {
        watercourses: []
      })
    ).toEqual(NONE)
  })

  test('is null when there are no watercourses in baseline or post-intervention', () => {
    // Every AC needs a baseline watercourse. With none, the rules do not apply
    // and there is nothing to display — a "Met" tile here would be a fiction.
    expect(
      watercourseTradingRuleStatuses(
        {
          watercourses: [],
          tradingRules: {
            watercourses: {
              habitats: [],
              medium: { surplus: 0, deficit: 0 },
              low: { netUnitChange: 0, cumulativeAvailability: 0 }
            }
          }
        },
        { watercourses: [] }
      )
    ).toEqual(NONE)
  })

  test('is Not met for the bands the baseline holds when no post-intervention file exists', () => {
    expect(
      watercourseTradingRuleStatuses(undefined, baselineWith('Medium', 'Low'))
    ).toEqual({ medium: 'Not met', low: 'Not met', overall: 'Not met' })

    expect(watercourseTradingRuleStatuses(null, baselineWith('Low'))).toEqual({
      medium: null,
      low: 'Not met',
      overall: 'Not met'
    })
  })

  describe('a distinctiveness group with habitats in post-intervention only (BMD-1242)', () => {
    const DITCHES = 'Ditches' // Medium
    const CULVERT = 'Culvert' // Low

    const retained = (type, units) => ({
      retentionCategory: 'Retained',
      units,
      baseline: { type },
      proposed: { type: null }
    })

    const created = (type, units) => ({
      retentionCategory: 'Created',
      units,
      baseline: { type: null },
      proposed: { type }
    })

    /**
     * The statuses for a site, from figures the enrichment works out from its
     * baseline and post-intervention watercourses, as an upload would.
     */
    function statusesFor(baselineWatercourses, postInterventionWatercourses) {
      const postIntervention = { watercourses: postInterventionWatercourses }
      enrichPostInterventionWatercourseTradingRules(
        postIntervention,
        baselineWatercourses
      )
      return {
        bands: postIntervention.tradingRules.watercourses.habitats.map(
          (habitat) => [habitat.habitatType, habitat.distinctiveness]
        ),
        figures: postIntervention.tradingRules.watercourses,
        statuses: watercourseTradingRuleStatuses(postIntervention, {
          watercourses: baselineWatercourses
        })
      }
    }

    test('reads Met for a Medium group that is only in post-intervention', () => {
      // BMD-1242 AC3. The baseline has only a Low watercourse; a Medium one
      // is created. The Medium group cannot be in deficit.
      const { bands, statuses } = statusesFor(
        [{ type: CULVERT, units: 1 }],
        [retained(CULVERT, 1), created(DITCHES, 2)]
      )

      expect(bands).toContainEqual([DITCHES, 'Medium'])
      expect(statuses).toEqual({ medium: 'Met', low: 'Met', overall: 'Met' })
    })

    test('reads Met for a Low group that is only in post-intervention', () => {
      // BMD-1242 AC3. The baseline has only a Medium watercourse; a Low one
      // is created.
      const { bands, statuses } = statusesFor(
        [{ type: DITCHES, units: 4 }],
        [retained(DITCHES, 4), created(CULVERT, 0.5)]
      )

      expect(bands).toContainEqual([CULVERT, 'Low'])
      expect(statuses).toEqual({ medium: 'Met', low: 'Met', overall: 'Met' })
    })

    test('still fails the site on a group in baseline that is in deficit', () => {
      // BMD-1242 AC4 and AC5. The Low group is only in post-intervention and
      // reads Met, but the Medium watercourse in baseline is lost, so the
      // Medium group, and the site, are Not met as before.
      const { figures, statuses } = statusesFor(
        [{ type: DITCHES, units: 4 }],
        [created(CULVERT, 0.5)]
      )

      expect(figures.medium.deficit).toBe(-4)
      expect(statuses).toEqual({
        medium: 'Not met',
        low: 'Met',
        overall: 'Not met'
      })
    })
  })

  test('has no verdict when the baseline has no watercourses and no post-intervention file', () => {
    expect(
      watercourseTradingRuleStatuses(undefined, { watercourses: [] })
    ).toEqual(NONE)
    expect(watercourseTradingRuleStatuses(null)).toEqual(NONE)
  })

  test.each([
    ['no trading rules at all', { watercourses: [{ type: 'Ditches' }] }],
    [
      'trading rules for another module only',
      { tradingRules: {}, watercourses: [{}] }
    ]
  ])('has no verdict for %s', (_label, postIntervention) => {
    expect(
      watercourseTradingRuleStatuses(postIntervention, baselineWith('Medium'))
    ).toEqual(NONE)
  })

  test('reads a watercourse count from a report site model', () => {
    expect(
      watercourseTradingRuleStatuses(null, {
        documentCounts: { watercourses: 1 }
      })
    ).toEqual({ medium: null, low: null, overall: 'Not met' })
  })
})
