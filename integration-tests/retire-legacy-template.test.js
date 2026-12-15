// changeSet 44 (changelog/db.changelog-1.18.xml) deletes the projects saved in
// the legacy template's shape. The suite runs the changeSet's own SQL file
// against seeded rows: global setup has already applied every changeSet, so
// this is the second run over a database that now holds a legacy project.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { connect } from './helpers/db.js'
import { truncateTestData } from './helpers/db-cleanup.js'

const RETIRE_SQL = readFileSync(
  path.resolve(
    import.meta.dirname,
    '../changelog/sql/retire-legacy-template-projects.sql'
  ),
  'utf8'
)
const SYSTEM_ACTOR = 'system:retire-legacy-template'
const OWNER = `it-${randomUUID()}`
const TEMPLATE = { name: 'bng-service', version: '1.0' }
const SQUARE =
  'MULTIPOLYGON(((400000 100000,400100 100000,400100 100100,400000 100100,400000 100000)))'
const FEATURE_TABLES = ['baseline_habitats', 'post_intervention_habitats']

/** A document of one habitat, as an upload writes it. */
const document = (extra = {}) => ({
  uploadId: null,
  filename: 'site.gpkg',
  fileSize: 1,
  importedAt: '2026-11-01T00:00:00.000Z',
  redLine: null,
  habitats: [{ featureId: randomUUID(), ref: 'H1' }],
  hedgerows: [],
  watercourses: [],
  ...extra
})

const legacyProject = {
  name: 'Legacy site',
  baseline: document({
    habitats: [
      {
        featureId: randomUUID(),
        ref: 'H1',
        siteName: null,
        retentionCategory: null
      }
    ]
  }),
  postIntervention: document()
}
const templateProject = {
  name: 'Template site',
  baseline: document({ template: TEMPLATE }),
  postIntervention: document({ template: TEMPLATE })
}
// A legacy baseline and no post-intervention document: only the baseline
// condition selects it.
const legacyBaselineOnlyProject = {
  name: 'Legacy baseline only',
  baseline: document()
}
const emptyProject = { name: 'No upload yet' }
// A baseline in the template's shape beside a legacy post-intervention
// document: the project is still legacy-shaped.
const halfLegacyProject = {
  name: 'Half legacy',
  baseline: document({ template: TEMPLATE }),
  postIntervention: document()
}

let dbClient
const ids = {}

async function insertProject(project) {
  const {
    rows: [row]
  } = await dbClient.query(
    `INSERT INTO bng.projects (project, user_id, last_modified_by)
     VALUES ($1::jsonb, $2, $2) RETURNING id`,
    [JSON.stringify(project), OWNER]
  )
  return row.id
}

async function addFeatureRows(projectId) {
  for (const table of FEATURE_TABLES) {
    await dbClient.query(
      `INSERT INTO bng.${table} (project_id, ref, geom)
       VALUES ($1, 'H1', ST_GeomFromText($2, 27700))`,
      [projectId, SQUARE]
    )
  }
}

async function addUpload(projectId) {
  await dbClient.query(
    `INSERT INTO bng.uploads
       (upload_id, project_id, upload_type, stage, user_id, s3_bucket, s3_key_prefix)
     VALUES ($1, $2, 'habitat-map', 'baseline', $3, 'bucket', 'prefix')`,
    [randomUUID(), projectId, OWNER]
  )
}

const count = async (sql, params) =>
  (await dbClient.query(sql, params)).rows[0].count

const projectExists = async (id) =>
  (await count('SELECT count(*)::int FROM bng.projects WHERE id = $1', [
    id
  ])) === 1

const rowsFor = async (id) => {
  const counts = {}
  for (const table of [...FEATURE_TABLES, 'uploads']) {
    counts[table] = await count(
      `SELECT count(*)::int FROM bng.${table} WHERE project_id = $1`,
      [id]
    )
  }
  return counts
}

beforeAll(async () => {
  dbClient = await connect()
  await truncateTestData(dbClient)
  for (const [key, project] of Object.entries({
    legacy: legacyProject,
    legacyBaselineOnly: legacyBaselineOnlyProject,
    template: templateProject,
    empty: emptyProject,
    halfLegacy: halfLegacyProject
  })) {
    ids[key] = await insertProject(project)
    await addFeatureRows(ids[key])
    await addUpload(ids[key])
  }
  // A later write, so the legacy project has audit history before it goes.
  await dbClient.query(
    `UPDATE bng.projects SET project = jsonb_set(project, '{name}', '"Legacy site (renamed)"')
     WHERE id = $1`,
    [ids.legacy]
  )
  await dbClient.query(RETIRE_SQL)
})

afterAll(async () => {
  await truncateTestData(dbClient)
  await dbClient.end()
})

describe('retiring the projects saved in the legacy template', () => {
  it.each(['legacy', 'legacyBaselineOnly', 'halfLegacy'])(
    'deletes the %s project, with its feature and uploads rows',
    async (key) => {
      expect(await projectExists(ids[key])).toBe(false)
      expect(await rowsFor(ids[key])).toEqual({
        baseline_habitats: 0,
        post_intervention_habitats: 0,
        uploads: 0
      })
    }
  )

  it('keeps the deleted project document in bng.audit_log, under the system actor, beside its history', async () => {
    const { rows } = await dbClient.query(
      `SELECT operation, project, previous_project, user_id, bng_project_version
         FROM bng.audit_log WHERE project_id = $1 ORDER BY audited_at, operation`,
      [ids.legacy]
    )
    expect(rows.map((row) => row.operation)).toEqual([
      'INSERT',
      'UPDATE',
      'DELETE'
    ])
    const deleted = rows.at(-1)
    const stored = { ...legacyProject, name: 'Legacy site (renamed)' }
    expect(deleted).toMatchObject({
      user_id: SYSTEM_ACTOR,
      project: stored,
      previous_project: stored,
      bng_project_version: 1
    })
  })

  it("keeps the baseline-only project's document in bng.audit_log", async () => {
    const { rows } = await dbClient.query(
      `SELECT project, previous_project, user_id FROM bng.audit_log
        WHERE project_id = $1 AND operation = 'DELETE'`,
      [ids.legacyBaselineOnly]
    )
    expect(rows).toEqual([
      {
        project: legacyBaselineOnlyProject,
        previous_project: legacyBaselineOnlyProject,
        user_id: SYSTEM_ACTOR
      }
    ])
  })

  it.each(['template', 'empty'])(
    'leaves the %s project and its rows as they were',
    async (key) => {
      expect(await projectExists(ids[key])).toBe(true)
      expect(await rowsFor(ids[key])).toEqual({
        baseline_habitats: 1,
        post_intervention_habitats: 1,
        uploads: 1
      })
      expect(
        await count(
          `SELECT count(*)::int FROM bng.audit_log
            WHERE project_id = $1 AND operation = 'DELETE'`,
          [ids[key]]
        )
      ).toBe(0)
    }
  )

  it('enables the unaudited-delete guard again', async () => {
    const { rows } = await dbClient.query(
      `SELECT tgenabled FROM pg_trigger
        WHERE tgname = 'projects_reject_unaudited_delete'`
    )
    expect(rows).toEqual([{ tgenabled: 'O' }])
    await expect(
      dbClient.query('DELETE FROM bng.projects WHERE id = $1', [ids.template])
    ).rejects.toThrow(/audited deletion workflow/)
  })

  it('changes nothing when run again', async () => {
    const before = await count('SELECT count(*)::int FROM bng.audit_log')
    await dbClient.query(RETIRE_SQL)
    expect(await count('SELECT count(*)::int FROM bng.audit_log')).toBe(before)
    expect(await projectExists(ids.template)).toBe(true)
    expect(await projectExists(ids.empty)).toBe(true)
  })
})
