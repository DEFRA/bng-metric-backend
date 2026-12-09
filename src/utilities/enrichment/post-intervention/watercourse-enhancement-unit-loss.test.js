// The watercourse enhancement unit loss error, checked through the
// post-intervention enrichment that sets it.

import { describe, expect, it } from 'vitest'

import { calculateWatercourseBaseline } from 'bng-library/metric'

import { rejectInvalidEnhancements } from '../../../validation/geopackage/post-intervention/reject-invalid-enhancements.js'
import { enrichPostInterventionDocumentWithUnits } from './enrich-post-intervention-units.js'
import {
  buildBaselineLinearLengthByRef,
  withEnhancedWatercourseShares
} from './linear-baseline-length-by-ref.js'
import { postInterventionEnrichOptions } from './post-intervention-enrich-options.js'
import { rederivePostInterventionFromBaseline } from './resync-post-intervention-baseline.js'
import { comparedBaselineUnits } from './watercourse-enhancement-unit-loss.js'

const PARENT_ID = '11111111-1111-4111-8111-111111111111'
const NO_ENCROACHMENT = {
  watercourseEncroachment: 'No Encroachment',
  riparianEncroachment: 'No Encroachment/No Encroachment'
}
const LOW = 'Low'
const PARENT_METRES = 100
const METRES_PER_KM = 1000
// Encroachment so heavy that it takes the enhancement's units below the
// baseline's.
const MAJOR_ENCROACHMENT = {
  watercourseEncroachment: 'Major',
  riparianEncroachment: 'Major/Major'
}

/**
 * The baseline "R001": 100 m of Ditches in Moderate condition, priced, with
 * no encroachment unless given another.
 */
function baselineWatercourse(encroachment = NO_ENCROACHMENT) {
  return {
    featureId: PARENT_ID,
    ref: 'R001',
    type: 'Ditches',
    condition: 'Moderate',
    strategicSignificance: LOW,
    sizeMetres: PARENT_METRES,
    ...encroachment,
    units: calculateWatercourseBaseline(
      PARENT_METRES / METRES_PER_KM,
      'Ditches',
      'Moderate',
      encroachment.watercourseEncroachment,
      encroachment.riparianEncroachment
    ).units,
    status: 'Complete'
  }
}

let nextId = 0

/** A post-intervention part of "R001", enhanced to Good unless overridden. */
function part(retentionCategory, sizeMetres, proposed = {}) {
  nextId += 1
  const baselineSide = {
    type: 'Ditches',
    condition: 'Moderate',
    strategicSignificance: LOW,
    ...NO_ENCROACHMENT
  }
  return {
    featureId: `22222222-2222-4222-8222-${String(nextId).padStart(12, '0')}`,
    parentFeatureId: PARENT_ID,
    ref: 'R001',
    retentionCategory,
    properties: {},
    sizeMetres,
    units: null,
    status: 'Incomplete',
    baseline: baselineSide,
    proposed:
      retentionCategory === 'Enhanced'
        ? {
            ...baselineSide,
            condition: 'Good',
            advanceYears: 0,
            delayYears: 0,
            ...proposed
          }
        : { ...baselineSide }
  }
}

/** Enrich, as an import does after the enhancement rules have run. */
function importWatercourses(watercourses, ...parents) {
  const baseline = {
    watercourses: parents.length > 0 ? parents : [baselineWatercourse()]
  }
  const doc = { habitats: [], hedgerows: [], watercourses }
  rejectInvalidEnhancements(doc)
  enrichPostInterventionDocumentWithUnits(
    doc,
    undefined,
    postInterventionEnrichOptions(baseline)
  )
  return doc
}

describe('the watercourse enhancement unit loss error', () => {
  describe('units less than the baseline units', () => {
    it('saves the error on a Complete habitat whose units still count', () => {
      const parent = baselineWatercourse()
      const enhanced = part('Enhanced', PARENT_METRES, MAJOR_ENCROACHMENT)

      const doc = importWatercourses([enhanced], parent)

      expect(enhanced.units).toBeGreaterThan(0)
      expect(enhanced.units).toBeLessThan(parent.units)
      expect(enhanced.status).toBe('Complete')
      expect(enhanced.enhancementUnitLoss).toBe(true)
      expect(enhanced.proposed).toMatchObject({
        type: 'Ditches',
        condition: 'Good',
        ...MAJOR_ENCROACHMENT
      })
      expect(doc.units.watercoursesTotal).toBeCloseTo(enhanced.units, 10)
      expect(
        doc.tradingRules.watercourses.habitats[0].netUnitChange
      ).toBeCloseTo(enhanced.units - parent.units, 10)
    })

    it('raises it on a watercourse matched to its baseline by ref', () => {
      const enhanced = part('Enhanced', PARENT_METRES, MAJOR_ENCROACHMENT)
      delete enhanced.parentFeatureId

      importWatercourses([enhanced])

      expect(enhanced.status).toBe('Complete')
      expect(enhanced.enhancementUnitLoss).toBe(true)
    })
  })

  describe('units equal to or greater than the baseline units', () => {
    it('raises no error when the units are greater', () => {
      const parent = baselineWatercourse()
      const enhanced = part('Enhanced', PARENT_METRES)

      importWatercourses([enhanced], parent)

      expect(enhanced.status).toBe('Complete')
      expect(enhanced.units).toBeGreaterThan(parent.units)
      expect(enhanced.enhancementUnitLoss).toBe(false)
    })

    it('raises no error when the units are equal', () => {
      const probe = part('Enhanced', PARENT_METRES, MAJOR_ENCROACHMENT)
      importWatercourses([probe])
      const parent = { ...baselineWatercourse(), units: probe.units }
      const enhanced = part('Enhanced', PARENT_METRES, MAJOR_ENCROACHMENT)

      importWatercourses([enhanced], parent)

      expect(enhanced.units).toBe(parent.units)
      expect(enhanced.enhancementUnitLoss).toBe(false)
    })
  })

  describe('the baseline units for the length being enhanced', () => {
    it('takes the length the Retained parts leave, not the whole baseline', () => {
      // 100 m kept 40 m, so 60 m is enhanced: compared with 60% of the
      // baseline's units, which the enhancement's units exceed, though they
      // fall short of the whole baseline's.
      const parent = baselineWatercourse()
      const retained = part('Retained', 40)
      const enhanced = part('Enhanced', 60)

      importWatercourses([retained, enhanced], parent)

      expect(enhanced.units).toBeLessThan(parent.units)
      expect(enhanced.units).toBeGreaterThan(parent.units * 0.6)
      expect(enhanced.enhancementUnitLoss).toBe(false)
      expect(retained.enhancementUnitLoss).toBe(false)
    })

    it('compares an Enhanced watercourse drawn shorter with its drawn length, the rest being lost', () => {
      // 50 m drawn of a 100 m baseline is compared with half the baseline's
      // units, which its units exceed, though they fall short of the whole.
      const parent = baselineWatercourse()
      const enhanced = part('Enhanced', 50)

      importWatercourses([enhanced], parent)

      expect(enhanced.status).toBe('Complete')
      expect(enhanced.units).toBeLessThan(parent.units)
      expect(enhanced.units).toBeGreaterThan(parent.units * 0.5)
      expect(enhanced.enhancementUnitLoss).toBe(false)
    })

    it('raises it on a watercourse drawn shorter whose units fall below its drawn length', () => {
      const parent = baselineWatercourse()
      const enhanced = part('Enhanced', 50, MAJOR_ENCROACHMENT)

      importWatercourses([enhanced], parent)

      expect(enhanced.units).toBeLessThan(parent.units * 0.5)
      expect(enhanced.enhancementUnitLoss).toBe(true)
    })

    it('checks each of unequal Enhanced siblings against its own share', () => {
      // 30 m and 70 m share the 100 m by drawn length: 30% and 70% of the
      // baseline's units. Only the encroached one falls below its share.
      const parent = baselineWatercourse()
      const clear = part('Enhanced', 30)
      const encroached = part('Enhanced', 70, MAJOR_ENCROACHMENT)

      importWatercourses([clear, encroached], parent)

      expect(clear.units).toBeGreaterThan(parent.units * 0.3)
      expect(clear.enhancementUnitLoss).toBe(false)
      expect(encroached.units).toBeLessThan(parent.units * 0.7)
      expect(encroached.units).toBeGreaterThan(parent.units * 0.3)
      expect(encroached.enhancementUnitLoss).toBe(true)
    })

    it.each([
      ['breaks the enhancement rules', { condition: 'Poor' }],
      ['is missing an attribute its units need', { riparianEncroachment: null }]
    ])(
      'keeps an ineligible sibling’s share when one %s',
      (_case, ineligibleProposed) => {
        // 30 m and 140 m share the 100 m by drawn length, so the re-meandered
        // 140 m part is compared with 140/170 of the baseline's units (0.66),
        // which its 0.77 exceeds. Leaving out the ineligible 30 m would give
        // it the whole baseline's 0.80, and an error.
        const parent = baselineWatercourse()
        const ineligible = part('Enhanced', 30, ineligibleProposed)
        const remeandered = part('Enhanced', 140, {
          watercourseEncroachment: 'Major'
        })

        importWatercourses([ineligible, remeandered], parent)

        expect(ineligible.status).toBe('Incomplete')
        expect(ineligible.enhancementUnitLoss).toBe(false)
        expect(remeandered.status).toBe('Complete')
        expect(remeandered.units).toBeGreaterThan((parent.units * 140) / 170)
        expect(remeandered.units).toBeLessThan(parent.units)
        expect(remeandered.enhancementUnitLoss).toBe(false)
      }
    )

    it('finds a linked watercourse’s baseline by its parent, not its ref', () => {
      // The child carries the other baseline's ref. Looked up by ref, each
      // would be compared with the wrong baseline's units.
      const OTHER_ID = '33333333-3333-4333-8333-333333333333'
      const parent = baselineWatercourse()
      const other = {
        ...baselineWatercourse(),
        featureId: OTHER_ID,
        ref: 'R002',
        units: parent.units * 10
      }
      const toParent = { ...part('Enhanced', PARENT_METRES), ref: 'R002' }
      const toOther = {
        ...part('Enhanced', PARENT_METRES),
        parentFeatureId: OTHER_ID,
        ref: 'R001'
      }

      importWatercourses([toParent, toOther], parent, other)

      expect(toParent.enhancementUnitLoss).toBe(false)
      expect(toOther.units).toBeLessThan(other.units)
      expect(toOther.enhancementUnitLoss).toBe(true)
    })

    it('compares a legacy watercourse with no parent, beside a Retained one, with its whole baseline up to its drawn length', () => {
      // A legacy upload has no shares: it matches by ref, and the Retained
      // 40 m takes nothing from the 60 m Enhanced part's baseline figure.
      const parent = baselineWatercourse()
      const retained = part('Retained', 40)
      const enhanced = part('Enhanced', 60, MAJOR_ENCROACHMENT)
      delete retained.parentFeatureId
      delete enhanced.parentFeatureId

      importWatercourses([retained, enhanced], parent)

      expect(enhanced.status).toBe('Complete')
      expect(enhanced.units).toBeLessThan(parent.units * 0.6)
      expect(enhanced.enhancementUnitLoss).toBe(true)
      expect(retained.enhancementUnitLoss).toBe(false)
    })
  })

  // The ticket's worked examples, for a 100 m baseline ditch worth 2.00 units.
  describe('the baseline units compared with: the shorter of the share and the drawn length', () => {
    const WORKED_UNITS = 2

    function compared(...sizes) {
      const parent = { ...baselineWatercourse(), units: WORKED_UNITS }
      const parts = sizes.map(([category, metres]) => part(category, metres))
      const lengths = withEnhancedWatercourseShares(
        buildBaselineLinearLengthByRef([], [parent]),
        parts
      )
      return parts
        .filter((feature) => feature.retentionCategory === 'Enhanced')
        .map((feature) => comparedBaselineUnits(feature, lengths, [parent]))
    }

    it.each([
      ['one part drawn at 100 m', [['Enhanced', 100]], [2]],
      ['one part re-meandered to 150 m', [['Enhanced', 150]], [2]],
      ['one part drawn at 60 m', [['Enhanced', 60]], [1.2]],
      [
        'a Retained 40 m and an Enhanced part re-meandered to 80 m',
        [
          ['Retained', 40],
          ['Enhanced', 80]
        ],
        [1.2]
      ],
      [
        'two parts drawn at 30 m and 50 m',
        [
          ['Enhanced', 30],
          ['Enhanced', 50]
        ],
        [0.6, 1]
      ],
      [
        'a straight 30 m part and one re-meandered to 120 m',
        [
          ['Enhanced', 30],
          ['Enhanced', 120]
        ],
        [0.4, 1.6]
      ]
    ])('%s', (_case, sizes, expected) => {
      const units = compared(...sizes)
      expect(units).toHaveLength(expected.length)
      units.forEach((value, i) => expect(value).toBeCloseTo(expected[i], 10))
    })
  })

  describe('after a baseline edit', () => {
    it('is checked again against the edited baseline’s units', () => {
      // Imported over a heavily encroached baseline, the enhancement gains;
      // the baseline edited to no encroachment is worth more than it.
      const encroachedParent = baselineWatercourse(MAJOR_ENCROACHMENT)
      const enhanced = {
        ...part('Enhanced', PARENT_METRES, MAJOR_ENCROACHMENT),
        templateTable: 'Watercourses',
        baseline: { ...part('Enhanced', 0).baseline, ...MAJOR_ENCROACHMENT }
      }
      const doc = {
        template: 'bng-service',
        habitats: [],
        hedgerows: [],
        watercourses: [enhanced]
      }
      const previousBaseline = { watercourses: [encroachedParent] }
      enrichPostInterventionDocumentWithUnits(
        doc,
        undefined,
        postInterventionEnrichOptions(previousBaseline)
      )
      expect(enhanced.enhancementUnitLoss).toBe(false)

      const editedParent = baselineWatercourse()
      const rederived = rederivePostInterventionFromBaseline(doc, {
        baseline: { watercourses: [editedParent] },
        previousBaseline
      })

      const [edited] = rederived.watercourses
      expect(edited.status).toBe('Complete')
      expect(edited.units).toBeLessThan(editedParent.units)
      expect(edited.enhancementUnitLoss).toBe(true)
    })
  })

  describe('not eligible for the units check', () => {
    it('raises no error on an enhancement that breaks the enhancement rules', () => {
      const enhanced = part('Enhanced', PARENT_METRES, { condition: 'Poor' })

      importWatercourses([enhanced])

      expect(enhanced.invalidEnhancement).toEqual(expect.any(String))
      expect(enhanced.status).toBe('Incomplete')
      expect(enhanced.enhancementUnitLoss).toBe(false)
    })

    it('raises no error when an attribute its units need is missing', () => {
      const enhanced = part('Enhanced', PARENT_METRES, {
        ...MAJOR_ENCROACHMENT,
        riparianEncroachment: null
      })

      importWatercourses([enhanced])

      expect(enhanced.status).toBe('Incomplete')
      expect(enhanced.units).toBeNull()
      expect(enhanced.enhancementUnitLoss).toBe(false)
    })

    it('raises no error when the baseline watercourse has no units', () => {
      const enhanced = part('Enhanced', PARENT_METRES, MAJOR_ENCROACHMENT)

      importWatercourses([enhanced], { ...baselineWatercourse(), units: null })

      expect(enhanced.status).toBe('Complete')
      expect(enhanced.enhancementUnitLoss).toBe(false)
    })

    it('raises none on a Created watercourse', () => {
      const created = part('Created', PARENT_METRES)
      created.proposed = {
        ...created.proposed,
        advanceYears: 0,
        delayYears: 0,
        ...MAJOR_ENCROACHMENT
      }

      importWatercourses([created])

      expect(created.status).toBe('Complete')
      expect(created.enhancementUnitLoss).toBe(false)
    })
  })
})
