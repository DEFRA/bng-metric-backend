import { describe, expect, it } from 'vitest'

import { hasNoBaselineType, isBaselineRow } from './baseline-rows.js'

const row = (retention) => ({
  properties: { 'Retention Category': retention }
})

describe('isBaselineRow', () => {
  it.each(['Created', '1. Created', 'created'])('drops a %s row', (value) => {
    expect(isBaselineRow(row(value))).toBe(false)
  })

  it.each(['Retained', 'Enhanced', 'Lost', null])('keeps a %s row', (value) => {
    expect(isBaselineRow(row(value))).toBe(true)
  })
})

describe('hasNoBaselineType', () => {
  it.each([
    null,
    undefined,
    '',
    '  ',
    'Null',
    'N/A',
    '(no selection)',
    ' n/a '
  ])('reads %j as no type', (value) => {
    expect(hasNoBaselineType(value)).toBe(true)
  })

  it('reads a habitat type as a type', () => {
    expect(hasNoBaselineType('Modified grassland')).toBe(false)
  })
})
