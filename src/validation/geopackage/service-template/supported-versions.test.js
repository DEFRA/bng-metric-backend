import {
  CURRENT_TEMPLATE_VERSION,
  GPKG_SPEC,
  TEMPLATE_SCHEMA
} from 'bng-library/bng-service'

import {
  supportedTemplateVersions,
  templateForVersion,
  toStructuralSchema
} from './supported-versions.js'

describe('supported template versions', () => {
  test('reads versions 1.0 and 1.1', () => {
    expect(supportedTemplateVersions()).toEqual(['1.0', '1.1'])
    expect(templateForVersion('1.0')).not.toBeNull()
    expect(templateForVersion('1.1')).not.toBeNull()
  })

  // BMD-1255: version 1.1 took the baseline columns off the post-intervention
  // tables, and the reader fills them in from each row's parent.
  test.each([
    ['1.0', false],
    ['1.1', true]
  ])(
    'version %s takes a post-intervention row’s baseline from its parent: %s',
    (version, fromParent) => {
      expect(templateForVersion(version).baselineFromParent).toBe(fromParent)
    }
  )

  test.each(['1.0', '1.1'])(
    'checks a version %s file against that version’s own tables',
    (version) => {
      const columnsOf = (layers, table) =>
        layers
          .find((layer) => layer.tableName === table)
          .columns.map((column) => column.name)
      const { layers } = templateForVersion(version).schema
      const holdsBaseline = columnsOf(
        layers,
        'Area Habitats Post-Intervention'
      ).includes('Baseline Habitat Type')
      expect(holdsBaseline).toBe(version === '1.0')
      expect(columnsOf(layers, 'Area Habitats Baseline')).toContain(
        'Baseline Habitat Type'
      )
    }
  )

  test('does not read a version that is not listed', () => {
    expect(templateForVersion('2.0')).toBeNull()
    expect(templateForVersion('1')).toBeNull()
  })

  test('reads the version bng-library holds the template for', () => {
    // A bng-library that moves to a new template version must come with a
    // decision about reading it; this fails until that decision is made.
    expect(supportedTemplateVersions()).toContain(CURRENT_TEMPLATE_VERSION)
  })
})

describe('toStructuralSchema', () => {
  const schema = toStructuralSchema(TEMPLATE_SCHEMA)

  test('has a required layer for every table of the template', () => {
    expect(schema.layers.map((layer) => layer.tableName)).toEqual(
      TEMPLATE_SCHEMA.tables.map((table) => table.name)
    )
    expect(schema.layers.every((layer) => layer.required)).toBe(true)
  })

  test('checks an upload against the columns the field mapping covers: those of the GeoPackage specification', () => {
    const columnsOf = (tables) =>
      tables.map(({ name, columns }) => [name, columns.map((c) => c.name)])

    expect(
      schema.layers.map(({ tableName, columns }) => [
        tableName,
        columns.map((column) => column.name)
      ])
    ).toEqual(columnsOf(GPKG_SPEC.tables))
  })

  test('gives each layer its geometry, spatial reference and columns', () => {
    const layer = schema.layers.find(
      (candidate) => candidate.tableName === 'Area Habitats Baseline'
    )

    expect(layer).toMatchObject({
      dataType: 'features',
      srsId: 27700,
      geometryColumn: { name: 'geom', geometryType: 'POLYGON' }
    })
    expect(layer.columns.slice(0, 3)).toEqual([
      { name: 'fid', sqliteType: 'INTEGER', notNull: true, primaryKey: true },
      {
        name: 'geom',
        sqliteType: 'POLYGON',
        notNull: false,
        primaryKey: false
      },
      {
        name: 'Habitat Ref',
        sqliteType: 'TEXT(99)',
        notNull: false,
        primaryKey: false
      }
    ])
  })
})
