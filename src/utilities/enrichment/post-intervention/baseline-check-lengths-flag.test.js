import { describe, expect, it } from 'vitest'

import {
  applyBaselineCheckLengthsFlags,
  baselineWatercourseFlagsWithCheckLengths
} from './baseline-check-lengths-flag.js'

const PARENT_ID = 'cc0e8400-e29b-41d4-a716-446655440003'
const OTHER_PARENT_ID = 'cc0e8400-e29b-41d4-a716-446655440004'

// Jamie Hannah's worked example (BMD-1244): 0.1286 km enhanced to 0.1439 km.
const BASELINE_METRES = 128.6
const ENHANCED_METRES = 143.9

function baselineWatercourse(overrides = {}) {
  return {
    featureId: PARENT_ID,
    ref: 'W1',
    type: 'Other rivers and streams',
    condition: 'Moderate',
    sizeMetres: BASELINE_METRES,
    orangeFlags: [],
    ...overrides
  }
}

function linked(retentionCategory, sizeMetres, parentFeatureId = PARENT_ID) {
  return { parentFeatureId, retentionCategory, sizeMetres }
}

function flagsAfterImport(baseline, postInterventionWatercourses) {
  const baselineDocument = { watercourses: [baseline] }
  applyBaselineCheckLengthsFlags(baselineDocument, {
    watercourses: postInterventionWatercourses
  })
  return baselineDocument.watercourses[0].orangeFlags
}

describe('applyBaselineCheckLengthsFlags (BMD-1244)', () => {
  it('saves FLAG11 on a baseline watercourse wholly enhanced to a longer length (AC1, scenario A)', () => {
    expect(
      flagsAfterImport(baselineWatercourse(), [
        linked('Enhanced', ENHANCED_METRES)
      ])
    ).toEqual(['FLAG11'])
  })

  it('totals every enhanced watercourse linked to the baseline one', () => {
    expect(
      flagsAfterImport(baselineWatercourse(), [
        linked('Enhanced', 70),
        linked('Enhanced', 70)
      ])
    ).toEqual(['FLAG11'])
  })

  it.each([
    ['equal to', BASELINE_METRES],
    ['shorter than', 100]
  ])(
    'saves no FLAG11 when the enhanced length is %s the baseline length (AC2)',
    (_label, enhancedMetres) => {
      expect(
        flagsAfterImport(baselineWatercourse(), [
          linked('Enhanced', enhancedMetres)
        ])
      ).toEqual([])
    }
  )

  it('saves no FLAG11 for pieces split from their parent that sum to its length but for floating-point error', () => {
    // 64.3 + 64.30000000000001 is longer than 128.6 in binary floating point.
    const sum = 64.3 + 64.30000000000001
    expect(sum).toBeGreaterThan(BASELINE_METRES)

    expect(
      flagsAfterImport(baselineWatercourse(), [
        linked('Enhanced', 64.3),
        linked('Enhanced', 64.30000000000001)
      ])
    ).toEqual([])
  })

  it('saves no FLAG11 within the 0.01 m length tolerance the lineage rules use, and does beyond it', () => {
    expect(
      flagsAfterImport(baselineWatercourse(), [
        linked('Enhanced', BASELINE_METRES + 0.01)
      ])
    ).toEqual([])
    expect(
      flagsAfterImport(baselineWatercourse(), [
        linked('Enhanced', BASELINE_METRES + 0.011)
      ])
    ).toEqual(['FLAG11'])
  })

  it('saves no FLAG11 when some of the watercourse is retained (the red flag, out of scope)', () => {
    expect(
      flagsAfterImport(baselineWatercourse(), [
        linked('Retained', 10),
        linked('Enhanced', ENHANCED_METRES)
      ])
    ).toEqual([])
  })

  it('does not count created watercourses or those linked to another baseline watercourse', () => {
    expect(
      flagsAfterImport(baselineWatercourse(), [
        linked('Enhanced', 100),
        linked('Created', 100),
        linked('Enhanced', 100, OTHER_PARENT_ID)
      ])
    ).toEqual([])
  })

  it('saves no FLAG11 on a baseline watercourse with nothing linked to it', () => {
    expect(flagsAfterImport(baselineWatercourse(), [])).toEqual([])
  })

  it('saves FLAG11 alongside the flags the watercourse already raises, in code order (AC4)', () => {
    expect(
      flagsAfterImport(
        baselineWatercourse({
          type: 'Ditches',
          condition: 'Fairly Good',
          orangeFlags: ['FLAG7']
        }),
        [linked('Enhanced', ENHANCED_METRES)]
      )
    ).toEqual(['FLAG7', 'FLAG11'])
  })

  it('clears a FLAG11 the replacement data no longer raises (AC5)', () => {
    expect(
      flagsAfterImport(
        baselineWatercourse({ orangeFlags: ['FLAG7', 'FLAG11'] }),
        [linked('Enhanced', 100)]
      )
    ).toEqual(['FLAG7'])
  })

  it('works FLAG11 out for each baseline watercourse independently', () => {
    const ids = {
      grown: 'cc0e8400-e29b-41d4-a716-446655440011',
      partlyRetained: 'cc0e8400-e29b-41d4-a716-446655440012',
      shortened: 'cc0e8400-e29b-41d4-a716-446655440013',
      stale: 'cc0e8400-e29b-41d4-a716-446655440014',
      unlinked: 'cc0e8400-e29b-41d4-a716-446655440015',
      lastGrown: 'cc0e8400-e29b-41d4-a716-446655440016'
    }
    const baselineDocument = {
      watercourses: [
        baselineWatercourse({ featureId: ids.grown, ref: 'W1' }),
        baselineWatercourse({ featureId: ids.partlyRetained, ref: 'W2' }),
        baselineWatercourse({ featureId: ids.shortened, ref: 'W3' }),
        baselineWatercourse({
          featureId: ids.stale,
          ref: 'W4',
          orangeFlags: ['FLAG11']
        }),
        baselineWatercourse({ featureId: ids.unlinked, ref: 'W5' }),
        baselineWatercourse({
          featureId: ids.lastGrown,
          ref: 'W6',
          type: 'Ditches',
          condition: 'Fairly Poor',
          orangeFlags: ['FLAG7']
        })
      ]
    }

    applyBaselineCheckLengthsFlags(baselineDocument, {
      watercourses: [
        linked('Enhanced', ENHANCED_METRES, ids.grown),
        // Retained length on one parent suppresses its own flag only.
        linked('Retained', 10, ids.partlyRetained),
        linked('Enhanced', ENHANCED_METRES, ids.partlyRetained),
        linked('Enhanced', 100, ids.shortened),
        linked('Enhanced', BASELINE_METRES, ids.stale),
        linked('Enhanced', 100, ids.lastGrown),
        linked('Enhanced', 100, ids.lastGrown)
      ]
    })

    expect(
      Object.fromEntries(
        baselineDocument.watercourses.map(({ ref, orangeFlags }) => [
          ref,
          orangeFlags
        ])
      )
    ).toEqual({
      W1: ['FLAG11'],
      W2: [],
      W3: [],
      W4: [],
      W5: [],
      W6: ['FLAG7', 'FLAG11']
    })
  })

  it('leaves a baseline with no watercourses alone', () => {
    const baselineDocument = { habitats: [] }
    applyBaselineCheckLengthsFlags(baselineDocument, { watercourses: [] })
    expect(baselineDocument).toEqual({ habitats: [] })
  })
})

describe('baselineWatercourseFlagsWithCheckLengths', () => {
  it('works FLAG11 out for one watercourse without changing it', () => {
    const watercourse = baselineWatercourse({ orangeFlags: ['FLAG7'] })

    expect(
      baselineWatercourseFlagsWithCheckLengths(watercourse, {
        watercourses: [linked('Enhanced', ENHANCED_METRES)]
      })
    ).toEqual(['FLAG7', 'FLAG11'])
    expect(watercourse.orangeFlags).toEqual(['FLAG7'])
  })

  it('raises nothing when there is no post-intervention document', () => {
    expect(
      baselineWatercourseFlagsWithCheckLengths(baselineWatercourse(), undefined)
    ).toEqual([])
  })
})
