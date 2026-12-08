import { copyFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { afterAll, beforeAll, expect, it } from 'vitest'

import { describeServiceTemplate } from '../test/helpers/template-mode.js'
import { baselineHabitatOutcomes } from '../src/utilities/enrichment/post-intervention/lineage-outcomes.js'
import { HTTP_OK } from './helpers/http-status.js'
import { fixturePath } from './helpers/upload-fixtures.js'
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

const EVERY_COLUMN = 'service-template/default-site.gpkg'
// The harness's incomplete/ files: the default site, with a watercourse that
// gets worse recorded so the service saves it Incomplete.
const ADVANCE_NOT_ENCROACHMENT =
  'service-template/degrade-watercourse-advance-not-encroachment.gpkg'
const ENCROACHMENT_NO_ADVANCE =
  'service-template/degrade-watercourse-encroachment-no-advance.gpkg'
const AREA_PI = 'Area Habitats Post-Intervention'
const INCOMPLETE = 'Incomplete'
const COMPLETE = 'Complete'

let scratch
beforeAll(() => {
  scratch = mkdtempSync(path.join(tmpdir(), 'service-template-outcomes-'))
})
afterAll(() => {
  rmSync(scratch, { recursive: true, force: true })
})

async function uploadCombined(projectId, fixture, filePath) {
  return callPostInterventionValidate(await uploadFixture(fixture, filePath), {
    projectId
  })
}

const byRef = (features, ref) => features.find((f) => f.ref === ref)

describeServiceTemplate(
  'What a BNG Service template upload does to its baseline habitats — with the service-template flag on',
  () => {
    it('records each baseline habitat it loses, and how', async () => {
      const project = await createProject('Lineage outcomes')

      const res = await uploadCombined(project.id, EVERY_COLUMN)

      expect(res.result).toEqual({ valid: true, errors: [] })
      const { baseline, postIntervention } = await fetchProject(project.id)
      const lost = postIntervention.lostHabitats
      // R002, a ditch, has no post-intervention habitat.
      const ditch = byRef(baseline.watercourses, 'R002')
      expect(lost).toContainEqual({
        layer: 'watercourses',
        featureId: ditch.featureId,
        ref: 'R002',
        type: 'Ditches',
        outcome: 'removed',
        lostSizeMetres: ditch.sizeMetres,
        recreatedAs: []
      })
      // Every habitat that gets worse is its parent lost and re-created.
      const recreated = lost.filter((e) => e.outcome === 'lostAndRecreated')
      expect(recreated.length).toBeGreaterThan(0)
      for (const entry of recreated) {
        expect(entry.recreatedAs.length, entry.ref).toBeGreaterThan(0)
        for (const featureId of entry.recreatedAs) {
          const child = postIntervention[entry.layer].find(
            (f) => f.featureId === featureId
          )
          expect(child.parentFeatureId).toBe(entry.featureId)
          expect(child.retentionCategory).toBe('Created')
        }
      }
      expect(
        lost.some((e) => e.outcome === 'removed' && e.layer === 'habitats')
      ).toBe(false)
    })

    // BMD-1206: what the baseline summary pages show for each baseline
    // habitat, in its Retained, Enhanced and Lost columns.
    it('records what is retained, enhanced and lost of every baseline habitat, and clears it with a baseline-only upload', async () => {
      const project = await createProject('Baseline outcomes')

      const res = await uploadCombined(project.id, EVERY_COLUMN)

      expect(res.result).toEqual({ valid: true, errors: [] })
      const { baseline, postIntervention } = await fetchProject(project.id)
      const outcomes = postIntervention.baselineOutcomes
      const layers = [
        'habitats',
        'verticalHabitats',
        'trees',
        'hedgerows',
        'watercourses'
      ]
      // One for each baseline habitat.
      expect(
        outcomes.map(({ layer, featureId }) => `${layer}:${featureId}`).sort()
      ).toEqual(
        layers
          .flatMap((layer) =>
            (baseline[layer] ?? []).map((f) => `${layer}:${f.featureId}`)
          )
          .sort()
      )
      const lostByFeature = new Map(
        postIntervention.lostHabitats.map((entry) => [entry.featureId, entry])
      )
      for (const outcome of outcomes) {
        const parent = baseline[outcome.layer].find(
          (f) => f.featureId === outcome.featureId
        )
        const sizeField =
          'sizeMetres' in outcome.lost ? 'sizeMetres' : 'sizeSquareMetres'
        const lost = lostByFeature.get(outcome.featureId)
        // Lost as the lost habitats record it, and nothing when not there.
        expect(outcome.lost[sizeField], parent.ref).toBe(
          lost?.lostSizeMetres ?? lost?.lostSizeSquareMetres ?? 0
        )
        // The three add up to the parent, as on the Metric's baseline sheet.
        expect(
          outcome.retained.units + outcome.enhanced.units + outcome.lost.units,
          parent.ref
        ).toBeCloseTo(parent.units)
        // Each share carries the parent's units in proportion to its size.
        for (const share of [
          outcome.retained,
          outcome.enhanced,
          outcome.lost
        ]) {
          expect(share.units, parent.ref).toBeCloseTo(
            (parent.units * share[sizeField]) / parent[sizeField]
          )
        }
      }
      // R002, a ditch with no post-intervention habitat, is lost in full.
      const ditch = byRef(baseline.watercourses, 'R002')
      expect(
        outcomes.find((outcome) => outcome.featureId === ditch.featureId)
      ).toEqual({
        layer: 'watercourses',
        featureId: ditch.featureId,
        retained: { sizeMetres: 0, units: 0 },
        enhanced: { sizeMetres: 0, units: 0 },
        lost: { sizeMetres: ditch.sizeMetres, units: ditch.units }
      })
      // The file keeps some habitats: not everything is lost.
      expect(
        outcomes.some(
          (outcome) => outcome.retained.units > 0 || outcome.enhanced.units > 0
        )
      ).toBe(true)

      // A baseline-only upload replaces the baseline and drops the
      // post-intervention document, its outcomes with it.
      const baselineOnly = await callValidate(
        await uploadFixture(EVERY_COLUMN),
        { projectId: project.id }
      )

      expect(baselineOnly.result).toEqual({ valid: true, errors: [] })
      const afterBaselineOnly = await fetchProject(project.id)
      expect(afterBaselineOnly.baseline.habitats.length).toBeGreaterThan(0)
      expect(afterBaselineOnly).not.toHaveProperty('postIntervention')
    })

    it('saves a watercourse that gets worse other than by encroachment, 10 years in advance, Incomplete with no advance', async () => {
      const project = await createProject('Lineage watercourse advance')

      const res = await uploadCombined(project.id, ADVANCE_NOT_ENCROACHMENT)

      expect(res.result).toEqual({ valid: true, errors: [] })
      const { watercourses } = (await fetchProject(project.id)).postIntervention
      const worse = byRef(watercourses, 'R005')
      expect(worse.status).toBe(INCOMPLETE)
      expect(worse.units).toBeNull()
      expect(worse.proposed.advanceYears).toBeNull()
      // An encroachment-only change may be created 10 years in advance.
      const encroached = byRef(watercourses, 'R004')
      expect(encroached.status).toBe(COMPLETE)
      expect(encroached.proposed.advanceYears).toBe(10)
    })

    // BMD-1207 AC5, which supersedes BMD-1083 AC17: the blank is 0 years, so
    // the row is no longer Incomplete for want of an advance.
    it('saves an encroachment-only change with no years in advance as created 0 years in advance', async () => {
      const project = await createProject('Lineage encroachment no advance')

      const res = await uploadCombined(project.id, ENCROACHMENT_NO_ADVANCE)

      expect(res.result).toEqual({ valid: true, errors: [] })
      const { watercourses } = (await fetchProject(project.id)).postIntervention
      const encroached = byRef(watercourses, 'R004')
      expect(encroached.status).toBe(COMPLETE)
      expect(encroached.units).toBeGreaterThan(0)
      expect(encroached.proposed).toMatchObject({
        advanceYears: 0,
        delayYears: 0
      })
    })

    it('saves a habitat whose years in advance are text, from an older template copy, Incomplete with no advance', async () => {
      const project = await createProject('Lineage text advance')
      const filePath = path.join(scratch, 'text-advance.gpkg')
      copyFileSync(fixturePath(EVERY_COLUMN), filePath)
      const db = new Database(filePath)
      let ref
      try {
        const row = db
          .prepare(
            `SELECT fid, "Habitat Ref" AS ref FROM "${AREA_PI}" WHERE "Retention Category" = 'Created' ORDER BY fid LIMIT 1`
          )
          .get()
        ref = row.ref
        db.prepare(
          `UPDATE "${AREA_PI}" SET "Habitat created in advance/years" = 'Habitat already in target condition', "Delay in starting habitat creation/years" = 'N/A' WHERE fid = ?`
        ).run(row.fid)
      } finally {
        db.close()
      }

      const res = await uploadCombined(project.id, EVERY_COLUMN, filePath)

      expect(res.result).toEqual({ valid: true, errors: [] })
      const { habitats } = (await fetchProject(project.id)).postIntervention
      const created = habitats.find(
        (f) => f.ref === ref && f.retentionCategory === 'Created'
      )
      expect(created.status).toBe(INCOMPLETE)
      expect(created.proposed.advanceYears).toBeNull()
      expect(created.proposed.delayYears).toBeNull()
    })

    it('saves the lost habitats a post-intervention edit changes', async () => {
      const { server, headers } = getPersistenceTestContext()
      const project = await createProject('Lineage outcomes after an edit')
      await uploadCombined(project.id, EVERY_COLUMN)
      const stored = await fetchProject(project.id)
      // H014 is Blackthorn scrub Created over Tall forbs: its parent is lost
      // to another type, not re-created.
      const parent = byRef(stored.baseline.habitats, 'H014')
      const creation = byRef(stored.postIntervention.habitats, 'H014')
      const lostParent = () =>
        fetchProject(project.id).then(({ postIntervention }) =>
          postIntervention.lostHabitats.find(
            (entry) => entry.featureId === parent.featureId
          )
        )
      expect(await lostParent()).toEqual(
        expect.objectContaining({ outcome: 'lost', recreatedAs: [] })
      )

      const res = await server.inject({
        method: 'PUT',
        url: `/projects/${project.id}/post-intervention/habitats/${creation.featureId}`,
        headers,
        // Its parent's own type, in a lower condition, 30+ years in advance:
        // the parent recorded as getting worse, as the guide's steps ask. The
        // Created area edit page's whole form (BMD-1048).
        payload: {
          ref: creation.ref,
          broadType: 'Sparsely vegetated land',
          habitatType: 'Tall forbs',
          condition: 'Poor',
          strategicSignificance: creation.proposed.strategicSignificance,
          advanceYears: '30+',
          delayYears: 0
        }
      })

      expect(res.statusCode).toBe(HTTP_OK)
      expect(await lostParent()).toEqual(
        expect.objectContaining({
          outcome: 'lostAndRecreated',
          recreatedAs: [creation.featureId]
        })
      )
    })

    // BMD-1206: the edit's surgical update writes the refreshed outcomes to
    // postIntervention.baselineOutcomes, replacing what was saved there.
    it('replaces the saved baseline outcomes when a post-intervention edit is saved', async () => {
      const { server, headers, dbClient } = getPersistenceTestContext()
      const project = await createProject('Baseline outcomes after an edit')
      await uploadCombined(project.id, EVERY_COLUMN)
      const stored = await fetchProject(project.id)
      const creation = byRef(stored.postIntervention.habitats, 'H014')
      await dbClient.query(
        `UPDATE bng.projects
           SET project = jsonb_set(project, '{postIntervention,baselineOutcomes}', '[]'::jsonb)
         WHERE id = $1`,
        [project.id]
      )
      expect(
        (await fetchProject(project.id)).postIntervention.baselineOutcomes
      ).toEqual([])

      const res = await server.inject({
        method: 'PUT',
        url: `/projects/${project.id}/post-intervention/habitats/${creation.featureId}`,
        headers,
        payload: {
          ref: creation.ref,
          broadType: 'Sparsely vegetated land',
          habitatType: 'Tall forbs',
          condition: 'Poor',
          strategicSignificance: creation.proposed.strategicSignificance,
          advanceYears: '30+',
          delayYears: 0
        }
      })

      expect(res.statusCode).toBe(HTTP_OK)
      const saved = await fetchProject(project.id)
      expect(saved.postIntervention.baselineOutcomes).toEqual(
        baselineHabitatOutcomes(saved.postIntervention, saved.baseline)
      )
      expect(saved.postIntervention.baselineOutcomes.length).toBeGreaterThan(0)
    })

    it('carries a baseline edit to every row that names the edited feature as its parent, whatever their refs (BMD-1086)', async () => {
      const { server, headers } = getPersistenceTestContext()
      const project = await createProject('Lineage after a baseline edit')
      await uploadCombined(project.id, EVERY_COLUMN)
      const stored = await fetchProject(project.id)
      // HG018, a Native hedgerow in Good condition, is Retained in part as
      // HG018a and degraded in part as HG018b: neither shares its ref.
      const parent = byRef(stored.baseline.hedgerows, 'HG018')
      const children = stored.postIntervention.hedgerows.filter(
        (f) => f.parentFeatureId === parent.featureId
      )
      expect(children.map((f) => f.ref).sort()).toEqual(['HG018a', 'HG018b'])
      const retainedBefore = byRef(stored.postIntervention.hedgerows, 'HG018a')
      expect(retainedBefore.baseline.condition).toBe('Good')

      const res = await server.inject({
        method: 'PUT',
        url: `/projects/${project.id}/features/${parent.featureId}`,
        headers,
        payload: { habitatType: 'Native hedgerow', condition: 'Poor' }
      })

      expect(res.statusCode).toBe(HTTP_OK)
      const { postIntervention } = await fetchProject(project.id)
      const retained = byRef(postIntervention.hedgerows, 'HG018a')
      const degraded = byRef(postIntervention.hedgerows, 'HG018b')
      expect(retained.baseline.condition).toBe('Poor')
      // Retained: its proposed side is its baseline's, so it moves too, and
      // so do its units.
      expect(retained.proposed.condition).toBe('Poor')
      expect(retained.units).toBeLessThan(retainedBefore.units)
      expect(degraded.baseline.condition).toBe('Poor')
    })
  }
)
