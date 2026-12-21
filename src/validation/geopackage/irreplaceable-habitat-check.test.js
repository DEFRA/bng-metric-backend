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

const TREE_TABLE = 'Individual Trees Baseline'

const layers = (areas, verticalHabitats = [], trees = []) => ({
  areas,
  verticalHabitats,
  trees,
  layerTables: {
    areas: AREA_TABLE,
    verticalHabitats: VERTICAL_TABLE,
    trees: TREE_TABLE
  }
})

function tree(irreplaceable, extra = {}) {
  return {
    properties: {
      fid: 1,
      'Habitat Ref': 'T001',
      'Baseline Rural or Urban Tree': 'Urban tree',
      'Irreplaceable Habitat': irreplaceable,
      ...extra
    }
  }
}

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

  it.each(['No', 'no', '  NO  '])(
    'accepts a tree whose Irreplaceable Habitat is %j',
    (value) => {
      expect(
        checkIrreplaceableHabitats(layers([], [], [tree(value)]))
      ).toBeNull()
    }
  )

  // Every tree can be irreplaceable, an ancient or veteran tree, so for a
  // tree the column must say "No", whatever its type: a newly planted tree,
  // with no Rural or Urban Tree, included.
  it.each([
    ['Yes', 'Urban tree'],
    ['', 'Rural tree'],
    [null, 'Urban tree'],
    ['Unknown', 'Rural tree'],
    [1, 'Urban tree'],
    ['', 'N/A']
  ])(
    'refuses a tree whose Irreplaceable Habitat is %j (%s), naming it by its Habitat Ref and type',
    (value, setting) => {
      expect(
        checkIrreplaceableHabitats(
          layers(
            [],
            [],
            [tree(value, { 'Baseline Rural or Urban Tree': setting })]
          )
        )
      ).toMatchObject({
        code: ERROR_CODES.IRREPLACEABLE_HABITAT,
        details: {
          count: 1,
          sample: [
            {
              layer: 'trees',
              table: TREE_TABLE,
              feature_ref: 'T001',
              habitat_type: setting
            }
          ]
        }
      })
    }
  )

  it('refuses habitats and trees in one error', () => {
    const error = checkIrreplaceableHabitats(
      layers(
        [habitat(WOODLAND, 'Yes', { 'Habitat Ref': 'H001' })],
        [],
        [tree('')]
      )
    )

    expect(error.details.count).toBe(2)
    expect(error.message).toMatch(
      /Area Habitats Post-Intervention Habitat Ref H001, Individual Trees Baseline Habitat Ref T001$/
    )
  })

  // BMD-1255: from template version 1.1 a post-intervention row holds no
  // Irreplaceable Habitat column. It takes its parent's answer, checked on the
  // parent; with no parent, or as a Newly Planted tree, it takes none.
  it('accepts a tree or habitat whose table holds no answer for it', () => {
    const noAnswer = (feature) => {
      const { 'Irreplaceable Habitat': _, ...properties } = feature.properties
      return { properties }
    }
    expect(
      checkIrreplaceableHabitats(
        layers(
          [noAnswer(habitat(WOODLAND, null))],
          [],
          [noAnswer(tree(null, { Category: 'Newly Planted' }))]
        )
      )
    ).toBeNull()
  })

  it('still refuses a tree whose answer is left blank', () => {
    expect(checkIrreplaceableHabitats(layers([], [], [tree(null)]))).toMatchObject(
      { code: ERROR_CODES.IRREPLACEABLE_HABITAT }
    )
  })

  it('accepts a file with no habitats', () => {
    expect(checkIrreplaceableHabitats({})).toBeNull()
  })

  it('refuses every irreplaceable habitat on both layers in one error, naming each', () => {
    const error = checkIrreplaceableHabitats(
      layers(
        [
          habitat(WOODLAND, 'Yes', { 'Habitat Ref': 'H001' }),
          habitat(WOODLAND, 'No', { fid: 2, 'Habitat Ref': 'H002' }),
          habitat(WOODLAND, '', { fid: 3, 'Habitat Ref': '' })
        ],
        [habitat('Ground based green wall', 'Yes', { 'Habitat Ref': 'V001' })]
      )
    )

    expect(error).toEqual({
      code: ERROR_CODES.IRREPLACEABLE_HABITAT,
      message:
        'One or more habitats or trees are, or may be, irreplaceable. Irreplaceable Habitat must be "No" for every tree and every habitat that can be irreplaceable, and cannot be "Yes" for any, because the service does not accept irreplaceable habitats: Area Habitats Post-Intervention Habitat Ref H001, Area Habitats Post-Intervention fid 3, Vertical Area Habitats Baseline Habitat Ref V001',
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
      habitat(WOODLAND, 'Yes', { fid: i + 1, 'Habitat Ref': `H${i + 1}` })
    )

    const error = checkIrreplaceableHabitats(layers(areas))

    expect(error.details.count).toBe(52)
    expect(error.details.sample).toHaveLength(50)
    expect(error.message).toMatch(/\(and 2 more\)$/)
  })
})
