import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import {
  EPSG_BNG,
  EPSG_WEB_MERCATOR,
  makeInvalidEnvelopeBlob,
  mutateSerializedBuffer,
  readTestMultiPolygonWkb,
  readTestPolygonWkb,
  withTempGpkgFile,
  wrapGpkgWkb
} from '../../../test/helpers/gpkg.js'
import {
  buildServiceTemplateBuffer,
  populatedBaselineRows
} from '../../../test/helpers/service-template-gpkg.js'
import { readGeoPackage } from './geopackage.js'
import { FEATURE_READ_MODE } from './read-feature-tables.js'
import { templateReadSource } from './service-template/template-tables.js'

const BASELINE = templateReadSource('1.0', 'baseline')
const AREAS = 'Area Habitats Baseline'
const RED_LINE = 'Red Line Boundary'

/** A BNG Service template file with one row in each Baseline table. */
const templateBuffer = (mutate) => {
  const buffer = buildServiceTemplateBuffer({ rows: populatedBaselineRows() })
  return mutate ? mutateSerializedBuffer(buffer, mutate) : buffer
}

/** Read the file's Baseline tables in `mode`. */
const read = (filePath, mode = FEATURE_READ_MODE.full) =>
  readGeoPackage(filePath, mode, BASELINE)

const setAreaGeometry = (blob) => (db) => {
  db.prepare(`UPDATE "${AREAS}" SET geom = ? WHERE rowid = 1`).run(blob)
}

describe('readGeoPackage read modes', () => {
  // Decoding a geometry blob into a GeoJSON object graph costs roughly 14x the
  // file size, so a read that never reaches persistence must not pay for it.
  it('returns attributes without decoding a geometry in properties mode', async () => {
    await withTempGpkgFile(templateBuffer(), (filePath) => {
      const layers = read(filePath, FEATURE_READ_MODE.properties)
      expect(layers.areas).toHaveLength(1)
      expect(layers.areas[0]).not.toHaveProperty('nativeGeometry')
      expect(layers.areas[0]).not.toHaveProperty('geometryJson')
      expect(layers.areas[0].properties['Habitat Ref']).toBe('H001')
    })
  })

  it('keeps the geometry text and drops the object graph in serialised mode', async () => {
    await withTempGpkgFile(templateBuffer(), (filePath) => {
      const [area] = read(filePath, FEATURE_READ_MODE.serialised).areas
      expect(typeof area.geometryJson).toBe('string')
      expect(area).not.toHaveProperty('nativeGeometry')
    })
  })

  it('caches each geometry as a geometryJson string at decode', async () => {
    await withTempGpkgFile(templateBuffer(), (filePath) => {
      const layers = read(filePath)
      const decoded = [
        ...layers.redline,
        ...layers.areas,
        ...layers.hedgerows,
        ...layers.watercourses,
        ...layers.trees
      ]
      expect(decoded.length).toBeGreaterThan(0)
      for (const feature of decoded) {
        expect(feature.geometryJson).toBe(
          JSON.stringify(feature.nativeGeometry)
        )
      }
    })
  })
})

describe('readGeoPackage rows', () => {
  it('skips a row whose geometry blob is too short to decode', async () => {
    const buffer = templateBuffer((db) => {
      db.prepare(`INSERT INTO "${AREAS}" (geom) VALUES (?)`).run(
        Buffer.alloc(4)
      )
    })
    await withTempGpkgFile(buffer, (filePath) => {
      expect(read(filePath).areas).toHaveLength(1)
    })
  })

  it('skips a row whose geometry blob is null', async () => {
    await withTempGpkgFile(
      templateBuffer(setAreaGeometry(null)),
      (filePath) => {
        expect(read(filePath).areas).toHaveLength(0)
      }
    )
  })

  it('decodes a geometry whose header stores its SRS big-endian', async () => {
    const buffer = templateBuffer((db) => {
      db.prepare(`UPDATE "${RED_LINE}" SET geom = ? WHERE rowid = 1`).run(
        wrapGpkgWkb(readTestPolygonWkb(), EPSG_BNG, false)
      )
    })
    await withTempGpkgFile(buffer, (filePath) => {
      const { redline } = read(filePath)
      expect(redline).toHaveLength(1)
      expect(redline[0].nativeGeometry.type).toBe('Polygon')
    })
  })
})

describe('readGeoPackage error cases', () => {
  it('throws when a geometry blob has invalid GeoPackageBinary magic', async () => {
    const junk = Buffer.concat([Buffer.alloc(8, 0), readTestMultiPolygonWkb()])
    await withTempGpkgFile(
      templateBuffer(setAreaGeometry(junk)),
      (filePath) => {
        expect(() => read(filePath)).toThrow(/bad magic/i)
      }
    )
  })

  it('throws when the envelope indicator is out of range', async () => {
    const buffer = templateBuffer(setAreaGeometry(makeInvalidEnvelopeBlob()))
    await withTempGpkgFile(buffer, (filePath) => {
      expect(() => read(filePath)).toThrow(/envelope indicator/i)
    })
  })

  it('throws when a blob declares an unsupported SRS', async () => {
    const buffer = templateBuffer(
      setAreaGeometry(wrapGpkgWkb(readTestMultiPolygonWkb(), EPSG_WEB_MERCATOR))
    )
    await withTempGpkgFile(buffer, (filePath) => {
      expect(() => read(filePath)).toThrow(/Unsupported SRID/)
    })
  })

  it("throws when a blob has no SRS and its table's is unsupported", async () => {
    const buffer = templateBuffer((db) => {
      db.prepare(
        'UPDATE gpkg_geometry_columns SET srs_id = ? WHERE table_name = ?'
      ).run(EPSG_WEB_MERCATOR, AREAS)
      setAreaGeometry(wrapGpkgWkb(readTestMultiPolygonWkb(), 0))(db)
    })
    await withTempGpkgFile(buffer, (filePath) => {
      expect(() => read(filePath)).toThrow(/Unsupported SRID/)
    })
  })

  it('throws when a registered table has no physical table to read', async () => {
    const buffer = templateBuffer((db) => {
      db.exec(`DROP TABLE "${AREAS}"`)
    })
    await withTempGpkgFile(buffer, (filePath) => {
      expect(() => read(filePath)).toThrow(/no such table/i)
    })
  })

  it('throws when the file does not exist', () => {
    expect(() => read(join(tmpdir(), `missing-${Date.now()}.gpkg`))).toThrow()
  })
})
