import { describe, expect, it } from 'vitest'

import {
  irreplaceableField,
  irreplaceableFromProps,
  markedNotIrreplaceable
} from './irreplaceable.js'

const COLUMN = 'Irreplaceable Habitat'

describe('irreplaceableFromProps', () => {
  it.each([
    ['Yes', true],
    [' yes ', true],
    ['No', false],
    ['', false],
    ['   ', false],
    [null, false]
  ])('reads %j as %s', (value, expected) => {
    expect(irreplaceableFromProps({ [COLUMN]: value })).toBe(expected)
  })
})

describe('irreplaceableField', () => {
  it('gives the status to spread onto a feature', () => {
    expect(irreplaceableField({ [COLUMN]: 'Yes' })).toEqual({
      irreplaceable: true
    })
    expect(irreplaceableField({ [COLUMN]: null })).toEqual({
      irreplaceable: false
    })
  })
})

describe('markedNotIrreplaceable', () => {
  it.each(['No', 'no', '  NO '])('is true for %j', (value) => {
    expect(markedNotIrreplaceable({ 'Irreplaceable Habitat': value })).toBe(
      true
    )
  })

  it.each(['Yes', '', '   ', null, 'Unknown', 0])(
    'is false for %j',
    (value) => {
      expect(markedNotIrreplaceable({ 'Irreplaceable Habitat': value })).toBe(
        false
      )
    }
  )
})
