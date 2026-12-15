// BMD-1136: saving a Created or Enhanced post-intervention habitat's details
// replaces that habitat's orange flags with the ones its saved values raise,
// touches no other habitat's (a BNG Service template watercourse save derives
// every post-intervention habitat's again, and can change a sibling's), and
// recalculates the trading rules of its unit type. Projects are seeded
// straight into the JSONB column, so nothing here uploads a file and the
// suite runs with the service-template flag on or off.
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { randomUUID } from 'node:crypto'

import { startServer, stopServer } from './helpers/server.js'
import { connect } from './helpers/db.js'
import { truncateTestData } from './helpers/db-cleanup.js'
import {
  HTTP_BAD_REQUEST,
  HTTP_OK,
  HTTP_UNPROCESSABLE
} from './helpers/http-status.js'
import { mintToken, authHeaders } from './helpers/auth-tokens.js'

const ONE_HECTARE_IN_SQUARE_METRES = 10_000
const HEDGEROW_LENGTH_METRES = 300
const DITCH_LENGTH_METRES = 500
// The advance, in years, the Metric guide allows a watercourse only when more
// encroachment is its one change.
const ENCROACHMENT_ONLY_ADVANCE_YEARS = 10
const LAYERS = ['habitats', 'hedgerows', 'watercourses']

// Where each habitat of the fixture sits in its layer.
const CREATED_AREA = { layer: 'habitats', index: 0 }
const ENHANCED_AREA = { layer: 'habitats', index: 1 }
const FLAGGED_AREA = { layer: 'habitats', index: 2 }
const CREATED_HEDGEROW = { layer: 'hedgerows', index: 0 }
const ENHANCED_HEDGEROW = { layer: 'hedgerows', index: 1 }
const CREATED_WATERCOURSE = { layer: 'watercourses', index: 0 }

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
 * A project with baseline and post-intervention data, as an import leaves it
 * before any habitat is priced by an edit:
 *
 * - baseline: the grassland parcel A-E and hedgerow H-E that are enhanced, a
 *   Medium grassland parcel A-L that is lost, and a ditch W-B flagged for its
 *   "Fairly Good" condition;
 * - post-intervention: a Created and an Enhanced area habitat, a Created area
 *   habitat N1 flagged for its "Fairly Good" condition, a Created and an
 *   Enhanced hedgerow, and a Created ditch.
 */
function projectFixture() {
  const baseline = {
    habitats: [
      {
        featureId: randomUUID(),
        ref: 'A-E',
        type: 'Modified grassland',
        broadType: 'Grassland',
        condition: 'Poor',
        sizeSquareMetres: ONE_HECTARE_IN_SQUARE_METRES,
        units: 2,
        orangeFlags: []
      },
      {
        featureId: randomUUID(),
        ref: 'A-L',
        type: 'Other neutral grassland',
        broadType: 'Grassland',
        condition: 'Poor',
        sizeSquareMetres: ONE_HECTARE_IN_SQUARE_METRES,
        units: 4,
        orangeFlags: []
      }
    ],
    hedgerows: [
      {
        featureId: randomUUID(),
        ref: 'H-E',
        type: 'Native hedgerow',
        condition: 'Poor',
        sizeMetres: HEDGEROW_LENGTH_METRES,
        orangeFlags: []
      }
    ],
    watercourses: [
      {
        featureId: randomUUID(),
        ref: 'W-B',
        type: 'Ditches',
        condition: 'Fairly Good',
        sizeMetres: DITCH_LENGTH_METRES,
        orangeFlags: ['FLAG7']
      }
    ],
    units: {
      totalUnits: 6,
      habitatsTotal: 6,
      hedgerowsTotal: 0,
      watercoursesTotal: 0
    }
  }
  const postIntervention = {
    template: { name: 'bng-service', version: '1.0' },
    habitats: [
      {
        featureId: randomUUID(),
        ref: 'C1',
        retentionCategory: 'Created',
        sizeSquareMetres: ONE_HECTARE_IN_SQUARE_METRES,
        units: 0,
        status: 'Incomplete',
        baseline: {},
        proposed: {},
        orangeFlags: []
      },
      {
        featureId: randomUUID(),
        ref: 'A-E',
        retentionCategory: 'Enhanced',
        sizeSquareMetres: ONE_HECTARE_IN_SQUARE_METRES,
        units: 0,
        status: 'Incomplete',
        baseline: {
          broadType: 'Grassland',
          type: 'Modified grassland',
          condition: 'Poor'
        },
        proposed: {
          broadType: 'Grassland',
          type: 'Modified grassland',
          condition: 'Moderate'
        },
        orangeFlags: []
      },
      {
        featureId: randomUUID(),
        ref: 'N1',
        retentionCategory: 'Created',
        sizeSquareMetres: ONE_HECTARE_IN_SQUARE_METRES,
        units: 0,
        status: 'Incomplete',
        baseline: {},
        proposed: {
          broadType: 'Grassland',
          type: 'Modified grassland',
          condition: 'Fairly Good'
        },
        orangeFlags: ['FLAG7']
      }
    ],
    hedgerows: [
      {
        featureId: randomUUID(),
        ref: 'H1',
        retentionCategory: 'Created',
        sizeMetres: HEDGEROW_LENGTH_METRES,
        units: 0,
        status: 'Incomplete',
        baseline: {},
        proposed: {},
        orangeFlags: []
      },
      {
        featureId: randomUUID(),
        ref: 'H-E',
        retentionCategory: 'Enhanced',
        sizeMetres: HEDGEROW_LENGTH_METRES,
        units: 0,
        status: 'Incomplete',
        baseline: { type: 'Native hedgerow', condition: 'Poor' },
        proposed: { type: 'Native hedgerow', condition: 'Moderate' },
        orangeFlags: []
      }
    ],
    watercourses: [
      {
        featureId: randomUUID(),
        ref: 'W1',
        retentionCategory: 'Created',
        sizeMetres: DITCH_LENGTH_METRES,
        units: null,
        status: 'Incomplete',
        baseline: {},
        proposed: {
          type: 'Ditches',
          condition: 'Moderate',
          strategicSignificance: 'Low',
          advanceYears: 0,
          delayYears: 0,
          watercourseEncroachment: 'No Encroachment',
          riparianEncroachment: 'No Encroachment/No Encroachment'
        },
        orangeFlags: []
      }
    ]
  }
  // Each Enhanced row names the baseline feature it enhances as its parent.
  for (const layer of ['habitats', 'hedgerows']) {
    for (const feature of postIntervention[layer]) {
      if (feature.retentionCategory === 'Enhanced') {
        feature.parentFeatureId = baseline[layer].find(
          (parent) => parent.ref === feature.ref
        ).featureId
      }
    }
  }
  return { name: 'Post-intervention edit rules IT', baseline, postIntervention }
}

// The complete edit each form sends. These helpers keep the habitat's
// reference; only the reference-only test below renames one.

/** Created area C1 or N1: Low distinctiveness, 7 years to Good. */
function createdAreaEdit(overrides = {}) {
  return {
    ref: 'C1',
    broadType: 'Grassland',
    habitatType: 'Modified grassland',
    condition: 'Good',
    strategicSignificance: 'Low',
    advanceYears: 0,
    delayYears: 0,
    ...overrides
  }
}

/** Enhanced area A-E: its baseline is Modified grassland in Poor condition. */
function enhancedAreaEdit(overrides = {}) {
  return createdAreaEdit({ ref: 'A-E', condition: 'Moderate', ...overrides })
}

/** Created hedgerow H1: 12 years to Good. */
function createdHedgerowEdit(overrides = {}) {
  return {
    ref: 'H1',
    habitatType: 'Native hedgerow',
    condition: 'Good',
    strategicSignificance: 'Low',
    advanceYears: 0,
    delayYears: 0,
    ...overrides
  }
}

/** Enhanced hedgerow H-E: its baseline is a Native hedgerow in Poor condition. */
function enhancedHedgerowEdit(overrides = {}) {
  return createdHedgerowEdit({
    ref: 'H-E',
    condition: 'Moderate',
    ...overrides
  })
}

/** Created ditch W1: 10 years to Good. */
function createdWatercourseEdit(overrides = {}) {
  return {
    ref: 'W1',
    habitatType: 'Ditches',
    condition: 'Good',
    strategicSignificance: 'Low',
    advanceYears: 0,
    delayYears: 0,
    watercourseEncroachment: 'No Encroachment',
    riparianEncroachment: 'No Encroachment/No Encroachment',
    ...overrides
  }
}

async function seedProject(project) {
  const id = randomUUID()
  await dbClient.query(
    `INSERT INTO bng.projects (id, project, user_id, last_modified_by)
     VALUES ($1, $2, $3, $3)`,
    [id, project, userId]
  )
  return id
}

async function storedProject(projectId) {
  const { rows } = await dbClient.query(
    `SELECT project FROM bng.projects WHERE id = $1`,
    [projectId]
  )
  return rows[0].project
}

/** Saves an edit to the fixture habitat at `layer[index]` of `project`. */
function save(projectId, project, { layer, index }, payload) {
  const { featureId } = project.postIntervention[layer][index]
  return server.inject({
    headers,
    method: 'PUT',
    url: `/projects/${projectId}/post-intervention/${layer}/${featureId}`,
    payload
  })
}

/** The Met / Not met statuses, as every page that shows them reads them. */
async function tradingRuleStatuses(projectId) {
  const res = await server.inject({
    headers,
    method: 'GET',
    url: `/projects/${projectId}`
  })
  expect(res.statusCode).toBe(HTTP_OK)
  return res.result.tradingRuleStatuses
}

/** Every post-intervention habitat except the one at `layer[index]`. */
function otherHabitats(postIntervention, { layer, index }) {
  return Object.fromEntries(
    LAYERS.map((key) => [
      key,
      postIntervention[key].filter(
        (_, position) => key !== layer || position !== index
      )
    ])
  )
}

/** The orange flags of every habitat in a document, by layer. */
function flagsByLayer(document) {
  return Object.fromEntries(
    LAYERS.map((key) => [
      key,
      document[key].map((feature) => feature.orangeFlags)
    ])
  )
}

describe('orange flags on a post-intervention habitat save (BMD-1136)', () => {
  it('saves the flags with the edit, and against no other habitat (AC1, AC3)', async () => {
    const project = projectFixture()
    const projectId = await seedProject(project)

    const res = await save(
      projectId,
      project,
      CREATED_AREA,
      createdAreaEdit({ condition: 'Fairly Good' })
    )

    expect(res.statusCode).toBe(HTTP_OK)
    expect(res.result.orangeFlags).toEqual(['FLAG7'])
    expect(res.result.status).toBe('Complete')
    expect(res.result.units).toBeGreaterThan(0)

    const stored = await storedProject(projectId)
    // Saved with the edit itself: the same row carries the new condition, the
    // units recalculated from it, and the flag.
    expect(stored.postIntervention.habitats[0]).toEqual(res.result)
    expect(stored.postIntervention.habitats[0].proposed.condition).toBe(
      'Fairly Good'
    )
    expect(otherHabitats(stored.postIntervention, CREATED_AREA)).toEqual(
      otherHabitats(project.postIntervention, CREATED_AREA)
    )
    expect(stored.baseline).toEqual(project.baseline)
  })

  describe('head start and delayed start (AC2)', () => {
    it.each([
      {
        name: 'FLAG1 and FLAG6 against a created area habitat started long enough ago to have reached its target condition',
        habitat: CREATED_AREA,
        payload: createdAreaEdit({ advanceYears: 10 }),
        flags: ['FLAG1', 'FLAG6']
      },
      {
        // Modified grassland reaches Poor condition in a year.
        name: 'FLAG2 against a created area habitat started long enough ago to have passed Poor condition',
        habitat: CREATED_AREA,
        payload: createdAreaEdit({ advanceYears: 1 }),
        flags: ['FLAG2']
      },
      {
        // Other neutral grassland takes 2 years to reach Poor condition.
        name: 'FLAG3 against a created area habitat started in advance, short of Poor condition',
        habitat: CREATED_AREA,
        payload: createdAreaEdit({
          habitatType: 'Other neutral grassland',
          advanceYears: 1
        }),
        flags: ['FLAG3']
      },
      {
        name: 'FLAG4 against a created hedgerow started in advance, short of its target condition',
        habitat: CREATED_HEDGEROW,
        payload: createdHedgerowEdit({ advanceYears: 1 }),
        flags: ['FLAG4']
      },
      {
        name: 'FLAG4 against a created watercourse started in advance, short of its target condition',
        habitat: CREATED_WATERCOURSE,
        payload: createdWatercourseEdit({ advanceYears: 1 }),
        flags: ['FLAG4']
      },
      {
        name: 'FLAG4 against an enhanced area habitat started in advance, short of its target condition',
        habitat: ENHANCED_AREA,
        payload: enhancedAreaEdit({ advanceYears: 1 }),
        flags: ['FLAG4']
      },
      {
        name: 'FLAG1 and FLAG6 against a created hedgerow started long enough ago to have reached its target condition',
        habitat: CREATED_HEDGEROW,
        payload: createdHedgerowEdit({ advanceYears: 30 }),
        flags: ['FLAG1', 'FLAG6']
      },
      {
        name: 'FLAG5 against a created area habitat with a delayed start',
        habitat: CREATED_AREA,
        payload: createdAreaEdit({ delayYears: 2 }),
        flags: ['FLAG5']
      },
      {
        name: 'FLAG5 against an enhanced hedgerow with a delayed start',
        habitat: ENHANCED_HEDGEROW,
        payload: enhancedHedgerowEdit({ delayYears: 2 }),
        flags: ['FLAG5']
      }
    ])('saves $name', async ({ habitat, payload, flags }) => {
      const project = projectFixture()
      const projectId = await seedProject(project)

      const res = await save(projectId, project, habitat, payload)

      expect(res.statusCode, res.payload).toBe(HTTP_OK)
      const stored = await storedProject(projectId)
      expect(
        stored.postIntervention[habitat.layer][habitat.index].orangeFlags
      ).toEqual(flags)
      // A watercourse edit re-derives the whole document (its lineage can
      // change its siblings), so only other saves leave the rest as stored.
      if (habitat.layer !== 'watercourses') {
        expect(otherHabitats(stored.postIntervention, habitat)).toEqual(
          otherHabitats(project.postIntervention, habitat)
        )
      }
    })

    it('saves FLAG5 against an enhanced area habitat whose delay changes from 0 to 2 years, and removes its head start flag', async () => {
      const project = projectFixture()
      const projectId = await seedProject(project)
      const headStart = await save(
        projectId,
        project,
        ENHANCED_AREA,
        enhancedAreaEdit({ advanceYears: 1 })
      )
      expect(headStart.result.orangeFlags).toEqual(['FLAG4'])

      const res = await save(
        projectId,
        project,
        ENHANCED_AREA,
        enhancedAreaEdit({ delayYears: 2 })
      )

      expect(res.statusCode).toBe(HTTP_OK)
      const stored = await storedProject(projectId)
      expect(stored.postIntervention.habitats[1]).toMatchObject({
        proposed: { advanceYears: 0, delayYears: 2 },
        orangeFlags: ['FLAG5']
      })
    })
  })

  it('saves FLAG7 against a created ditch saved in a "Fairly" condition, and not against any other watercourse type (AC3)', async () => {
    const project = projectFixture()
    const projectId = await seedProject(project)

    const ditch = await save(
      projectId,
      project,
      CREATED_WATERCOURSE,
      createdWatercourseEdit({ condition: 'Fairly Poor' })
    )
    expect(ditch.statusCode, ditch.payload).toBe(HTTP_OK)
    expect(
      (await storedProject(projectId)).postIntervention.watercourses[0]
    ).toMatchObject({
      proposed: { type: 'Ditches', condition: 'Fairly Poor' },
      orangeFlags: ['FLAG7']
    })

    const canal = await save(
      projectId,
      project,
      CREATED_WATERCOURSE,
      createdWatercourseEdit({
        habitatType: 'Canals',
        condition: 'Fairly Good'
      })
    )
    expect(canal.statusCode, canal.payload).toBe(HTTP_OK)
    expect(
      (await storedProject(projectId)).postIntervention.watercourses[0]
    ).toMatchObject({
      proposed: { type: 'Canals', condition: 'Fairly Good' },
      orangeFlags: []
    })
  })

  it('saves FLAG7 against an enhanced area habitat saved in a "Fairly" condition (AC3)', async () => {
    const project = projectFixture()
    const projectId = await seedProject(project)

    const res = await save(
      projectId,
      project,
      ENHANCED_AREA,
      enhancedAreaEdit({ condition: 'Fairly Poor' })
    )

    expect(res.statusCode, res.payload).toBe(HTTP_OK)
    expect(
      (await storedProject(projectId)).postIntervention.habitats[1].orangeFlags
    ).toEqual(['FLAG7'])
  })

  it('saves FLAG8 against an enhanced area habitat moved to another broad habitat than its baseline’s (AC4)', async () => {
    const project = projectFixture()
    const projectId = await seedProject(project)

    const res = await save(
      projectId,
      project,
      ENHANCED_AREA,
      enhancedAreaEdit({
        broadType: 'Heathland and shrub',
        habitatType: 'Mixed scrub'
      })
    )

    expect(res.statusCode, res.payload).toBe(HTTP_OK)
    const stored = await storedProject(projectId)
    expect(stored.postIntervention.habitats[1]).toMatchObject({
      baseline: { broadType: 'Grassland' },
      proposed: { broadType: 'Heathland and shrub', type: 'Mixed scrub' },
      orangeFlags: ['FLAG8']
    })
  })

  it('saves FLAG9, with the delayed start flag, against a created area habitat whose delay takes its time to target past 30 years (AC5)', async () => {
    const project = projectFixture()
    const projectId = await seedProject(project)

    // 7 years to Good condition, plus a 25 year delay.
    const res = await save(
      projectId,
      project,
      CREATED_AREA,
      createdAreaEdit({ delayYears: 25 })
    )

    expect(res.statusCode, res.payload).toBe(HTTP_OK)
    expect(
      (await storedProject(projectId)).postIntervention.habitats[0].orangeFlags
    ).toEqual(['FLAG5', 'FLAG9'])
  })

  it('saves FLAG10 against a created area habitat saved as a watercourse footprint (AC6)', async () => {
    const project = projectFixture()
    const projectId = await seedProject(project)

    const res = await save(
      projectId,
      project,
      CREATED_AREA,
      createdAreaEdit({
        broadType: 'Watercourse footprint',
        habitatType: 'Watercourse footprint',
        condition: 'N/A - Other'
      })
    )

    expect(res.statusCode, res.payload).toBe(HTTP_OK)
    expect(
      (await storedProject(projectId)).postIntervention.habitats[0]
    ).toMatchObject({
      proposed: { type: 'Watercourse footprint' },
      orangeFlags: ['FLAG10']
    })
  })

  it('removes the flags a habitat held when its saved values raise none (AC7)', async () => {
    const project = projectFixture()
    const projectId = await seedProject(project)

    const res = await save(
      projectId,
      project,
      FLAGGED_AREA,
      createdAreaEdit({ ref: 'N1', condition: 'Good' })
    )

    expect(res.statusCode, res.payload).toBe(HTTP_OK)
    const stored = await storedProject(projectId)
    expect(stored.postIntervention.habitats[2]).toMatchObject({
      proposed: { condition: 'Good' },
      orangeFlags: []
    })
    // No post-intervention habitat holds a flag now. The baseline ditch's own
    // FLAG7 is still held against the project.
    expect(flagsByLayer(stored.postIntervention)).toEqual({
      habitats: [[], [], []],
      hedgerows: [[], []],
      watercourses: [[]]
    })
    expect(stored.baseline.watercourses[0].orangeFlags).toEqual(['FLAG7'])
  })

  it('raises no flag that needs a value the save left blank (AC1)', async () => {
    const project = projectFixture()
    // Flags the saved values cannot raise: with no target condition there is
    // no "Fairly" condition, and no time to target to measure a delay against.
    project.postIntervention.habitats[0].orangeFlags = ['FLAG5', 'FLAG7']
    const projectId = await seedProject(project)

    const res = await save(
      projectId,
      project,
      CREATED_AREA,
      createdAreaEdit({ condition: null, delayYears: 2 })
    )

    expect(res.statusCode, res.payload).toBe(HTTP_OK)
    expect(
      (await storedProject(projectId)).postIntervention.habitats[0]
    ).toMatchObject({
      status: 'Incomplete',
      units: 0,
      orangeFlags: []
    })
  })

  it('re-evaluates on a save that changes the reference only', async () => {
    const project = projectFixture()
    // A flag the stored values do not raise: a save puts it right even when
    // it changes no value the flags are derived from.
    project.postIntervention.watercourses[0].orangeFlags = ['FLAG9']
    const projectId = await seedProject(project)

    const res = await save(projectId, project, CREATED_WATERCOURSE, {
      ref: 'W1 renamed'
    })

    expect(res.statusCode, res.payload).toBe(HTTP_OK)
    expect(
      (await storedProject(projectId)).postIntervention.watercourses[0]
    ).toMatchObject({
      ref: 'W1 renamed',
      proposed: { type: 'Ditches', condition: 'Moderate' },
      orangeFlags: []
    })
  })

  it('re-evaluates on a save that changes the comments only, or no value at all, to the same flags and trading rules', async () => {
    const project = projectFixture()
    const projectId = await seedProject(project)
    const payload = createdAreaEdit({ condition: 'Fairly Good' })
    await save(projectId, project, CREATED_AREA, payload)
    const first = await storedProject(projectId)
    expect(first.postIntervention.habitats[0].orangeFlags).toEqual(['FLAG7'])

    const unchanged = await save(projectId, project, CREATED_AREA, payload)
    expect(unchanged.statusCode).toBe(HTTP_OK)
    expect(await storedProject(projectId)).toEqual(first)

    const commented = await save(projectId, project, CREATED_AREA, {
      ...payload,
      comment: 'Sown in the first season'
    })
    expect(commented.statusCode, commented.payload).toBe(HTTP_OK)
    const stored = await storedProject(projectId)
    expect(stored.postIntervention.habitats[0]).toEqual({
      ...first.postIntervention.habitats[0],
      comment: 'Sown in the first season'
    })
    expect(stored.postIntervention.tradingRules).toEqual(
      first.postIntervention.tradingRules
    )
  })

  it('writes the flags onto a habitat saved before flags were derived, and onto that habitat only', async () => {
    const project = projectFixture()
    for (const layer of LAYERS) {
      for (const feature of project.postIntervention[layer]) {
        delete feature.orangeFlags
      }
    }
    const projectId = await seedProject(project)

    const res = await save(
      projectId,
      project,
      CREATED_AREA,
      createdAreaEdit({ condition: 'Fairly Good' })
    )

    expect(res.statusCode).toBe(HTTP_OK)
    const stored = await storedProject(projectId)
    expect(stored.postIntervention.habitats[0].orangeFlags).toEqual(['FLAG7'])
    expect(otherHabitats(stored.postIntervention, CREATED_AREA)).toEqual(
      otherHabitats(project.postIntervention, CREATED_AREA)
    )
  })

  it('leaves another habitat’s flags as they were, even where its stored values no longer raise them (AC1)', async () => {
    const project = projectFixture()
    // Flags only a re-evaluation of these habitats would remove.
    project.postIntervention.habitats[1].orangeFlags = ['FLAG8']
    project.postIntervention.hedgerows[0].orangeFlags = ['FLAG4']
    project.baseline.habitats[0].orangeFlags = ['FLAG10']
    const projectId = await seedProject(project)

    const res = await save(projectId, project, CREATED_AREA, createdAreaEdit())

    expect(res.statusCode).toBe(HTTP_OK)
    const stored = await storedProject(projectId)
    expect(flagsByLayer(stored.postIntervention)).toEqual({
      habitats: [[], ['FLAG8'], ['FLAG7']],
      hedgerows: [['FLAG4'], []],
      watercourses: [[]]
    })
    expect(flagsByLayer(stored.baseline)).toEqual({
      habitats: [['FLAG10'], []],
      hedgerows: [[]],
      watercourses: [['FLAG7']]
    })
  })
})

describe('orange flags on a BNG Service template watercourse save (BMD-1136)', () => {
  // This save re-derives the whole post-intervention document, because a
  // watercourse edit can move the figures of the watercourses that share its
  // baseline parent. So every post-intervention habitat's flags are derived
  // again from its stored values, not only the edited one's (the QA note in
  // the ticket's "Edge case - degraded watercourses" comment). A habitat
  // whose flags already match its values comes out holding the same ones; a
  // stale flag is put right. The baseline's are not touched.
  const NO_ENCROACHMENT = {
    watercourseEncroachment: 'No Encroachment',
    riparianEncroachment: 'No Encroachment/No Encroachment'
  }

  /** A baseline ditch the length of two created pieces. */
  function parentDitch() {
    return {
      featureId: randomUUID(),
      ref: 'Parent',
      type: 'Ditches',
      condition: 'Moderate',
      sizeMetres: 2 * DITCH_LENGTH_METRES,
      strategicSignificance: 'Low',
      ...NO_ENCROACHMENT
    }
  }

  /** A Created ditch linked to its baseline parent, half the parent's length. */
  function createdPiece(parent, ref, proposed = {}, orangeFlags = []) {
    return {
      featureId: randomUUID(),
      parentFeatureId: parent.featureId,
      ref,
      retentionCategory: 'Created',
      sizeMetres: DITCH_LENGTH_METRES,
      status: 'Incomplete',
      units: null,
      baseline: {},
      proposed: {
        type: 'Ditches',
        condition: 'Moderate',
        strategicSignificance: 'Low',
        advanceYears: 0,
        delayYears: 0,
        ...NO_ENCROACHMENT,
        ...proposed
      },
      orangeFlags
    }
  }

  it('saves the edited watercourse’s flags, derives every other post-intervention habitat’s again, and leaves the baseline’s', async () => {
    // A flag a baseline watercourse never raises: it stays if the save
    // leaves the baseline alone.
    const parent = { ...parentDitch(), orangeFlags: ['FLAG9'] }
    // N1's "Fairly Good" condition raises FLAG7. It goes in holding FLAG9,
    // which its values do not raise, so the test can tell flags derived again
    // from flags kept.
    const staleArea = {
      ...projectFixture().postIntervention.habitats[FLAGGED_AREA.index],
      orangeFlags: ['FLAG9']
    }
    const project = {
      name: 'Template watercourse edit rules IT',
      baseline: { watercourses: [parent] },
      postIntervention: {
        template: { name: 'bng-service', version: '1.0' },
        habitats: [staleArea],
        watercourses: [
          createdPiece(parent, 'First'),
          createdPiece(parent, 'Second', { condition: 'Fairly Poor' }, [
            'FLAG7'
          ])
        ]
      }
    }
    const projectId = await seedProject(project)

    const res = await save(
      projectId,
      project,
      CREATED_WATERCOURSE,
      createdWatercourseEdit({ ref: 'First', advanceYears: 1 })
    )

    expect(res.statusCode, res.payload).toBe(HTTP_OK)
    const stored = await storedProject(projectId)
    expect(stored.postIntervention.watercourses[0]).toMatchObject({
      proposed: { condition: 'Good', advanceYears: 1 },
      orangeFlags: ['FLAG4']
    })
    // 'Second' went in with the flag its values raise, and holds it still.
    expect(stored.postIntervention.watercourses[1].orangeFlags).toEqual([
      'FLAG7'
    ])
    // N1's stale FLAG9 is replaced by the flag its values raise.
    expect(stored.postIntervention.habitats[0].orangeFlags).toEqual(['FLAG7'])
    expect(stored.baseline.watercourses[0].orangeFlags).toEqual(['FLAG9'])
    expect(stored.postIntervention.tradingRules.watercourses).toBeDefined()
  })

  // A Created watercourse linked to a parent may be created 10 or more years
  // in advance only when more encroachment is its one change, and its length
  // is judged as the parent's Created pieces of the parent's type together.
  // So a sibling created that far in advance is the habitat a save of another
  // piece is most likely to disturb. A save that changes the other piece's
  // condition or encroachment leaves it as it was. A save that changes the
  // other piece's type does not: BMD-1230 is to prevent that edit, and its
  // test belongs there.
  describe('a sibling created 10 or more years in advance', () => {
    const MORE_ENCROACHMENT = { watercourseEncroachment: 'Minor' }
    const SIBLING_WITH_HEAD_START = {
      ref: 'Second',
      status: 'Complete',
      proposed: {
        type: 'Ditches',
        advanceYears: ENCROACHMENT_ONLY_ADVANCE_YEARS
      },
      orangeFlags: ['FLAG1', 'FLAG6']
    }

    /** The edit form's values for 'First' as it was seeded. */
    function firstPieceEdit(overrides = {}) {
      return createdWatercourseEdit({
        ref: 'First',
        condition: 'Moderate',
        ...MORE_ENCROACHMENT,
        ...overrides
      })
    }

    /**
     * A baseline ditch drawn as two Created pieces with more encroachment,
     * the second created 10 years in advance, after a save of the first that
     * changes nothing: the pieces are the parent's length between them, so
     * 'Second' holds its advance and is flagged for it.
     *
     * @returns {Promise<{ project: object, projectId: string, sibling: () => Promise<object> }>}
     */
    async function siblingProject() {
      const parent = parentDitch()
      const project = {
        name: 'Template watercourse sibling advance IT',
        baseline: { watercourses: [parent] },
        postIntervention: {
          template: { name: 'bng-service', version: '1.0' },
          watercourses: [
            createdPiece(parent, 'First', MORE_ENCROACHMENT),
            {
              ...createdPiece(parent, 'Second', {
                ...MORE_ENCROACHMENT,
                advanceYears: ENCROACHMENT_ONLY_ADVANCE_YEARS
              }),
              // The advance as uploaded, which a save restores from.
              properties: {
                'Habitat created in advance/years':
                  ENCROACHMENT_ONLY_ADVANCE_YEARS,
                'Delay in starting habitat creation/years': 0
              }
            }
          ]
        }
      }
      const projectId = await seedProject(project)
      const sibling = async () =>
        (await storedProject(projectId)).postIntervention.watercourses[1]
      const res = await save(
        projectId,
        project,
        CREATED_WATERCOURSE,
        firstPieceEdit()
      )
      expect(res.statusCode, res.payload).toBe(HTTP_OK)
      const seeded = await sibling()
      expect(seeded).toMatchObject(SIBLING_WITH_HEAD_START)
      expect(seeded.units).toBeGreaterThan(0)
      return { project, projectId, sibling }
    }

    it.each([
      ['condition', { condition: 'Poor' }],
      ['encroachment', { watercourseEncroachment: 'Major' }]
    ])(
      'is left as it was by a save that changes the other piece’s %s',
      async (_attribute, change) => {
        const { project, projectId, sibling } = await siblingProject()
        const withHeadStart = await sibling()

        const res = await save(
          projectId,
          project,
          CREATED_WATERCOURSE,
          firstPieceEdit(change)
        )

        expect(res.statusCode, res.payload).toBe(HTTP_OK)
        expect(await sibling()).toEqual(withHeadStart)
      }
    )
  })
})

describe('trading rules on a post-intervention habitat save (BMD-1136 AC8)', () => {
  /**
   * The fixture with every editable habitat priced by a save, so each unit
   * type holds trading rules figures before the edit under test.
   *
   * @returns {Promise<{ project: object, projectId: string, before: object }>}
   *   `before` is the project as stored once every habitat is priced
   */
  async function pricedProject() {
    const project = projectFixture()
    const projectId = await seedProject(project)
    const saves = [
      [CREATED_AREA, createdAreaEdit()],
      // 1 ha of Other neutral grassland, against the 4 units of it A-L loses.
      [
        ENHANCED_AREA,
        enhancedAreaEdit({ habitatType: 'Other neutral grassland' })
      ],
      [CREATED_HEDGEROW, createdHedgerowEdit()],
      [ENHANCED_HEDGEROW, enhancedHedgerowEdit()],
      [CREATED_WATERCOURSE, createdWatercourseEdit()]
    ]
    for (const [habitat, payload] of saves) {
      const res = await save(projectId, project, habitat, payload)
      expect(res.statusCode, res.payload).toBe(HTTP_OK)
    }
    return { project, projectId, before: await storedProject(projectId) }
  }

  it('recalculates the area trading rules from every area habitat, and re-derives their statuses', async () => {
    const { project, projectId, before } = await pricedProject()
    const statusesBefore = await tradingRuleStatuses(projectId)
    // The enhanced parcel's Other neutral grassland covers the 4 units of it
    // the lost parcel A-L held, so Grassland is in surplus.
    const { medium: mediumBefore } =
      before.postIntervention.tradingRules.areaHabitats
    expect(mediumBefore.broadHabitats).toEqual([
      {
        broadHabitat: 'Grassland',
        netUnitChange: expect.closeTo(
          before.postIntervention.habitats[1].units - 4
        )
      }
    ])
    expect(mediumBefore.deficit).toBe(0)
    expect(statusesBefore.areaHabitats).toMatchObject({
      medium: 'Met',
      overall: 'Met'
    })

    // The ticket's example: the enhanced parcel moves to a Medium habitat of
    // another broad habitat, leaving Grassland 4 units short.
    const res = await save(
      projectId,
      project,
      ENHANCED_AREA,
      enhancedAreaEdit({
        broadType: 'Heathland and shrub',
        habitatType: 'Mixed scrub'
      })
    )

    expect(res.statusCode, res.payload).toBe(HTTP_OK)
    const stored = await storedProject(projectId)
    const { tradingRules } = stored.postIntervention
    expect(tradingRules.areaHabitats.medium).toEqual({
      broadHabitats: [
        { broadHabitat: 'Grassland', netUnitChange: -4 },
        {
          broadHabitat: 'Heathland and shrub',
          netUnitChange: expect.closeTo(res.result.units)
        }
      ],
      surplus: expect.closeTo(res.result.units),
      deficit: -4
    })
    // The created parcel's Low units are counted as they were saved: the
    // figures are taken over every area habitat, not the edited one alone.
    expect(tradingRules.areaHabitats.low.netUnitChange).toBeCloseTo(
      stored.postIntervention.habitats[0].units - 2
    )

    const statuses = await tradingRuleStatuses(projectId)
    expect(statuses.areaHabitats).toMatchObject({
      medium: 'Not met',
      overall: 'Not met'
    })

    // The other unit types' results are unchanged.
    expect(tradingRules.hedgerows).toEqual(
      before.postIntervention.tradingRules.hedgerows
    )
    expect(tradingRules.watercourses).toEqual(
      before.postIntervention.tradingRules.watercourses
    )
    expect(statuses.hedgerows).toEqual(statusesBefore.hedgerows)
    expect(statuses.watercourses).toEqual(statusesBefore.watercourses)
  })

  it.each([
    {
      unitType: 'hedgerow',
      habitat: CREATED_HEDGEROW,
      payload: createdHedgerowEdit({ condition: 'Moderate' }),
      edited: 'hedgerows',
      untouched: ['areaHabitats', 'watercourses']
    },
    {
      unitType: 'watercourse',
      habitat: CREATED_WATERCOURSE,
      payload: createdWatercourseEdit({ condition: 'Moderate' }),
      edited: 'watercourses',
      untouched: ['areaHabitats', 'hedgerows']
    }
  ])(
    'recalculates the $unitType trading rules on a $unitType save, and leaves the other unit types’ results as they were',
    async ({ habitat, payload, edited, untouched }) => {
      const { project, projectId, before } = await pricedProject()
      const statusesBefore = await tradingRuleStatuses(projectId)

      const res = await save(projectId, project, habitat, payload)

      expect(res.statusCode, res.payload).toBe(HTTP_OK)
      const stored = await storedProject(projectId)
      const unitsBefore =
        before.postIntervention[habitat.layer][habitat.index].units
      // A lower target condition delivers fewer units.
      expect(res.result.units).toBeLessThan(unitsBefore)
      expect(stored.postIntervention.tradingRules[edited]).not.toEqual(
        before.postIntervention.tradingRules[edited]
      )
      const statuses = await tradingRuleStatuses(projectId)
      for (const unitType of untouched) {
        expect(stored.postIntervention.tradingRules[unitType]).toEqual(
          before.postIntervention.tradingRules[unitType]
        )
        expect(statuses[unitType]).toEqual(statusesBefore[unitType])
      }
    }
  )
})

describe('a post-intervention habitat save that is refused (BMD-1136 AC9)', () => {
  /**
   * The fixture with its enhanced area habitat saved started in advance, so
   * the project holds flags and trading rules a refused save could disturb.
   */
  async function savedProject() {
    const project = projectFixture()
    const projectId = await seedProject(project)
    const res = await save(
      projectId,
      project,
      ENHANCED_AREA,
      enhancedAreaEdit({ advanceYears: 1 })
    )
    expect(res.statusCode, res.payload).toBe(HTTP_OK)
    const before = await storedProject(projectId)
    expect(before.postIntervention.habitats[1].orangeFlags).toEqual(['FLAG4'])
    expect(before.postIntervention.tradingRules).toBeDefined()
    return { project, projectId, before }
  }

  it('leaves the flags and trading rules as they were when the save fails validation', async () => {
    const { project, projectId, before } = await savedProject()

    // A blank reference is refused before anything is read or written.
    const res = await save(
      projectId,
      project,
      ENHANCED_AREA,
      enhancedAreaEdit({ ref: '   ', condition: 'Fairly Poor' })
    )

    expect(res.statusCode).toBe(HTTP_BAD_REQUEST)
    expect(await storedProject(projectId)).toEqual(before)
  })

  it('leaves the flags and trading rules as they were when the save is not a valid enhancement', async () => {
    const { project, projectId, before } = await savedProject()

    // The baseline's own condition is no enhancement of it.
    const res = await save(
      projectId,
      project,
      ENHANCED_AREA,
      enhancedAreaEdit({ condition: 'Poor', delayYears: 2 })
    )

    expect(res.statusCode).toBe(HTTP_UNPROCESSABLE)
    expect(res.result.code).toBe('ENHANCEMENT_NOT_VALID')
    expect(await storedProject(projectId)).toEqual(before)
  })

  it('leaves the flags and trading rules as they were when the save names a habitat the form does not offer', async () => {
    const { project, projectId, before } = await savedProject()

    // A High distinctiveness habitat is out of scope, so no list offers it
    // and the save fails validation before anything is written.
    const res = await save(
      projectId,
      project,
      CREATED_AREA,
      createdAreaEdit({
        habitatType: 'Lowland meadows',
        condition: 'Fairly Good'
      })
    )

    expect(res.statusCode, res.payload).toBe(HTTP_BAD_REQUEST)
    expect(await storedProject(projectId)).toEqual(before)
  })
})
