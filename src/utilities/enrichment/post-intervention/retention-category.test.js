import { describe, expect, it } from 'vitest'

import {
  deriveRetentionCategory,
  normaliseRetentionCategory,
  resolveRetentionCategory
} from './retention-category.js'

describe('retention-category', () => {
  it('gives a listed category in the template case, whatever its case', () => {
    expect(normaliseRetentionCategory('created')).toBe('Created')
    expect(normaliseRetentionCategory('RETAINED')).toBe('Retained')
    expect(normaliseRetentionCategory(' enhanced ')).toBe('Enhanced')
  })

  it('leaves text that is not a listed category as it was, trimmed', () => {
    expect(normaliseRetentionCategory(' removed ')).toBe('removed')
    expect(normaliseRetentionCategory('1. Created')).toBe('1. Created')
    expect(normaliseRetentionCategory('Lost')).toBe('Lost')
  })

  it('derives a category in any case', () => {
    expect(deriveRetentionCategory('enhanced')).toBe('Enhanced')
  })

  it('maps Retained, Created, and Enhanced verbatim', () => {
    expect(deriveRetentionCategory('Retained')).toBe('Retained')
    expect(deriveRetentionCategory('Created')).toBe('Created')
    expect(deriveRetentionCategory('Enhanced')).toBe('Enhanced')
  })

  it('refuses Lost, which the BNG Service template does not list', () => {
    expect(deriveRetentionCategory('Lost')).toBeNull()
    expect(deriveRetentionCategory('4. Lost')).toBeNull()
  })

  it('refuses a category with a list number', () => {
    expect(deriveRetentionCategory('1. Created')).toBeNull()
  })

  it('returns null for missing or unrecognised GPKG values', () => {
    expect(deriveRetentionCategory(null)).toBeNull()
    expect(deriveRetentionCategory('Partial')).toBeNull()
  })

  it('prefers top-level retentionCategory when resolving for enrichment', () => {
    expect(
      resolveRetentionCategory({
        retentionCategory: 'Enhanced',
        baseline: { retentionCategory: 'Retained' }
      })
    ).toBe('Enhanced')
  })

  it('returns null when neither top-level nor baseline retention is present', () => {
    expect(resolveRetentionCategory({})).toBeNull()
    expect(resolveRetentionCategory({ baseline: {} })).toBeNull()
    expect(resolveRetentionCategory(null)).toBeNull()
    expect(resolveRetentionCategory(undefined)).toBeNull()
  })
})
