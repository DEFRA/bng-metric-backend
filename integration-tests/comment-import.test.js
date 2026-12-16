import { describe, afterEach, expect, it } from 'vitest'
import { copyFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'

import { fixturePath } from './helpers/upload-fixtures.js'
import { HTTP_OK } from './helpers/http-status.js'
import {
  callPostInterventionValidate,
  createProject,
  fetchProject,
  getPersistenceTestContext,
  registerPersistenceTestHooks,
  uploadFixture
} from './helpers/persistence-test-setup.js'

registerPersistenceTestHooks()

const temporaryDirectories = []

afterEach(async () => {
  for (const directory of temporaryDirectories.splice(0)) {
    await rm(directory, { recursive: true, force: true })
  }
})

function commentOf(features, ref) {
  return features.find((feature) => feature.ref === ref)?.comment
}

const TEMPLATE_FIXTURE = 'service-template/plain-site.gpkg'

/**
 * A copy of the template fixture with attribute-only edits.
 *
 * @param {(db: import('better-sqlite3').Database) => void} edit
 * @returns {Promise<string>} the upload id
 */
async function editedTemplate(edit) {
  const directory = await mkdtemp(path.join(tmpdir(), 'comment-template-'))
  temporaryDirectories.push(directory)
  const file = path.join(directory, 'comments.gpkg')
  await copyFile(fixturePath(TEMPLATE_FIXTURE), file)
  const db = new Database(file)
  try {
    edit(db)
  } finally {
    db.close()
  }
  return uploadFixture(TEMPLATE_FIXTURE, file)
}

function setComment(db, table, ref, comment) {
  db.prepare(`UPDATE "${table}" SET "Comment" = ? WHERE "Habitat Ref" = ?`).run(
    comment,
    ref
  )
}

describe('habitat comments on a BNG Service template upload', () => {
  it('saves the Baseline and Post-Intervention comments for Retained, Enhanced and Created rows', async () => {
    const project = await createProject('Template comment placement')
    const uploadId = await editedTemplate((db) => {
      setComment(db, 'Area Habitats Baseline', 'H001', '  baseline enhanced  ')
      setComment(db, 'Area Habitats Baseline', 'H002', 'baseline retained')
      setComment(db, 'Area Habitats Baseline', 'H005', 'baseline created')
      setComment(db, 'Area Habitats Post-Intervention', 'H001', 'pi enhanced')
      setComment(
        db,
        'Area Habitats Post-Intervention',
        'H002',
        '  pi retained  '
      )
      setComment(db, 'Area Habitats Post-Intervention', 'H005', 'pi created')
    })

    const response = await callPostInterventionValidate(uploadId, {
      projectId: project.id
    })
    expect(response.statusCode).toBe(HTTP_OK)
    expect(response.result).toEqual({ valid: true, errors: [] })

    const stored = await fetchProject(project.id)
    expect(commentOf(stored.baseline.habitats, 'H001')).toBe(
      'baseline enhanced'
    )
    expect(commentOf(stored.baseline.habitats, 'H002')).toBe(
      'baseline retained'
    )
    expect(commentOf(stored.baseline.habitats, 'H005')).toBe('baseline created')
    expect(commentOf(stored.postIntervention.habitats, 'H001')).toBe(
      'pi enhanced'
    )
    expect(commentOf(stored.postIntervention.habitats, 'H002')).toBe(
      'pi retained'
    )
    expect(commentOf(stored.postIntervention.habitats, 'H005')).toBe(
      'pi created'
    )
  })

  it("leaves a Retained row's own imported comment alone when the baseline comment is edited", async () => {
    const project = await createProject('Template comment edit')
    const uploadId = await editedTemplate((db) => {
      setComment(db, 'Area Habitats Baseline', 'H002', 'baseline retained')
      setComment(db, 'Area Habitats Post-Intervention', 'H002', 'pi retained')
    })
    expect(
      (
        await callPostInterventionValidate(uploadId, {
          projectId: project.id
        })
      ).statusCode
    ).toBe(HTTP_OK)

    const imported = await fetchProject(project.id)
    const habitat = imported.baseline.habitats.find(
      (feature) => feature.ref === 'H002'
    )
    const { server, headers } = getPersistenceTestContext()
    const updated = await server.inject({
      method: 'PUT',
      url: `/projects/${project.id}/features/${habitat.featureId}`,
      headers,
      payload: {
        broadType: habitat.broadType,
        habitatType: habitat.type,
        condition: habitat.condition,
        comment: 'edited baseline retained'
      }
    })
    expect(updated.statusCode).toBe(HTTP_OK)
    expect(updated.result.feature.comment).toBe('edited baseline retained')

    // The two documents hold separate comments on purpose: the template has
    // a Comment column on each Post-Intervention table, so the row's own
    // imported note is the surveyor's, not a copy of the baseline's, and a
    // baseline edit must not overwrite it. The re-derive a baseline edit
    // triggers runs over this row, so this also pins that it survives it.
    const stored = await fetchProject(project.id)
    expect(commentOf(stored.baseline.habitats, 'H002')).toBe(
      'edited baseline retained'
    )
    expect(commentOf(stored.postIntervention.habitats, 'H002')).toBe(
      'pi retained'
    )
  })
})
