/**
 * The unit-figure rule (BMD-1269 BR1). The frontend's copy of
 * `format-unit-figure.js` is pinned by the same cases, so a drift between the
 * report and the screen it mirrors fails in one suite or the other.
 */

import { describe, expect, test } from 'vitest'

import { formatUnitFigure } from './format-unit-figure.js'

const HUNDREDTHS = 100
const THOUSANDTHS = 1000
const BOUNDARIES_TO_CHECK = 10000

describe('#formatUnitFigure', () => {
  test.each([
    [0.965, '0.97'],
    [-0.035, '-0.04'],
    [1.005, '1.01'],
    [2.675, '2.68']
  ])(
    'rounds %s, whose third decimal place is 5, away from zero to %s',
    (units, expected) => {
      expect(formatUnitFigure(units)).toBe(expected)
    }
  )

  test.each([
    [0.96499999999, '0.97'],
    [0.96500000001, '0.97'],
    [-0.03499999999, '-0.04'],
    [-0.03500000001, '-0.04']
  ])(
    'treats %s, a 5 held with a tiny calculation error, as the 5 it is',
    (units, expected) => {
      expect(formatUnitFigure(units)).toBe(expected)
    }
  )

  test.each([
    [0.964999994, '0.96'],
    [0.964999996, '0.97'],
    [-0.964999994, '-0.96'],
    [-0.964999996, '-0.97']
  ])(
    'drops a calculation error only past the 8th decimal place, so %s shows as %s',
    (units, expected) => {
      expect(formatUnitFigure(units)).toBe(expected)
    }
  )

  test.each([
    [0.964, '0.96'],
    [0.966, '0.97'],
    [-0.034, '-0.03'],
    [9.999999999999998, '10.00'],
    [0, '0.00']
  ])('rounds %s to the nearest hundredth as %s', (units, expected) => {
    expect(formatUnitFigure(units)).toBe(expected)
  })

  test.each([-0.004, -0.00499, -0])(
    'shows %s, which rounds to nothing, as 0.00 not -0.00',
    (units) => {
      expect(formatUnitFigure(units)).toBe('0.00')
    }
  )

  test('keeps every digit of a large figure, without grouping', () => {
    expect(formatUnitFigure(12345678901234.56)).toBe('12345678901234.56')
  })

  test('shows the UAT hedgerow figures as the metric does', () => {
    // As the service calculates them from the UAT tester's GeoPackage: HG025
    // and HG050 are each 1km drawn a hair over, and the very low net change
    // is HG050 less HG025.
    expect(formatUnitFigure(1.0000000000000699)).toBe('1.00')
    expect(formatUnitFigure(0.965000000000086)).toBe('0.97')
    expect(formatUnitFigure(-0.034999999999983933)).toBe('-0.04')
  })

  test('rounds every x.xx5 from 0.005 to 99.995 up, and its negative down', () => {
    const wrong = []
    for (let i = 0; i < BOUNDARIES_TO_CHECK; i++) {
      const units = (i * 10 + 5) / THOUSANDTHS
      const expected = ((i + 1) / HUNDREDTHS).toFixed(2)
      if (formatUnitFigure(units) !== expected) {
        wrong.push(units)
      }
      if (formatUnitFigure(-units) !== `-${expected}`) {
        wrong.push(-units)
      }
    }
    expect(wrong).toEqual([])
  })
})
