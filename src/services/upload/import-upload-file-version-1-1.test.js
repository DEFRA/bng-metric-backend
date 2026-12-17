import { copyFileSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import {
  POST_INTERVENTION,
  TEMPLATE_SOURCE,
  isInheritedColumn,
  versionRecordText
} from 'bng-library/bng-service'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { importUploadFile } from './import-upload-file.js'

// BMD-1255, AC5: template version 1.1 took the baseline columns off the
// post-intervention tables, and the reader takes each row's baseline values
// from its parent. The same site in version 1.0 and in version 1.1 must give
// the same validation results and the same units. Each committed version 1.0
// fixture is written again as version 1.1, as the template would hold it, and
// both are imported through the real pipeline: nothing is mocked.

const FIXTURES = path.resolve(
  import.meta.dirname,
  '../../../integration-tests/fixtures/service-template'
)
// These name a version record, so the copy cannot record 1.1 in their place.
const VERSION_FLAWS = new Set([
  'version-record-duplicated.gpkg',
  'version-record-missing.gpkg',
  'version-unsupported.gpkg'
])
const SITES = readdirSync(FIXTURES)
  .filter((file) => file.endsWith('.gpkg') && !VERSION_FLAWS.has(file))
  .sort((a, b) => a.localeCompare(b))
const POST_INTERVENTION_UPLOAD = { projectDocumentKey: 'postIntervention' }
const IMPORT_TIMEOUT_MS = 60_000
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g

let dir

/**
 * A copy of a version 1.0 file as version 1.1 holds the same site: its
 * post-intervention tables without their baseline columns, and a version
 * record naming 1.1.
 */
function asVersion11(file) {
  const out = path.join(dir, path.basename(file))
  copyFileSync(file, out)
  const db = new Database(out)
  try {
    const tables = db
      .prepare('SELECT table_name AS name FROM gpkg_contents')
      .all()
      .map(({ name }) => name)
      .filter((name) => name.endsWith(` ${POST_INTERVENTION}`))
    for (const table of tables) {
      for (const { name } of db
        .prepare('SELECT name FROM pragma_table_info(?)')
        .all(table)) {
        if (isInheritedColumn(name)) {
          db.exec(`ALTER TABLE "${table}" DROP COLUMN "${name}"`)
        }
      }
    }
    db.prepare(
      'UPDATE gpkg_metadata SET metadata = ? WHERE md_standard_uri = ?'
    ).run(versionRecordText('1.1'), TEMPLATE_SOURCE.metadataUri)
  } finally {
    db.close()
  }
  return out
}

/** The columns of a file's post-intervention table, for the copy's own check. */
function columnsOf(file, table) {
  const db = new Database(file, { readonly: true })
  try {
    return db
      .prepare('SELECT name FROM pragma_table_info(?)')
      .all(table)
      .map(({ name }) => name)
  } finally {
    db.close()
  }
}

// What a version 1.0 row holds where it has no baseline, and a 1.1 row
// leaves out: a reader takes each as no value.
const NO_BASELINE = new Set([null, '', 'To be created', 'N/A', 'No'])
// A Newly Planted tree's stored baseline keeps its row's tree values as they
// are: "N/A" from a version 1.0 row, nothing from a 1.1 one, which takes none
// from a parent. Nothing reads them: the tree is Created.
const TREE_BASELINE_VALUES = new Set(['treeSize', 'treeSpecies', 'ruralOrUrban'])
const NOT_APPLICABLE = 'N/A'

/**
 * The result without what differs from one import to the next, or between the
 * versions by design: the ids made up for each feature, when it was imported,
 * the version it was read as, and the baseline placeholders a version 1.0
 * row holds where a version 1.1 row has nothing: in each feature's
 * `properties` (the columns as read), and a tree's "N/A" baseline values.
 */
function comparable(result) {
  const ids = new Map()
  const text = JSON.stringify(result, (key, value) => {
    if (key === 'importedAt') {
      return undefined
    }
    if (TREE_BASELINE_VALUES.has(key) && value === NOT_APPLICABLE) {
      return null
    }
    if (key === 'template' && value?.version) {
      return { ...value, version: 'compared' }
    }
    if (key === 'properties' && value && typeof value === 'object') {
      return Object.fromEntries(
        Object.entries(value).filter(
          ([column, held]) => !isInheritedColumn(column) || !NO_BASELINE.has(held)
        )
      )
    }
    return value
  })
  return JSON.parse(
    text.replaceAll(UUID, (uuid) => {
      if (!ids.has(uuid)) {
        ids.set(uuid, `id-${ids.size}`)
      }
      return ids.get(uuid)
    })
  )
}

beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'bng-version-1-1-'))
})

afterAll(() => rmSync(dir, { recursive: true, force: true }))

describe('the same site in template version 1.0 and 1.1', () => {
  it('has sites to compare, accepted and refused', () => {
    expect(SITES).toEqual(
      expect.arrayContaining(['default-site.gpkg', 'lineage-parent-missing.gpkg'])
    )
  })

  it('writes the version 1.1 copy without the post-intervention baseline columns', () => {
    const copy = asVersion11(path.join(FIXTURES, 'default-site.gpkg'))
    const table = 'Area Habitats Post-Intervention'
    expect(columnsOf(copy, table).filter(isInheritedColumn)).toEqual([])
    expect(columnsOf(copy, table)).toContain('parent_uuid')
  })

  it.each(SITES)(
    '%s: is accepted or refused alike, with the same results and units',
    async (site) => {
      const original = path.join(FIXTURES, site)
      const earlier = await importUploadFile(
        original,
        {},
        POST_INTERVENTION_UPLOAD
      )
      const later = await importUploadFile(
        asVersion11(original),
        {},
        POST_INTERVENTION_UPLOAD
      )

      expect(later.accepted).toBe(earlier.accepted)
      expect(comparable(later)).toEqual(comparable(earlier))
      if (earlier.accepted) {
        expect(later.project.postIntervention.template.version).toBe('1.1')
        expect(later.project.postIntervention.units).toEqual(
          earlier.project.postIntervention.units
        )
      }
    },
    IMPORT_TIMEOUT_MS
  )
})
