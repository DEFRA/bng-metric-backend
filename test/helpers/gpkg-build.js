import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'

import { GPKG_APP_ID_GP10 } from '../../src/validation/geopackage/geopackage-constants.js'
import {
  FULL_READ_LAYERS,
  LAYER_HABITATS,
  LAYER_RLB,
  createSystemTables,
  insertFeatureLayers,
  readTestLineStringWkb,
  readTestMultiPolygonWkb,
  readTestPointWkb,
  readTestPolygonWkb,
  wrapGpkgWkb
} from './gpkg-db.js'

/**
 * A GeoPackage in the legacy Natural England template, with one feature in
 * each of its layers, serialized to a Buffer. The service refuses this
 * template: tests use it to check the refusal.
 *
 * @returns {Buffer}
 */
export function fullReadBuffer() {
  const db = new Database(':memory:')
  try {
    db.pragma(`application_id = ${GPKG_APP_ID_GP10}`)
    createSystemTables(db)
    insertFeatureLayers(db, FULL_READ_LAYERS, {
      [LAYER_RLB]: [wrapGpkgWkb(readTestPolygonWkb())],
      [LAYER_HABITATS]: [wrapGpkgWkb(readTestMultiPolygonWkb())],
      Hedgerows: [wrapGpkgWkb(readTestLineStringWkb())],
      Rivers: [wrapGpkgWkb(readTestLineStringWkb())],
      'Urban Trees': [wrapGpkgWkb(readTestPointWkb())]
    })
    return Buffer.from(db.serialize())
  } finally {
    db.close()
  }
}

// ---------------------------------------------------------------------------
// Temp file helpers (async — require node:fs/promises)
// ---------------------------------------------------------------------------

export async function withTempGpkgFile(buffer, fn) {
  const dir = await mkdtemp(join(tmpdir(), 'baseline-gpkg-read-'))
  const filePath = join(dir, 'baseline.gpkg')
  await writeFile(filePath, buffer)
  try {
    return await fn(filePath)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

export function mutateSerializedBuffer(buffer, fn) {
  const db = new Database(buffer)
  try {
    fn(db)
    return Buffer.from(db.serialize())
  } finally {
    db.close()
  }
}
