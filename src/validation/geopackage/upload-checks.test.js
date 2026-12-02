import { describe, expect, it } from 'vitest'

import { derivesBaseline } from './upload-checks.js'

// The rule combinedBaselineLayers saves by (save-upload-for-project.js): a
// post-intervention upload with no Baseline tables of its own has its
// baseline derived from the rows it is checked with.
describe('derivesBaseline', () => {
  const BASELINE_TABLES = { format: 'bng-service', version: '1.0' }

  it('is true for a post-intervention upload with no Baseline tables: a legacy file', () => {
    expect(derivesBaseline({}, 'postIntervention')).toBe(true)
  })

  it('is false for a post-intervention upload whose Baseline tables are checked and saved themselves', () => {
    expect(
      derivesBaseline(
        { readSource: BASELINE_TABLES, baselineReadSource: BASELINE_TABLES },
        'postIntervention'
      )
    ).toBe(false)
  })

  // The save path's rule, not the reader's: a file read as a template with
  // no Baseline tables would still have its baseline derived.
  it('goes by the Baseline tables, not by how the file is read', () => {
    expect(
      derivesBaseline({ readSource: BASELINE_TABLES }, 'postIntervention')
    ).toBe(true)
  })

  it('is false for a baseline upload, which saves one document', () => {
    expect(derivesBaseline({}, 'baseline')).toBe(false)
    expect(derivesBaseline({ readSource: BASELINE_TABLES }, 'baseline')).toBe(
      false
    )
  })
})
