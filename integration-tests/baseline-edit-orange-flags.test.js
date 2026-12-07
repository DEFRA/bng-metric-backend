// BMD-1209: saving a baseline habitat's details replaces that habitat's orange
// flags with the ones its saved values raise, and touches no other habitat's.
// Projects are seeded straight into the JSONB column, so nothing here uploads
// a file and the suite runs with the service-template flag on or off.
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { randomUUID } from 'node:crypto'

import { startServer, stopServer } from './helpers/server.js'
import { connect } from './helpers/db.js'
import { truncateTestData } from './helpers/db-cleanup.js'
import { HTTP_BAD_REQUEST, HTTP_OK } from './helpers/http-status.js'
import { mintToken, authHeaders } from './helpers/auth-tokens.js'

const HTTP_UNPROCESSABLE = 422
const ONE_HECTARE_IN_SQUARE_METRES = 10_000
const DITCH_LENGTH_METRES = 500
const HEDGEROW_LENGTH_METRES = 1000

let server
let dbClient
let headers
const userId = `it-${randomUUID()}`

beforeAll(async () => {
  server = await startServer()
  dbClient = await connect()
  // Seeded projects have a null relationship → visible to their owner (sub).
  headers = authHeaders(await mintToken({ sub: userId }))
  await truncateTestData(dbClient)
})

afterEach(async () => {
  await truncateTestData(dbClient)
})

afterAll(async () => {
  await dbClient.end()
  await stopServer(server)
})

/**
 * A baseline-only project: the parcel under edit (A1), a neighbour flagged for
 * its "Fairly Good" condition (A2), a hedgerow and a ditch.
 *
 * @param {object} [edited] fields to override on A1
 */
function baselineFixture(edited = {}) {
  return {
    habitats: [
      {
        featureId: randomUUID(),
        ref: 'A1',
        type: 'Modified grassland',
        broadType: 'Grassland',
        condition: 'Poor',
        sizeSquareMetres: ONE_HECTARE_IN_SQUARE_METRES,
        units: 2,
        orangeFlags: [],
        ...edited
      },
      {
        featureId: randomUUID(),
        ref: 'A2',
        type: 'Other neutral grassland',
        broadType: 'Grassland',
        condition: 'Fairly Good',
        sizeSquareMetres: ONE_HECTARE_IN_SQUARE_METRES,
        units: 10,
        orangeFlags: ['FLAG7']
      }
    ],
    hedgerows: [
      {
        featureId: randomUUID(),
        ref: 'H1',
        type: 'Native hedgerow',
        condition: 'Poor',
        sizeMetres: HEDGEROW_LENGTH_METRES,
        orangeFlags: []
      }
    ],
    watercourses: [
      {
        featureId: randomUUID(),
        ref: 'W1',
        type: 'Ditches',
        condition: 'Poor',
        sizeMetres: DITCH_LENGTH_METRES,
        orangeFlags: []
      }
    ],
    units: {
      totalUnits: 12,
      habitatsTotal: 12,
      hedgerowsTotal: 0,
      watercoursesTotal: 0
    }
  }
}

async function seedProject(baseline) {
  const id = randomUUID()
  await dbClient.query(
    `INSERT INTO bng.projects (id, project, user_id, last_modified_by)
     VALUES ($1, $2, $3, $3)`,
    [id, { name: 'Baseline edit orange flags IT', baseline }, userId]
  )
  return id
}

async function storedBaseline(projectId) {
  const { rows } = await dbClient.query(
    `SELECT project FROM bng.projects WHERE id = $1`,
    [projectId]
  )
  return rows[0].project.baseline
}

function saveFeature(projectId, featureId, payload) {
  return server.inject({
    headers,
    method: 'PUT',
    url: `/projects/${projectId}/features/${featureId}`,
    payload
  })
}

/** Every stored habitat except the one at `layer[index]`. */
function otherHabitats(baseline, layer, index) {
  return {
    habitats: baseline.habitats,
    hedgerows: baseline.hedgerows,
    watercourses: baseline.watercourses,
    [layer]: baseline[layer].filter((_, position) => position !== index)
  }
}

describe('orange flags on a baseline habitat save (BMD-1209)', () => {
  it('saves FLAG7 against an area habitat saved in a "Fairly" condition, and against no other habitat (AC1, AC2)', async () => {
    const baseline = baselineFixture()
    const projectId = await seedProject(baseline)

    const res = await saveFeature(projectId, baseline.habitats[0].featureId, {
      broadType: 'Grassland',
      habitatType: 'Modified grassland',
      condition: 'Fairly Poor'
    })

    expect(res.statusCode).toBe(HTTP_OK)
    expect(res.result.feature.orangeFlags).toEqual(['FLAG7'])

    const stored = await storedBaseline(projectId)
    // Saved with the edit itself: the same row carries the new condition, the
    // units recalculated from it, and the flag.
    expect(stored.habitats[0]).toMatchObject({
      condition: 'Fairly Poor',
      status: 'Complete',
      // 1 ha × Low distinctiveness (2) × Fairly Poor (1.5) × 1 = 3
      units: 3,
      orangeFlags: ['FLAG7']
    })
    expect(otherHabitats(stored, 'habitats', 0)).toEqual(
      otherHabitats(baseline, 'habitats', 0)
    )
  })

  it('saves FLAG7 against a ditch saved in a "Fairly" condition (AC2)', async () => {
    const baseline = baselineFixture()
    const projectId = await seedProject(baseline)

    const res = await saveFeature(
      projectId,
      baseline.watercourses[0].featureId,
      { habitatType: 'Ditches', condition: 'Fairly Good' }
    )

    expect(res.statusCode).toBe(HTTP_OK)
    const stored = await storedBaseline(projectId)
    expect(stored.watercourses[0]).toMatchObject({
      type: 'Ditches',
      condition: 'Fairly Good',
      orangeFlags: ['FLAG7']
    })
    expect(otherHabitats(stored, 'watercourses', 0)).toEqual(
      otherHabitats(baseline, 'watercourses', 0)
    )
  })

  it('saves FLAG10 against an area habitat saved as a watercourse footprint (AC3)', async () => {
    const baseline = baselineFixture()
    const projectId = await seedProject(baseline)

    const res = await saveFeature(projectId, baseline.habitats[0].featureId, {
      broadType: 'Watercourse footprint',
      habitatType: 'Watercourse footprint',
      condition: 'N/A - Other'
    })

    expect(res.statusCode).toBe(HTTP_OK)
    const stored = await storedBaseline(projectId)
    expect(stored.habitats[0]).toMatchObject({
      type: 'Watercourse footprint',
      status: 'Complete',
      orangeFlags: ['FLAG10']
    })
  })

  it('removes the flags a habitat held when its saved values raise none (AC4)', async () => {
    const baseline = baselineFixture({
      condition: 'Fairly Good',
      orangeFlags: ['FLAG7']
    })
    const projectId = await seedProject(baseline)

    const res = await saveFeature(projectId, baseline.habitats[0].featureId, {
      broadType: 'Grassland',
      habitatType: 'Modified grassland',
      condition: 'Good'
    })

    expect(res.statusCode).toBe(HTTP_OK)
    const stored = await storedBaseline(projectId)
    expect(stored.habitats[0]).toMatchObject({
      condition: 'Good',
      orangeFlags: []
    })
    // The neighbour's own FLAG7 is still held against the project.
    expect(stored.habitats[1].orangeFlags).toEqual(['FLAG7'])
  })

  it('re-evaluates on a save that changes no value, and never flags a hedgerow', async () => {
    // Flags the stored values do not raise: a save puts them right even when
    // it changes nothing.
    const baseline = baselineFixture()
    baseline.hedgerows[0].orangeFlags = ['FLAG7']
    const projectId = await seedProject(baseline)

    const res = await saveFeature(projectId, baseline.hedgerows[0].featureId, {
      habitatType: 'Native hedgerow',
      condition: 'Poor'
    })

    expect(res.statusCode).toBe(HTTP_OK)
    const stored = await storedBaseline(projectId)
    expect(stored.hedgerows[0]).toMatchObject({
      type: 'Native hedgerow',
      condition: 'Poor',
      orangeFlags: []
    })
  })

  it('writes the flags onto a habitat saved before flags were derived, and onto that habitat only', async () => {
    const baseline = baselineFixture()
    for (const layer of ['habitats', 'hedgerows', 'watercourses']) {
      for (const feature of baseline[layer]) {
        delete feature.orangeFlags
      }
    }
    const projectId = await seedProject(baseline)

    const res = await saveFeature(projectId, baseline.habitats[0].featureId, {
      broadType: 'Grassland',
      habitatType: 'Modified grassland',
      condition: 'Fairly Good'
    })

    expect(res.statusCode).toBe(HTTP_OK)
    const stored = await storedBaseline(projectId)
    expect(stored.habitats[0].orangeFlags).toEqual(['FLAG7'])
    expect(stored.habitats[1]).not.toHaveProperty('orangeFlags')
    expect(stored.hedgerows[0]).not.toHaveProperty('orangeFlags')
    expect(stored.watercourses[0]).not.toHaveProperty('orangeFlags')
  })

  it('leaves the flags as they were when the save fails validation (AC5)', async () => {
    const baseline = baselineFixture({
      condition: 'Fairly Good',
      orangeFlags: ['FLAG7']
    })
    const projectId = await seedProject(baseline)

    // A blank reference is refused before anything is read or written.
    const res = await saveFeature(projectId, baseline.habitats[0].featureId, {
      ref: '   ',
      broadType: 'Grassland',
      habitatType: 'Modified grassland',
      condition: 'Good'
    })

    expect(res.statusCode).toBe(HTTP_BAD_REQUEST)
    expect(await storedBaseline(projectId)).toEqual(baseline)
  })

  it('leaves the flags as they were when the save is refused as out of scope (AC5)', async () => {
    const baseline = baselineFixture({
      condition: 'Fairly Good',
      orangeFlags: ['FLAG7']
    })
    const projectId = await seedProject(baseline)

    // A High distinctiveness habitat is refused once the edit has been priced
    // and before its flags are derived, so nothing is saved.
    const res = await saveFeature(projectId, baseline.habitats[0].featureId, {
      broadType: 'Grassland',
      habitatType: 'Lowland meadows',
      condition: 'Good'
    })

    expect(res.statusCode).toBe(HTTP_UNPROCESSABLE)
    expect(await storedBaseline(projectId)).toEqual(baseline)
  })
})
