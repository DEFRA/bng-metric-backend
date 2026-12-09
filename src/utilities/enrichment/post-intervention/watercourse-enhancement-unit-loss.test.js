// The watercourse enhancement unit loss error, checked through the
// post-intervention enrichment that sets it.

import { describe, expect, it } from 'vitest'

import { calculateWatercourseBaseline } from 'bng-library/metric'

import { rejectInvalidEnhancements } from '../../../validation/geopackage/post-intervention/reject-invalid-enhancements.js'
import { enrichPostInterventionDocumentWithUnits } from './enrich-post-intervention-units.js'
import { postInterventionEnrichOptions } from './post-intervention-enrich-options.js'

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

/** The baseline "R001": 100 m of Ditches in Moderate condition, priced. */
function baselineWatercourse() {
  return {
    featureId: PARENT_ID,
    ref: 'R001',
    type: 'Ditches',
    condition: 'Moderate',
    strategicSignificance: LOW,
    sizeMetres: PARENT_METRES,
    ...NO_ENCROACHMENT,
    units: calculateWatercourseBaseline(
      PARENT_METRES / METRES_PER_KM,
      'Ditches',
      'Moderate',
      NO_ENCROACHMENT.watercourseEncroachment,
      NO_ENCROACHMENT.riparianEncroachment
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
function importWatercourses(watercourses, parent = baselineWatercourse()) {
  const baseline = { watercourses: [parent] }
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

    it('compares an Enhanced watercourse drawn shorter with the whole length it enhances', () => {
      // Lost length is not deducted: 50 m drawn of a 100 m baseline is
      // compared with the whole baseline's units.
      const parent = baselineWatercourse()
      const enhanced = part('Enhanced', 50)

      importWatercourses([enhanced], parent)

      expect(enhanced.status).toBe('Complete')
      expect(enhanced.units).toBeLessThan(parent.units)
      expect(enhanced.enhancementUnitLoss).toBe(true)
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
