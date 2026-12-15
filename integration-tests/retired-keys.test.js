// A project saved while the legacy template was still accepted carries the
// legacy template's attribute fields, null, on every BNG Service template
// feature, a null `count` on every tree and a null `siteName` and `area` on
// the red line. The schema no longer has them, so every write drops them
// (src/db/retired-keys.js). These seed a real template upload in exactly that
// shape and check each way the project can be written or read still works,
// and that what is written no longer has the keys.
import { describe, expect, it } from 'vitest'

import {
  RETIRED_BASELINE_FEATURE_KEYS,
  RETIRED_FEATURE_KEYS,
  RETIRED_RED_LINE_KEYS
} from '../src/db/retired-keys.js'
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
const LAYERS = [
  'habitats',
  'verticalHabitats',
  'hedgerows',
  'watercourses',
  'trees'
]
const EDIT_TIMEOUT_MS = 60_000

/** A copy of `feature` with every key in `keys` set to null. */
const withNullKeys = (feature, keys) => ({
  ...feature,
  ...Object.fromEntries(keys.map((key) => [key, null]))
})

/** A document as the service wrote it before the legacy template was retired. */
function asStoredBefore(document, documentKey) {
  const keys =
    documentKey === 'baseline'
      ? [...RETIRED_BASELINE_FEATURE_KEYS, ...RETIRED_FEATURE_KEYS]
      : []
  const stored = { ...document }
  for (const layer of LAYERS) {
    stored[layer] = (document[layer] ?? []).map((feature) =>
      withNullKeys(
        feature,
        layer === 'trees' ? [...keys, ...RETIRED_FEATURE_KEYS] : keys
      )
    )
  }
  if (documentKey === 'baseline') {
    stored.redLine = withNullKeys(document.redLine, RETIRED_RED_LINE_KEYS)
  }
  return stored
}

/** A project uploaded from both stages of SITE, stored in the old shape. */
async function storedProject() {
  const { dbClient } = getPersistenceTestContext()
  const project = await createProject('Stored before the legacy template went')
  const uploaded = await callPostInterventionValidate(
    await uploadFixture(SITE),
    { projectId: project.id }
  )
  expect(uploaded.statusCode).toBe(HTTP_OK)
  expect(uploaded.result.valid).toBe(true)
  const fresh = await fetchProject(project.id)
  const old = {
    ...fresh,
    baseline: asStoredBefore(fresh.baseline, 'baseline'),
    postIntervention: asStoredBefore(fresh.postIntervention, 'postIntervention')
  }
  await dbClient.query(
    'UPDATE bng.projects SET project = $2::jsonb WHERE id = $1',
    [project.id, JSON.stringify(old)]
  )
  expect(retiredKeysIn(await fetchProject(project.id))).not.toEqual([])
  return { projectId: project.id, project: old }
}

/** Each retired key a feature, or a red line, of `value` still has. */
function retiredKeysIn(value, path = '') {
  if (Array.isArray(value)) {
    return value.flatMap((item, index) =>
      retiredKeysIn(item, `${path}[${index}]`)
    )
  }
  if (!value || typeof value !== 'object') {
    return []
  }
  const found = []
  const isBaselineFeature = /^baseline\.\w+\[\d+\]$/.test(path)
  const isFeature = /^\w+\.\w+\[\d+\]$/.test(path)
  const isRedLine = /^\w+\.redLine$/.test(path)
  const retired = [
    ...(isFeature ? RETIRED_FEATURE_KEYS : []),
    ...(isBaselineFeature ? RETIRED_BASELINE_FEATURE_KEYS : []),
    ...(isRedLine ? RETIRED_RED_LINE_KEYS : [])
  ]
  for (const key of retired) {
    if (Object.hasOwn(value, key)) {
      found.push(`${path}.${key}`)
    }
  }
  for (const [key, child] of Object.entries(value)) {
    if (key !== 'properties' && child && typeof child === 'object') {
      found.push(...retiredKeysIn(child, path ? `${path}.${key}` : key))
    }
  }
  return found
}

function put(url, payload) {
  const { server, headers } = getPersistenceTestContext()
  return server.inject({ method: 'PUT', url, headers, payload })
}

function get(url) {
  const { server, headers } = getPersistenceTestContext()
  return server.inject({ method: 'GET', url, headers })
}

const isComplete = (feature) => feature.status === 'Complete'
const created = (features) =>
  features.find(
    (feature) => feature.retentionCategory === 'Created' && isComplete(feature)
  )

/** The edit form's values for a Created feature, as stored. */
function createdEdit(feature, extra = {}) {
  const { proposed } = feature
  return {
    ref: feature.ref,
    habitatType: proposed.type,
    condition: proposed.condition,
    strategicSignificance: proposed.strategicSignificance,
    advanceYears: proposed.advanceYears ?? 0,
    delayYears: proposed.delayYears ?? 0,
    ...extra
  }
}

describe('a project stored before the legacy template was retired', () => {
  it(
    'takes a baseline habitat edit, and re-derives its post-intervention document without the retired keys',
    async () => {
      const { projectId, project } = await storedProject()
      const habitat = project.baseline.habitats.find(
        (feature) => feature.broadType === 'Grassland'
      )

      const res = await put(
        `/projects/${projectId}/features/${habitat.featureId}`,
        {
          broadType: habitat.broadType,
          habitatType: habitat.type,
          condition: habitat.condition
        }
      )

      expect(res.statusCode, res.payload).toBe(HTTP_OK)
      expect(retiredKeysIn(res.result.feature, 'baseline.habitats[0]')).toEqual(
        []
      )
      const stored = await fetchProject(projectId)
      const index = stored.baseline.habitats.findIndex(
        (feature) => feature.featureId === habitat.featureId
      )
      expect(
        retiredKeysIn(
          stored.baseline.habitats[index],
          `baseline.habitats[${index}]`
        )
      ).toEqual([])
      // The post-intervention document, its trees included, is written whole.
      expect(
        retiredKeysIn({ postIntervention: stored.postIntervention })
      ).toEqual([])
    },
    EDIT_TIMEOUT_MS
  )

  it(
    'takes a baseline tree size edit',
    async () => {
      const { projectId, project } = await storedProject()
      const [tree] = project.baseline.trees
      const treeSize = tree.treeSize === 'Small' ? 'Medium' : 'Small'

      const res = await put(
        `/projects/${projectId}/features/${tree.featureId}`,
        {
          broadType: 'Individual trees',
          habitatType: tree.type,
          condition: tree.condition,
          treeSize
        }
      )

      expect(res.statusCode, res.payload).toBe(HTTP_OK)
      expect(res.result.feature.treeSize).toBe(treeSize)
      const stored = await fetchProject(projectId)
      expect(
        retiredKeysIn(stored.baseline.trees[0], 'baseline.trees[0]')
      ).toEqual([])
      expect(
        retiredKeysIn({ postIntervention: stored.postIntervention })
      ).toEqual([])
    },
    EDIT_TIMEOUT_MS
  )

  it.each([
    [
      'area habitat',
      'habitats',
      (feature) =>
        createdEdit(feature, { broadType: feature.proposed.broadType })
    ],
    ['hedgerow', 'hedgerows', (feature) => createdEdit(feature)],
    [
      'watercourse',
      'watercourses',
      (feature) =>
        createdEdit(feature, {
          watercourseEncroachment: feature.proposed.watercourseEncroachment,
          riparianEncroachment: feature.proposed.riparianEncroachment
        })
    ],
    [
      'tree',
      'trees',
      (feature) => createdEdit(feature, { broadType: 'Individual trees' })
    ]
  ])(
    'takes a post-intervention %s edit',
    async (_name, layer, payloadOf) => {
      const { projectId, project } = await storedProject()
      const feature = created(project.postIntervention[layer])

      const res = await put(
        `/projects/${projectId}/post-intervention/${layer}/${feature.featureId}`,
        payloadOf(feature)
      )

      expect(res.statusCode, res.payload).toBe(HTTP_OK)
      expect(retiredKeysIn(res.result, `postIntervention.${layer}[0]`)).toEqual(
        []
      )
      const stored = await fetchProject(projectId)
      const index = stored.postIntervention[layer].findIndex(
        (row) => row.featureId === feature.featureId
      )
      expect(
        retiredKeysIn(
          stored.postIntervention[layer][index],
          `postIntervention.${layer}[${index}]`
        )
      ).toEqual([])
    },
    EDIT_TIMEOUT_MS
  )

  it(
    'takes a baseline re-upload, writing a baseline without the retired keys',
    async () => {
      const { projectId } = await storedProject()

      const res = await callValidate(await uploadFixture(SITE), { projectId })

      expect(res.statusCode).toBe(HTTP_OK)
      expect(res.result.valid).toBe(true)
      expect(retiredKeysIn(await fetchProject(projectId))).toEqual([])
    },
    EDIT_TIMEOUT_MS
  )

  it(
    'takes a post-intervention re-upload, writing both documents without the retired keys',
    async () => {
      const { projectId } = await storedProject()

      const res = await callPostInterventionValidate(
        await uploadFixture(SITE),
        {
          projectId
        }
      )

      expect(res.statusCode).toBe(HTTP_OK)
      expect(res.result.valid).toBe(true)
      expect(retiredKeysIn(await fetchProject(projectId))).toEqual([])
    },
    EDIT_TIMEOUT_MS
  )

  it(
    'reads back, and renders its report and metric workbook',
    async () => {
      const { projectId } = await storedProject()

      expect((await get(`/projects/${projectId}`)).statusCode).toBe(HTTP_OK)
      const report = await get(`/projects/${projectId}/report.pdf`)
      expect(report.statusCode).toBe(HTTP_OK)
      expect(report.headers['content-type']).toBe('application/pdf')
      const workbook = await get(`/projects/${projectId}/metric.xlsx`)
      expect(workbook.statusCode).toBe(HTTP_OK)
    },
    EDIT_TIMEOUT_MS
  )
})
