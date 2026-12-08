import { describe, expect, it } from 'vitest'

import { MAX_YEARS, MAX_YEARS_PLUS } from 'bng-library/metric'

import {
  buildAdvanceDelayFields,
  GPKG_NOT_APPLICABLE,
  parseProposedAdvanceDelayYears
} from './extract-post-intervention-sub-objects.js'

describe('parseProposedAdvanceDelayYears', () => {
  it.each([null, undefined, '', '   ', '\t'])(
    'preserves missing value %j as null',
    (value) => {
      expect(parseProposedAdvanceDelayYears(value)).toBeNull()
    }
  )

  it('returns finite numbers verbatim and null for non-finite numbers', () => {
    expect(parseProposedAdvanceDelayYears(2)).toBe(2)
    expect(parseProposedAdvanceDelayYears(Number.NaN)).toBeNull()
    expect(parseProposedAdvanceDelayYears(Number.POSITIVE_INFINITY)).toBeNull()
  })

  it('maps N/A strings to null and MAX_YEARS_PLUS to MAX_YEARS', () => {
    expect(parseProposedAdvanceDelayYears(GPKG_NOT_APPLICABLE)).toBeNull()
    expect(parseProposedAdvanceDelayYears(' n/a ')).toBeNull()
    expect(parseProposedAdvanceDelayYears(MAX_YEARS_PLUS)).toBe(MAX_YEARS)
  })

  it('parses numeric strings and rejects unparseable values', () => {
    expect(parseProposedAdvanceDelayYears('3')).toBe(3)
    expect(parseProposedAdvanceDelayYears('not-a-number')).toBeNull()
  })

  it('returns null for unsupported types', () => {
    expect(parseProposedAdvanceDelayYears({})).toBeNull()
  })
})

describe('parseProposedAdvanceDelayYears with a value for a blank (BMD-1207)', () => {
  it.each([null, undefined, '', '   ', '\t'])(
    'gives the blank value for %j',
    (value) => {
      expect(parseProposedAdvanceDelayYears(value, 0)).toBe(0)
    }
  )

  it.each([GPKG_NOT_APPLICABLE, 'not-a-number', Number.NaN, {}])(
    'keeps null for the populated but invalid %j',
    (value) => {
      expect(parseProposedAdvanceDelayYears(value, 0)).toBeNull()
    }
  )
})

describe('buildAdvanceDelayFields (BMD-1207)', () => {
  const ADVANCE = 'Habitat created in advance/years'
  const DELAY = 'Delay in starting habitat creation/years'
  const fields = (retention, timing) =>
    buildAdvanceDelayFields({ 'Retention Category': retention, ...timing })

  it.each(['Created', '1. Created', 'Enhanced', 'Lost'])(
    'saves a blank or missing value as 0 on a %s row',
    (retention) => {
      expect(fields(retention, {})).toEqual({ advanceYears: 0, delayYears: 0 })
      expect(fields(retention, { [ADVANCE]: ' ', [DELAY]: 3 })).toEqual({
        advanceYears: 0,
        delayYears: 3
      })
      expect(fields(retention, { [ADVANCE]: 2, [DELAY]: null })).toEqual({
        advanceYears: 2,
        delayYears: 0
      })
    }
  )

  it.each(['Retained', 'Unknown', null])(
    'leaves a blank value null on a row with retention %j',
    (retention) => {
      expect(fields(retention, { [ADVANCE]: '' })).toEqual({
        advanceYears: null,
        delayYears: null
      })
    }
  )

  it('leaves text null on a Created row', () => {
    expect(fields('Created', { [ADVANCE]: 'N/A', [DELAY]: 'soon' })).toEqual({
      advanceYears: null,
      delayYears: null
    })
  })
})
