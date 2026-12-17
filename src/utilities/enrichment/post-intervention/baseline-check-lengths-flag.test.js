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

  it('compares lengths exactly, with no rounding tolerance', () => {
    expect(
      flagsAfterImport(baselineWatercourse(), [
        linked('Enhanced', BASELINE_METRES + 0.001)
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
