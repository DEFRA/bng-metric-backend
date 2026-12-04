import { describe, expect, it } from 'vitest'

import { derivedBaselineLayers } from '../../../services/upload/save-upload-for-project.js'
import { ERROR_CODES } from '../errors.js'
import { filterLostPostInterventionLayers } from '../post-intervention/extract-post-intervention.js'
import { validateGeoPackageLayersGeos } from './index.js'
import { EDGE, HALF, X0, Y0, line, validLayers } from './test-fixtures.js'

// BMD-1109: a legacy post-intervention file is checked once and saved twice.
// The red line check holds each watercourse to the type of every document it
// is saved to, so it has to agree with the save path on which those are. The
// two decide it in different modules; this runs both on the same rows, so a
// change to either that the other does not follow fails here.
//
// The check does not say which documents it took a row to be in, so each row
// is probed with a line 8 m outside the red line: further than a ditch may
// lie (5 m), and within what a canal may (10 m).
//
//   baseline Ditches, proposed Canals   refused only if it is held to its
//                                       baseline type: saved to the baseline
//   baseline Canals, proposed Ditches   refused only if it is held to its
//                                       proposed type: saved post-intervention

const EIGHT_M_OUTSIDE = [
  [X0 + HALF, Y0 + HALF],
  [X0 + EDGE + 8, Y0 + HALF]
]
const LEGACY_POST_INTERVENTION = {
  variant: 'postIntervention',
  derivesBaseline: true
}

const watercourse = (retention, baselineType, proposedType) =>
  line(EIGHT_M_OUTSIDE, {
    fid: 1,
    'Parcel Ref': 'R001',
    'Retention Category': retention,
    'Baseline River Type': baselineType,
    'Proposed River Type': proposedType
  })

/** Which documents the save path puts the row in. */
function savedTo(feature) {
  const layers = { watercourses: [feature] }
  return {
    baseline: derivedBaselineLayers(layers).watercourses.length === 1,
    postIntervention:
      filterLostPostInterventionLayers(layers).watercourses.length === 1
  }
}

async function refused(feature) {
  const { errors } = await validateGeoPackageLayersGeos(
    validLayers({ watercourses: [feature] }),
    LEGACY_POST_INTERVENTION
  )
  return errors.some(
    (error) => error.code === ERROR_CODES.WATERCOURSES_OUTSIDE_REDLINE
  )
}

describe('the red line check and the save path agree on the documents a legacy watercourse is saved to', () => {
  // Each way the Retention Category column is written, and left blank.
  const RETENTIONS = [
    'Retained',
    'Enhanced',
    'Created',
    'Lost',
    '1. Retained',
    '2. Enhanced',
    '3. Created',
    '4. Lost',
    ' Lost ',
    'lost',
    'LOST',
    'created',
    '',
    null
  ]

  it.each(RETENTIONS)(
    'holds a row with Retention Category %j to its baseline type exactly when the baseline saves it',
    async (retention) => {
      const feature = watercourse(retention, 'Ditches', 'Canals')

      expect(await refused(feature)).toBe(savedTo(feature).baseline)
    }
  )

  it.each(RETENTIONS)(
    'holds a row with Retention Category %j to its proposed type exactly when the post-intervention document saves it',
    async (retention) => {
      const feature = watercourse(retention, 'Canals', 'Ditches')

      expect(await refused(feature)).toBe(savedTo(feature).postIntervention)
    }
  )

  // The probes above would agree with a save path that kept every row, or
  // none. These say what it does keep, so they are not agreeing on nothing.
  it('rests on a save path that puts each kind of row where the check expects', () => {
    const documents = (retention) =>
      savedTo(watercourse(retention, 'Ditches', 'Canals'))

    expect(documents('Retained')).toEqual({
      baseline: true,
      postIntervention: true
    })
    expect(documents('Enhanced')).toEqual({
      baseline: true,
      postIntervention: true
    })
    expect(documents('Created')).toEqual({
      baseline: false,
      postIntervention: true
    })
    expect(documents('Lost')).toEqual({
      baseline: true,
      postIntervention: false
    })
  })
})
