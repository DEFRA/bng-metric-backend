import { copyFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { config } from '../../config.js'
import { ERROR_CODES } from './errors.js'
import { runFormatGate } from './format-gate.js'
import { readGeoPackage } from './geopackage.js'
import { EXTRACT_VARIANT } from './properties.js'
import { FEATURE_READ_MODE } from './read-feature-tables.js'
import { checkUploadLayers, derivesBaseline } from './upload-checks.js'

const POST_INTERVENTION_FILE = path.resolve(
  import.meta.dirname,
  '../../../integration-tests/fixtures/post-intervention-combined.gpkg'
)
const CHECK_TIMEOUT_MS = 30_000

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

// The validate route checks a file with no project to save against, and then
// answers before any save: so the post-intervention checks themselves must
// refuse an intervention type the text values check leaves to them (BMD-847).
describe('checkUploadLayers, with no project to save against', () => {
  let flagAsSet
  const scratch = mkdtempSync(path.join(tmpdir(), 'upload-checks-'))
  beforeAll(() => {
    flagAsSet = config.get('serviceTemplate.enabled')
    config.set('serviceTemplate.enabled', false)
  })
  afterAll(() => {
    config.set('serviceTemplate.enabled', flagAsSet)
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
          `UPDATE Habitats SET "Retention Category" = ${value} WHERE "Parcel Ref" = 'H002'`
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
            sample: [{ layer: 'habitats', idx: 1, fid: 2, feature_ref: 'H002' }]
          }
        })
      )
    },
    CHECK_TIMEOUT_MS
  )
})
