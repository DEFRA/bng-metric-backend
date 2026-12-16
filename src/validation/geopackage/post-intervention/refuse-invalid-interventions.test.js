import { describe, expect, it } from 'vitest'

import { ERROR_CODES } from '../errors.js'
import { SAMPLE_CAP } from '../offenders.js'
import { refuseInvalidInterventions } from './refuse-invalid-interventions.js'

function row(ref, retention, extra = {}) {
  return {
    properties: {
      'Habitat Ref': ref,
      'Retention Category': retention,
      ...extra
    }
  }
}

function tree(ref, retention) {
  return { properties: { 'Habitat Ref': ref, 'Retention Category': retention } }
}

describe('refuseInvalidInterventions', () => {
  it('passes rows that are Retained, Created or Enhanced', () => {
    expect(
      refuseInvalidInterventions({
        areas: [row('H1', 'Retained'), row('H2', 'Created')],
        verticalHabitats: [row('V1', 'Enhanced')],
        hedgerows: [row('HG1', 'Retained')],
        watercourses: [row('R1', ' Enhanced ')],
        trees: [tree('T1', 'Created')]
      })
    ).toBeNull()
  })

  it('passes a listed intervention type in another case, as the text values gate does', () => {
    expect(
      refuseInvalidInterventions({
        areas: [row('H1', 'created'), row('H2', 'RETAINED')],
        trees: [tree('T1', 'Enhanced ')]
      })
    ).toBeNull()
  })

  it('passes a file with no feature layers', () => {
    expect(refuseInvalidInterventions({})).toBeNull()
    expect(refuseInvalidInterventions(undefined)).toBeNull()
  })

  it.each([
    ['areas', 'habitats', row('H1', null), 'H1'],
    ['verticalHabitats', 'verticalHabitats', row('V1', ''), 'V1'],
    ['hedgerows', 'hedgerows', row('HG1', '(no selection)'), 'HG1'],
    ['watercourses', 'watercourses', row('R1', 'Removed'), 'R1'],
    ['hedgerows', 'hedgerows', row('HG1', 'Lost'), 'HG1'],
    ['areas', 'habitats', row('H1', '1. Created'), 'H1'],
    ['trees', 'trees', tree('T1', undefined), 'T1']
  ])(
    'refuses a row of %s with no valid intervention type, naming it in the %s layer',
    (readAs, layer, feature, ref) => {
      const error = refuseInvalidInterventions({ [readAs]: [feature] })

      expect(error).toEqual({
        code: ERROR_CODES.INTERVENTION_TYPE_INVALID,
        message: expect.stringContaining(`Feature Ref ${ref}`),
        details: {
          count: 1,
          sample: [{ layer, idx: 0, feature_ref: ref }]
        }
      })
    }
  )

  it('names every offender across layers in one error, in layer order, with its position and fid', () => {
    const error = refuseInvalidInterventions({
      trees: [tree('T1', null)],
      areas: [row('H1', 'Created'), row('H2', null, { fid: 7 })],
      hedgerows: [row('HG1', '')]
    })

    expect(error.details).toEqual({
      count: 3,
      sample: [
        { layer: 'habitats', idx: 1, fid: 7, feature_ref: 'H2' },
        { layer: 'hedgerows', idx: 0, feature_ref: 'HG1' },
        { layer: 'trees', idx: 0, feature_ref: 'T1' }
      ]
    })
  })

  it('names a row with no ref by its layer and fid', () => {
    const error = refuseInvalidInterventions({
      watercourses: [row(null, null, { fid: 12 })]
    })

    expect(error.details.sample).toEqual([
      { layer: 'watercourses', idx: 0, fid: 12, feature_ref: null }
    ])
    expect(error.message).toContain('watercourses fid 12')
  })

  it('names the table of a BNG Service template file, as the other checks do', () => {
    const error = refuseInvalidInterventions({
      areas: [row('H1', null)],
      watercourses: [row(null, null, { fid: 3 })],
      layerTables: {
        areas: 'Habitats Post-Intervention',
        watercourses: 'Watercourses Post-Intervention'
      }
    })

    expect(error.details.sample).toEqual([
      {
        layer: 'habitats',
        table: 'Habitats Post-Intervention',
        idx: 0,
        feature_ref: 'H1'
      },
      {
        layer: 'watercourses',
        table: 'Watercourses Post-Intervention',
        idx: 0,
        fid: 3,
        feature_ref: null
      }
    ])
    expect(error.message).toContain('Watercourses Post-Intervention fid 3')
  })

  it('caps the sample and says how many more there are', () => {
    const areas = Array.from({ length: SAMPLE_CAP + 2 }, (_, index) =>
      row(`H${index + 1}`, null)
    )

    const error = refuseInvalidInterventions({ areas })

    expect(error.details.count).toBe(SAMPLE_CAP + 2)
    expect(error.details.sample).toHaveLength(SAMPLE_CAP)
    expect(error.message).toMatch(/\(and 2 more\)$/)
  })
})
