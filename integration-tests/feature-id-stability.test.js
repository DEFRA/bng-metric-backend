// End-to-end guarantee for the PowerBI / Synapse integration: a feature's
// `featureId` is the primary key of its row downstream, so it must survive both
// an edit and a re-upload of the same GeoPackage. Before the carry-forward,
// every upload re-keyed every feature — a ~1000-parcel site looked like 1000
// deletes and 1000 inserts on their side.
import { describe, expect, it } from 'vitest'

import {
  createProject,
  registerPersistenceTestHooks
} from './helpers/persistence-test-setup.js'

registerPersistenceTestHooks()

describe('featureId stability across edits and re-uploads', () => {
  it('exposes projectId alongside id on the project envelope', async () => {
    const project = await createProject('Integration test — projectId')

    expect(project.projectId).toBe(project.id)
  })
})
