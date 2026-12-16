import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

import {
  RETIRED_BASELINE_FEATURE_KEYS,
  documentWithoutRetiredKeys,
  featureWithoutRetiredKeys,
  projectWithoutRetiredKeys
} from './retired-keys.js'
import {
  habitatDataSchema,
  postInterventionDataSchema
} from '../validation/project.js'

// A project built from service-template/valid/default-site.gpkg by the
// service before the legacy template was retired: every baseline feature has
// the legacy attribute fields, null, every tree a null count, and the red
// line a null siteName and area.
const STORED = JSON.parse(
  readFileSync(
    path.resolve(
      import.meta.dirname,
      '../../test/fixtures/project-stored-before-legacy-retired.json'
    ),
    'utf8'
  )
)

const LAYERS = [
  'habitats',
  'verticalHabitats',
  'hedgerows',
  'watercourses',
  'trees'
]

describe('the stored fixture', () => {
  it('fails the schema with the retired keys, as a stored project does', () => {
    const { error } = habitatDataSchema.validate(STORED.baseline)
    expect(error.details[0].type).toBe('object.unknown')
  })
})

describe('featureWithoutRetiredKeys', () => {
  it('drops every retired key from a baseline feature, and keeps the rest', () => {
    const [stored] = STORED.baseline.habitats
    const cleaned = featureWithoutRetiredKeys('baseline', stored)
    for (const key of RETIRED_BASELINE_FEATURE_KEYS) {
      expect(cleaned).not.toHaveProperty(key)
    }
    expect(cleaned.featureId).toBe(stored.featureId)
    expect(cleaned.properties).toBe(stored.properties)
  })

  it("keeps a post-intervention feature's own retention category, and drops its count", () => {
    const [tree] = STORED.postIntervention.trees
    const cleaned = featureWithoutRetiredKeys('postIntervention', tree)
    expect(cleaned.retentionCategory).toBe(tree.retentionCategory)
    expect(cleaned).not.toHaveProperty('count')
  })

  it('does not change the feature it is given', () => {
    const [stored] = STORED.baseline.trees
    const before = structuredClone(stored)
    featureWithoutRetiredKeys('baseline', stored)
    expect(stored).toEqual(before)
  })

  it('returns a feature with no retired key as it is', () => {
    const feature = { featureId: 'f-1', ref: 'H1' }
    expect(featureWithoutRetiredKeys('baseline', feature)).toBe(feature)
  })

  it.each([null, undefined, 'text'])('returns %j as it is', (value) => {
    expect(featureWithoutRetiredKeys('baseline', value)).toBe(value)
  })
})

describe('documentWithoutRetiredKeys', () => {
  it.each([
    ['baseline', habitatDataSchema],
    ['postIntervention', postInterventionDataSchema]
  ])(
    'leaves a stored %s document passing its schema',
    (documentKey, schema) => {
      const cleaned = documentWithoutRetiredKeys(
        documentKey,
        STORED[documentKey]
      )
      expect(schema.validate(cleaned).error).toBeUndefined()
    }
  )

  it('drops siteName and area from the red line', () => {
    const cleaned = documentWithoutRetiredKeys('baseline', STORED.baseline)
    expect(cleaned.redLine).toEqual({
      featureId: STORED.baseline.redLine.featureId,
      properties: STORED.baseline.redLine.properties
    })
  })

  it('cleans every feature layer', () => {
    const cleaned = documentWithoutRetiredKeys('baseline', STORED.baseline)
    for (const layer of LAYERS) {
      for (const feature of cleaned[layer]) {
        expect(feature, layer).not.toHaveProperty('siteName')
        expect(feature, layer).not.toHaveProperty('count')
      }
    }
  })

  it.each([null, undefined])('returns %j as it is', (value) => {
    expect(documentWithoutRetiredKeys('baseline', value)).toBe(value)
  })
})

describe('projectWithoutRetiredKeys', () => {
  it('cleans both documents and keeps the rest of the project', () => {
    const project = { name: 'Site', details: { lpa: 'X' }, ...STORED }
    const cleaned = projectWithoutRetiredKeys(project)
    expect(cleaned.name).toBe('Site')
    expect(cleaned.details).toBe(project.details)
    expect(cleaned.baseline.habitats[0]).not.toHaveProperty('siteName')
    expect(cleaned.postIntervention.trees[0]).not.toHaveProperty('count')
  })

  it('leaves a project with no documents as it is', () => {
    expect(projectWithoutRetiredKeys({ name: 'Empty' })).toEqual({
      name: 'Empty'
    })
  })

  it.each([null, undefined])('returns %j as it is', (value) => {
    expect(projectWithoutRetiredKeys(value)).toBe(value)
  })
})
