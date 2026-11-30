import { describe, expect, it } from 'vitest'

import { ERROR_CODES } from './errors.js'
import { checkIrreplaceableHabitats } from './irreplaceable-habitat-check.js'

const AREA_TABLE = 'Area Habitats Post-Intervention'
const VERTICAL_TABLE = 'Vertical Area Habitats Baseline'

const WOODLAND = 'Other woodland; broadleaved'
const GRASSLAND = 'Modified grassland'

function habitat(habitatType, irreplaceable, extra = {}) {
  return {
    properties: {
      fid: 1,
      'Baseline Habitat Type': habitatType,
      'Irreplaceable Habitat': irreplaceable,
      ...extra
    }
  }
}

const layers = (areas, verticalHabitats = []) => ({
  areas,
  verticalHabitats,
  layerTables: { areas: AREA_TABLE, verticalHabitats: VERTICAL_TABLE }
})

describe('checkIrreplaceableHabitats', () => {
  it.each(['No', 'no', '  NO  '])(
    'accepts a habitat that can be irreplaceable whose Irreplaceable Habitat is %j',
    (value) => {
      expect(
        checkIrreplaceableHabitats(layers([habitat(WOODLAND, value)]))
      ).toBeNull()
    }
  )

  // For a habitat that can be irreplaceable, anything but "No" is treated as
  // irreplaceable until the surveyor says otherwise.
  it.each(['Yes', '', '  ', null, 'Unknown', 1])(
    'refuses a habitat that can be irreplaceable whose Irreplaceable Habitat is %j',
    (value) => {
      expect(
        checkIrreplaceableHabitats(layers([habitat(WOODLAND, value)]))
      ).toMatchObject({
        code: ERROR_CODES.IRREPLACEABLE_HABITAT,
        details: { count: 1 }
      })
    }
  )

  it.each([
    'Other coniferous woodland',
    "Other Scot's pine woodland",
    'Other woodland; mixed',
    'Artificial saltmarshes and saline reedbeds',
    ' other woodland;  BROADLEAVED '
  ])('treats %j as a habitat that can be irreplaceable', (habitatType) => {
    expect(
      checkIrreplaceableHabitats(layers([habitat(habitatType, '')]))
    ).not.toBeNull()
  })

  it.each(['No', '', null])(
    'accepts a habitat that cannot be irreplaceable whose Irreplaceable Habitat is %j',
    (value) => {
      expect(
        checkIrreplaceableHabitats(layers([habitat(GRASSLAND, value)]))
      ).toBeNull()
    }
  )

  it('refuses a habitat that cannot be irreplaceable marked Yes', () => {
    expect(
      checkIrreplaceableHabitats(layers([habitat(GRASSLAND, 'Yes')]))
    ).toMatchObject({ code: ERROR_CODES.IRREPLACEABLE_HABITAT })
  })

  it('accepts a habitat created after the baseline, which has no Baseline Habitat Type', () => {
    expect(checkIrreplaceableHabitats(layers([habitat(null, null)]))).toBeNull()
  })

  it('refuses a vertical area habitat marked Yes', () => {
    expect(
      checkIrreplaceableHabitats(
        layers([], [habitat('Facade-bound green wall', 'Yes')])
      )
    ).toMatchObject({
      code: ERROR_CODES.IRREPLACEABLE_HABITAT,
      details: {
        sample: [{ layer: 'verticalHabitats', table: VERTICAL_TABLE }]
      }
    })
  })

  it('accepts a vertical area habitat left blank, as none can be irreplaceable', () => {
    expect(
      checkIrreplaceableHabitats(
        layers([], [habitat('Facade-bound green wall', '')])
      )
    ).toBeNull()
  })

  it('accepts a legacy file, which has no Irreplaceable Habitat column', () => {
    expect(
      checkIrreplaceableHabitats({
        areas: [{ properties: { fid: 1, 'Baseline Habitat Type': WOODLAND } }]
      })
    ).toBeNull()
  })

  it('accepts a file with no habitats', () => {
    expect(checkIrreplaceableHabitats({})).toBeNull()
  })

  it('refuses every irreplaceable habitat on both layers in one error, naming each', () => {
    const error = checkIrreplaceableHabitats(
      layers(
        [
          habitat(WOODLAND, 'Yes', { 'Parcel Ref': 'H001' }),
          habitat(WOODLAND, 'No', { fid: 2, 'Parcel Ref': 'H002' }),
          habitat(WOODLAND, '', { fid: 3, 'Parcel Ref': '' })
        ],
        [habitat('Ground based green wall', 'Yes', { 'Parcel Ref': 'V001' })]
      )
    )

    expect(error).toEqual({
      code: ERROR_CODES.IRREPLACEABLE_HABITAT,
      message:
        'One or more habitats are, or may be, irreplaceable. Irreplaceable Habitat must be "No" for every habitat that can be irreplaceable, and cannot be "Yes" for any, because the service does not accept irreplaceable habitats: Area Habitats Post-Intervention Habitat Ref H001, Area Habitats Post-Intervention fid 3, Vertical Area Habitats Baseline Habitat Ref V001',
      details: {
        count: 3,
        sample: [
          {
            layer: 'areas',
            table: AREA_TABLE,
            feature_ref: 'H001',
            fid: 1,
            idx: 0,
            habitat_type: WOODLAND
          },
          {
            layer: 'areas',
            table: AREA_TABLE,
            feature_ref: null,
            fid: 3,
            idx: 2,
            habitat_type: WOODLAND
          },
          {
            layer: 'verticalHabitats',
            table: VERTICAL_TABLE,
            feature_ref: 'V001',
            fid: 1,
            idx: 0,
            habitat_type: 'Ground based green wall'
          }
        ]
      }
    })
  })

  it('caps the habitats it lists, and says how many more there are', () => {
    const areas = Array.from({ length: 52 }, (_, i) =>
      habitat(WOODLAND, 'Yes', { fid: i + 1, 'Parcel Ref': `H${i + 1}` })
    )

    const error = checkIrreplaceableHabitats(layers(areas))

    expect(error.details.count).toBe(52)
    expect(error.details.sample).toHaveLength(50)
    expect(error.message).toMatch(/\(and 2 more\)$/)
  })
})
