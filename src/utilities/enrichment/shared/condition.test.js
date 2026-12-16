import { describe, expect, it } from 'vitest'

import { trimCondition } from './condition.js'

describe('trimCondition', () => {
  it('trims surrounding whitespace', () => {
    expect(trimCondition('  Moderate  ')).toBe('Moderate')
  })

  it('keeps a list number, which the BNG Service template never offers', () => {
    expect(trimCondition('3. Moderate')).toBe('3. Moderate')
  })

  it('preserves null so absent conditions stay absent in the JSONB document', () => {
    expect(trimCondition(null)).toBeNull()
  })

  it('preserves undefined so absent conditions stay absent', () => {
    expect(trimCondition(undefined)).toBeUndefined()
  })
})
