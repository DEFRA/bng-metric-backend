// Integration read-back guard for the data dictionary.
//
// The in-process unit guard (src/validation/project-coverage.test.js) proves the
// construction code produces only schema-declared fields. This is its
// belt-and-braces companion: it drives the real HTTP write paths against a real
// Postgres with a BNG Service template file, reads the persisted JSONB straight
// back out of bng.projects (and the bng.audit_log snapshots), and asserts every
// field is declared by the Joi schema — i.e. is documented in the generated
// data dictionary — and that none is a key the schema has retired.
import { describe, expect, it } from 'vitest'

import { projectSchema } from '../src/validation/project.js'
import { undeclaredPaths } from '../src/validation/data-dictionary-paths.js'
import { documentWithoutRetiredKeys } from '../src/db/retired-keys.js'
import { HTTP_OK } from './helpers/http-status.js'
import {
  callPostInterventionValidate,
  callValidate,
  createProject,
  fetchProject,
  getPersistenceTestContext,
  registerPersistenceTestHooks,
  uploadFixture
} from './helpers/persistence-test-setup.js'

registerPersistenceTestHooks()

const SITE = 'service-template/default-site.gpkg'
const UPLOAD_TIMEOUT_MS = 60_000

async function fetchAuditSnapshots(projectId) {
  const { dbClient } = getPersistenceTestContext()
  const { rows } = await dbClient.query(
    'SELECT project FROM bng.audit_log WHERE project_id = $1 ORDER BY audited_at',
    [projectId]
  )
  return rows.map((row) => row.project)
}

/** The project, as it would be with any retired key dropped. */
const cleaned = (project) => ({
  ...project,
  baseline: documentWithoutRetiredKeys('baseline', project.baseline),
  ...(project.postIntervention && {
    postIntervention: documentWithoutRetiredKeys(
      'postIntervention',
      project.postIntervention
    )
  })
})

/** Declared by the schema, and carrying no retired key. */
function expectDeclared(project) {
  expect(undeclaredPaths(project, projectSchema)).toEqual([])
  expect(project).toEqual(cleaned(project))
}

describe('data dictionary coverage — persisted JSONB matches the schema', () => {
  it(
    'baseline and post-intervention uploads and a habitat edit persist only schema-declared fields',
    async () => {
      const { server, headers } = getPersistenceTestContext()
      const project = await createProject('Data dictionary coverage')

      const baseline = await callValidate(await uploadFixture(SITE), {
        projectId: project.id
      })
      expect(baseline.statusCode).toBe(HTTP_OK)
      expect(baseline.result.valid).toBe(true)
      const afterBaseline = await fetchProject(project.id)
      expect(afterBaseline.baseline.habitats.length).toBeGreaterThan(0)
      expectDeclared(afterBaseline)

      const combined = await callPostInterventionValidate(
        await uploadFixture(SITE),
        { projectId: project.id }
      )
      expect(combined.statusCode).toBe(HTTP_OK)
      expect(combined.result.valid).toBe(true)
      const afterCombined = await fetchProject(project.id)
      expect(afterCombined.postIntervention.habitats.length).toBeGreaterThan(0)
      expectDeclared(afterCombined)

      // A habitat edit writes derived fields, and re-derives the
      // post-intervention document.
      const target = afterCombined.baseline.habitats.find(
        (habitat) => habitat.broadType === 'Grassland'
      )
      const edit = await server.inject({
        method: 'PUT',
        url: `/projects/${project.id}/habitats/${target.featureId}`,
        headers,
        payload: {
          broadType: 'Grassland',
          habitatType: target.type,
          condition: target.condition
        }
      })
      expect(edit.statusCode, edit.payload).toBe(HTTP_OK)
      const afterEdit = await fetchProject(project.id)
      expectDeclared(afterEdit)
      const edited = afterEdit.baseline.habitats.find(
        (habitat) => habitat.featureId === target.featureId
      )
      expect(edited).toHaveProperty('conditionScore')
      expect(edited).not.toHaveProperty('habitatUnits')

      // The audit_log trigger snapshots the same document on every write.
      const snapshots = await fetchAuditSnapshots(project.id)
      expect(snapshots.length).toBeGreaterThan(0)
      for (const snapshot of snapshots) {
        expect(undeclaredPaths(snapshot, projectSchema)).toEqual([])
      }
    },
    UPLOAD_TIMEOUT_MS
  )
})
