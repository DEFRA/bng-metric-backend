import { describe, expect, it, vi } from 'vitest'

import { ERROR_CODES, makeError } from './errors.js'

vi.mock('better-sqlite3', () => ({
  default: function MockDatabase() {
    throw new Error('simulated database open failure')
  }
}))

const { validateServiceTemplateGpkgFile } =
  await import('./service-template/service-template-gate.js')

describe('the format gate when better-sqlite3 throws while opening the file', () => {
  it('returns GPKG_INVALID_FILE', () => {
    expect(
      validateServiceTemplateGpkgFile('/tmp/not-a-geopackage.gpkg')
    ).toEqual({
      template: null,
      valid: false,
      errors: [
        makeError(
          ERROR_CODES.GPKG_INVALID_FILE,
          'File is not a valid GeoPackage'
        )
      ]
    })
  })
})
