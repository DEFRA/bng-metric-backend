import { describe, expect, it } from 'vitest'

import {
  deriveRetentionCategory,
  isLostRetentionCategory,
  normaliseRetentionCategory,
  resolveRetentionCategory
} from './retention-category.js'

describe('retention-category', () => {
  it('normalises numeric list prefixes from GPKG values', () => {
    expect(normaliseRetentionCategory('1. Created')).toBe('Created')
  })

  it('gives a listed category in the template case, whatever its case', () => {
    expect(normaliseRetentionCategory('created')).toBe('Created')
    expect(normaliseRetentionCategory('2. RETAINED')).toBe('Retained')
    expect(normaliseRetentionCategory(' enhanced ')).toBe('Enhanced')
    expect(normaliseRetentionCategory('lOST')).toBe('Lost')
  })

  it('leaves text that is not a listed category as it was, trimmed', () => {
    expect(normaliseRetentionCategory(' removed ')).toBe('removed')
    expect(normaliseRetentionCategory('3. Partial')).toBe('Partial')
  })

  it('derives and detects a category in any case', () => {
    expect(deriveRetentionCategory('enhanced')).toBe('Enhanced')
    expect(deriveRetentionCategory('4. lost')).toBe('Created')
    expect(isLostRetentionCategory('LOST')).toBe(true)
  })

  it('leaves digit-only strings unchanged when there is no list prefix', () => {
    expect(normaliseRetentionCategory('123')).toBe('123')
  })

  it('maps Retained, Created, and Enhanced verbatim', () => {
    expect(deriveRetentionCategory('Retained')).toBe('Retained')
    expect(deriveRetentionCategory('Created')).toBe('Created')
    expect(deriveRetentionCategory('Enhanced')).toBe('Enhanced')
  })

  it('maps GPKG Lost to Created for area habitats', () => {
    expect(deriveRetentionCategory('Lost')).toBe('Created')
    expect(deriveRetentionCategory('4. Lost')).toBe('Created')
  })

  it('returns null for missing or unrecognised GPKG values', () => {
    expect(deriveRetentionCategory(null)).toBeNull()
    expect(deriveRetentionCategory('Partial')).toBeNull()
  })

  it('detects Lost retention for extract filtering of linears and trees', () => {
    expect(isLostRetentionCategory('Lost')).toBe(true)
    expect(isLostRetentionCategory('Created')).toBe(false)
  })

  it('prefers top-level retentionCategory when resolving for enrichment', () => {
    expect(
      resolveRetentionCategory({
        retentionCategory: 'Enhanced',
        baseline: { retentionCategory: 'Retained' }
      })
    ).toBe('Enhanced')
  })

  it('derives from legacy baseline.retentionCategory when top-level field is absent', () => {
    expect(
      resolveRetentionCategory({
        baseline: { retentionCategory: '1. Retained' }
      })
    ).toBe('Retained')
  })

  it('returns null when neither top-level nor baseline retention is present', () => {
    expect(resolveRetentionCategory({})).toBeNull()
    expect(resolveRetentionCategory({ baseline: {} })).toBeNull()
    expect(resolveRetentionCategory(null)).toBeNull()
    expect(resolveRetentionCategory(undefined)).toBeNull()
  })

  it('ignores an unrecognised top-level value and falls back to baseline', () => {
    expect(
      resolveRetentionCategory({
        retentionCategory: 'Partial',
        baseline: { retentionCategory: 'Enhanced' }
      })
    ).toBe('Enhanced')
  })
})
