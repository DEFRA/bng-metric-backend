import { copyFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { afterAll, beforeAll, expect, it } from 'vitest'
import wkx from 'wkx'
// A legacy file holds one stage's worth of rows for both documents, so these
// run with the service-template flag off only.
import { describeLegacy as describe } from '../test/helpers/template-mode.js'
import { wrapGpkgWkb } from '../test/helpers/gpkg-db-blobs.js'

import { fixturePath } from './helpers/upload-fixtures.js'
import { HTTP_OK } from './helpers/http-status.js'
import {
  callPostInterventionValidate,
  createProject,
  fetchProject,
  registerPersistenceTestHooks,
  uploadFixture
} from './helpers/persistence-test-setup.js'

registerPersistenceTestHooks()

const COMBINED_FIXTURE = 'post-intervention-combined.gpkg'
// The fixture's Lost watercourse: saved to the derived baseline and to no
// post-intervention document.
const LOST_WATERCOURSE = 'R002'
// The fixture's red line runs almost due north along its west side, at
// easting 529631.1 where the northing is 180200. A line from inside it to
// this easting ends 8 m outside: further than a ditch may lie (5 m), and
// within what a canal may (10 m).
const NORTHING = 180200
const INSIDE_EASTING = 529700
const EIGHT_METRES_OUTSIDE_EASTING = 529623.1
const OUTSIDE_REDLINE = 'WATERCOURSES_OUTSIDE_REDLINE'

let dir

beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'bng-legacy-combined-'))
})

afterAll(() => {
  rmSync(dir, { recursive: true, force: true })
})

/**
 * The combined fixture with its Lost watercourse redrawn to end 8 m outside
 * the red line, and given these baseline and proposed types.
 */
function fixtureWithLostWatercourse(name, baselineType, proposedType) {
  const file = path.join(dir, name)
  copyFileSync(fixturePath(COMBINED_FIXTURE), file)
  const line = new wkx.LineString([
    new wkx.Point(INSIDE_EASTING, NORTHING),
    new wkx.Point(EIGHT_METRES_OUTSIDE_EASTING, NORTHING)
  ])
  const db = new Database(file)
  try {
    db.prepare(
      `UPDATE "Rivers" SET geom = ?, "Length" = ?, "Baseline River Type" = ?, "Proposed River Type" = ? WHERE "Parcel Ref" = ?`
    ).run(
      wrapGpkgWkb(line.toWkb()),
      INSIDE_EASTING - EIGHT_METRES_OUTSIDE_EASTING,
      baselineType,
      proposedType,
      LOST_WATERCOURSE
    )
  } finally {
    db.close()
  }
  return file
}

async function uploadCombined(name, baselineType, proposedType) {
  const project = await createProject(`Integration test - ${name}`)
  const uploadId = await uploadFixture(
    name,
    fixtureWithLostWatercourse(name, baselineType, proposedType)
  )
  const res = await callPostInterventionValidate(uploadId, {
    projectId: project.id
  })
  return { res, stored: await fetchProject(project.id) }
}

// BMD-1109: a legacy post-intervention file is checked once and saved twice,
// as the post-intervention document and as the baseline derived from the same
// rows. Each watercourse must be within the distance of the type it is saved
// as, in every document it is saved to.
describe('POST /post-intervention/validate/{uploadId} - a legacy file holds a watercourse to the type of each document it is saved to', () => {
  it('accepts a Lost canal 8 m outside the red line, and saves it to the baseline', async () => {
    const { res, stored } = await uploadCombined(
      'lost-canal-8m-outside.gpkg',
      'Canals',
      'Canals'
    )

    expect(res.statusCode).toBe(HTTP_OK)
    expect(res.result).toEqual({ valid: true, errors: [] })
    expect(stored.baseline.watercourses.map((w) => w.ref)).toContain(
      LOST_WATERCOURSE
    )
  })

  // The row is Lost, so only the baseline holds it, as a ditch. Its proposed
  // type is saved nowhere, and must not lend it a canal's distance.
  it('refuses a Lost ditch 8 m outside the red line, whatever type it is proposed as', async () => {
    const { res, stored } = await uploadCombined(
      'lost-ditch-proposed-canal-8m-outside.gpkg',
      'Ditches',
      'Canals'
    )

    expect(res.result.valid).toBe(false)
    expect(res.result.errors.map((e) => e.code)).toEqual([OUTSIDE_REDLINE])
    expect(res.result.errors[0].details.sample).toEqual([
      expect.objectContaining({ feature_ref: LOST_WATERCOURSE })
    ])
    expect(stored.baseline).toBeUndefined()
    expect(stored.postIntervention).toBeUndefined()
  })
})
