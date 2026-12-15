import { copyFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { afterAll, describe, expect, it } from 'vitest'

import { ERROR_CODES } from './errors.js'
import { runFormatGate } from './format-gate.js'
import { readGeoPackage } from './geopackage.js'
import { EXTRACT_VARIANT } from './properties.js'
import { FEATURE_READ_MODE } from './read-feature-tables.js'
import { checkUploadLayers } from './upload-checks.js'

const POST_INTERVENTION_FILE = path.resolve(
  import.meta.dirname,
  '../../../integration-tests/fixtures/service-template/plain-site.gpkg'
)
const CHECK_TIMEOUT_MS = 30_000

// The validate route checks a file with no project to save against, and then
// answers before any save: so the post-intervention checks themselves must
// refuse an intervention type the text values check leaves to them (BMD-847).
describe('checkUploadLayers, with no project to save against', () => {
  const scratch = mkdtempSync(path.join(tmpdir(), 'upload-checks-'))
  afterAll(() => {
    rmSync(scratch, { recursive: true, force: true })
  })

  it.each([
    ['in no list', "'Removed'"],
    ['blank', 'NULL']
  ])(
    'BMD-847 refuses a post-intervention row whose intervention type is %s',
    async (_, value) => {
      const file = path.join(scratch, `intervention-${value.length}.gpkg`)
      copyFileSync(POST_INTERVENTION_FILE, file)
      const db = new Database(file)
      try {
        db.exec(
          `UPDATE "Area Habitats Post-Intervention" SET "Retention Category" = ${value} WHERE "Habitat Ref" = 'H002'`
        )
      } finally {
        db.close()
      }
      const gate = runFormatGate(file, EXTRACT_VARIANT.POST_INTERVENTION)
      expect(gate.valid).toBe(true)

      const { verdict } = await checkUploadLayers(
        {
          filePath: file,
          loadLayers: () =>
            readGeoPackage(file, FEATURE_READ_MODE.properties, gate.readSource),
          readSource: gate.readSource,
          baselineReadSource: gate.baselineReadSource,
          loadBaselineLayers: () =>
            readGeoPackage(
              file,
              FEATURE_READ_MODE.properties,
              gate.baselineReadSource
            ),
          inThread: true
        },
        EXTRACT_VARIANT.POST_INTERVENTION
      )

      expect(verdict.valid).toBe(false)
      expect(verdict.errors).toContainEqual(
        expect.objectContaining({
          code: ERROR_CODES.INTERVENTION_TYPE_INVALID,
          details: {
            count: 1,
            sample: [
              {
                layer: 'habitats',
                table: 'Area Habitats Post-Intervention',
                idx: 1,
                fid: 2,
                feature_ref: 'H002'
              }
            ]
          }
        })
      )
    },
    CHECK_TIMEOUT_MS
  )
})
