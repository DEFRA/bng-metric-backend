import { describe, expect, it } from 'vitest'
import Joi from 'joi'

import {
  buildWarehouseModel,
  schemaLeaves,
  toColumnName,
  warehouseTables
} from './warehouse-erd.js'
import { renderErdMarkdown } from './warehouse-erd-render.js'
import { schemaPaths } from '../src/validation/data-dictionary-paths.js'
import { projectSchema } from '../src/validation/project.js'
import {
  BNG_SERVICE_ONLY,
  LEGACY_ONLY,
  TEMPLATES
} from '../src/validation/template-applicability.js'

const model = buildWarehouseModel(projectSchema.describe())
const tableByName = new Map(model.tables.map((table) => [table.table, table]))

const columnNames = (table) =>
  tableByName.get(table).columns.map((column) => column.name)

describe('#toColumnName', () => {
  it.each([
    ['featureId', 'feature_id'],
    ['sizeSquareMetres', 'size_square_metres'],
    ['areaHabitats.totalSquareMetres', 'area_habitats_total_square_metres'],
    ['baseline.type', 'baseline_type'],
    ['name', 'name'],
    ['grid_ref', 'grid_ref']
  ])('maps %s to %s', (remainder, expected) => {
    expect(toColumnName(remainder)).toBe(expected)
  })
})

describe('#schemaLeaves', () => {
  it('emits leaves, not containers', () => {
    const schema = Joi.object({
      outer: Joi.object({ inner: Joi.string() })
    })

    const paths = schemaLeaves(schema.describe()).map((leaf) => leaf.path)

    expect(paths).toEqual(['outer.inner'])
  })

  it('collapses array indices and descends into the item schema', () => {
    const schema = Joi.object({
      rows: Joi.array().items(Joi.object({ id: Joi.string().uuid() }))
    })

    expect(schemaLeaves(schema.describe())).toEqual([
      { path: 'rows[].id', type: 'uuid', openMap: false, template: 'both' }
    ])
  })

  it('makes a list of plain values one column of an array type', () => {
    const schema = Joi.object({
      rows: Joi.array().items(
        Joi.object({ ids: Joi.array().items(Joi.string().uuid()) })
      )
    })

    expect(schemaLeaves(schema.describe())).toEqual([
      { path: 'rows[].ids[]', type: 'uuid[]', openMap: false, template: 'both' }
    ])
  })

  it('gives each leaf the template of the field it sits under', () => {
    const schema = Joi.object({
      rows: Joi.array()
        .items(
          Joi.object({ id: Joi.string(), note: Joi.string().meta(LEGACY_ONLY) })
        )
        .meta(BNG_SERVICE_ONLY)
    })

    expect(
      schemaLeaves(schema.describe()).map(({ path, template }) => [
        path,
        template
      ])
    ).toEqual([
      ['rows[].id', 'bng-service'],
      ['rows[].note', 'neither']
    ])
  })

  it('treats an open map as one opaque jsonb leaf', () => {
    const schema = Joi.object({ properties: Joi.object().unknown(true) })

    expect(schemaLeaves(schema.describe())).toEqual([
      { path: 'properties', type: 'jsonb', openMap: true, template: 'both' }
    ])
  })

  it.each([
    [Joi.string().uuid(), 'uuid'],
    [Joi.string().isoDate(), 'timestamptz'],
    [Joi.string(), 'text'],
    [Joi.number(), 'numeric'],
    [Joi.number().integer(), 'integer'],
    [Joi.boolean(), 'boolean']
  ])('types %# as %s', (schema, expected) => {
    const [leaf] = schemaLeaves(Joi.object({ field: schema }).describe())
    expect(leaf.type).toBe(expected)
  })
})

it('advertises persisted editable Created-feature metadata as boolean columns', () => {
  const columns = model.tables.flatMap((table) => table.columns)
  for (const path of [
    'postIntervention.habitats[].referenceEdited',
    'postIntervention.habitats[].proposed.advanceYearsIs30Plus',
    'postIntervention.habitats[].proposed.delayYearsIs30Plus',
    'postIntervention.hedgerows[].proposed.advanceYearsIs30Plus',
    'postIntervention.hedgerows[].proposed.delayYearsIs30Plus',
    'postIntervention.hedgerows[].referenceEdited',
    'postIntervention.watercourses[].referenceEdited',
    'postIntervention.watercourses[].proposed.advanceYearsIs30Plus',
    'postIntervention.watercourses[].proposed.delayYearsIs30Plus',
    'postIntervention.trees[].referenceEdited',
    'postIntervention.trees[].proposed.advanceYearsIs30Plus',
    'postIntervention.trees[].proposed.delayYearsIs30Plus'
  ]) {
    expect(
      columns.find((column) => column.jsonPaths.includes(path))
    ).toMatchObject({ type: 'boolean' })
  }
})

describe('#buildWarehouseModel — schema coverage', () => {
  // The contract guard: a field added to projectSchema that no table claims
  // must fail the build rather than silently vanish from what we publish.
  it('maps every leaf path declared by projectSchema', () => {
    const declared = new Set()
    const openPaths = new Set()
    schemaPaths(projectSchema.describe(), '', declared, openPaths)

    const mapped = new Set(
      model.tables.flatMap((table) =>
        table.columns.flatMap((column) => column.jsonPaths)
      )
    )
    // featureId is consumed as each feature table's primary key.
    const leafPaths = schemaLeaves(projectSchema.describe()).map(
      (leaf) => leaf.path
    )
    const unmapped = leafPaths.filter(
      (path) => !mapped.has(path) && !path.endsWith('.featureId')
    )

    expect(unmapped).toEqual([])
  })

  it('throws when a new nested subtree falls outside every table', () => {
    const orphan = Joi.object({
      mystery: Joi.object({ field: Joi.string() })
    })

    expect(() => buildWarehouseModel(orphan.describe())).toThrow(
      /no table claims the schema path "mystery.field"/
    )
  })

  it('tags a column fed from both documents with every template that fills it', () => {
    const mixed = Joi.object({
      baseline: Joi.object({ uploadId: Joi.string().meta(LEGACY_ONLY) }),
      postIntervention: Joi.object({
        uploadId: Joi.string().meta(BNG_SERVICE_ONLY)
      })
    })

    const built = buildWarehouseModel(mixed.describe())
    const uploadId = built.tables
      .find((table) => table.table === 'feature_set')
      .columns.find((column) => column.name === 'upload_id')

    expect(uploadId.jsonPaths).toEqual([
      'baseline.uploadId',
      'postIntervention.uploadId'
    ])
    expect(uploadId.template).toBe(TEMPLATES.BOTH)
  })

  it('lands a new top-level scalar on the project table', () => {
    const extended = Joi.object({ nickname: Joi.string() })

    const built = buildWarehouseModel(extended.describe())
    const project = built.tables.find((table) => table.table === 'project')

    expect(project.columns.map((column) => column.name)).toContain('nickname')
  })
})

describe('#buildWarehouseModel — keys', () => {
  it('gives every table a primary key and every child a foreign key', () => {
    for (const table of model.tables) {
      const keys = table.columns.filter((column) => column.key)
      expect(keys.some((column) => column.key === 'PK')).toBe(true)
      if (table.parent) {
        expect(keys.some((column) => column.key === 'FK')).toBe(true)
      }
    }
  })

  it('reuses the project UUID as the top-level key', () => {
    const project = tableByName.get('project')

    expect(project.primaryKey.column).toBe('project_id')
    expect(project.primaryKey.type).toBe('uuid')
    expect(project.primaryKey.derivation).toContain('bng.projects.id')
  })

  it('keys feature tables on the feature UUID, not a derived string', () => {
    const habitats = tableByName.get('baseline_habitats')

    expect(habitats.primaryKey.column).toBe('feature_id')
    expect(habitats.primaryKey.type).toBe('uuid')
  })

  it('does not emit feature_id twice on a feature table', () => {
    const names = columnNames('baseline_habitats')

    expect(names.filter((name) => name === 'feature_id')).toHaveLength(1)
  })

  it('carries ref on every feature table — it is the carry-forward key', () => {
    const featureTables = model.tables.filter(
      (table) => table.primaryKey.column === 'feature_id' && table.many
    )

    expect(featureTables.length).toBeGreaterThan(0)
    for (const table of featureTables) {
      expect(columnNames(table.table)).toContain('ref')
    }
  })
})

const WAREHOUSE_TABLES = [
  'project',
  'project_site',
  'project_units',
  'project_details',
  'feature_set',
  'feature_set_units',
  'feature_set_habitat_sizes',
  'feature_set_trading_rules',
  'feature_set_trading_rules_area_habitat_types',
  'feature_set_trading_rules_area_broad_habitats',
  'feature_set_trading_rules_watercourse_habitats',
  'feature_set_trading_rules_hedgerow_habitat_types',
  'feature_set_lost_habitats',
  'feature_set_baseline_outcomes',
  'baseline_red_line',
  'baseline_habitats',
  'baseline_trees',
  'baseline_vertical_habitats',
  'baseline_hedgerows',
  'baseline_watercourses',
  'post_intervention_red_line',
  'post_intervention_habitats',
  'post_intervention_trees',
  'post_intervention_vertical_habitats',
  'post_intervention_hedgerows',
  'post_intervention_watercourses'
]

describe('#buildWarehouseModel — column layout', () => {
  it('flattens the post-intervention baseline/proposed blocks by prefix', () => {
    const names = columnNames('post_intervention_habitats')

    expect(names).toContain('baseline_type')
    expect(names).toContain('proposed_type')
    expect(names).not.toContain('baseline')
    expect(names).not.toContain('proposed')
  })

  it('flattens the five habitatSizes sub-groups into one table', () => {
    const names = columnNames('feature_set_habitat_sizes')

    expect(names).toContain('area_habitats_total_square_metres')
    expect(names).toContain('trees_urban_square_metres')
    expect(names).toContain('site_total_square_metres')
  })

  it('merges both documents into the shared feature_set table exactly once', () => {
    const names = columnNames('feature_set')

    expect(names.filter((name) => name === 'upload_id')).toHaveLength(1)
    expect(names).toContain('document_key')
  })

  it('keeps trading-rules leaves off feature_set (they are their own tables)', () => {
    const names = columnNames('feature_set')

    expect(names.some((name) => name.includes('trading_rules'))).toBe(false)
    expect(columnNames('feature_set_trading_rules')).toEqual(
      expect.arrayContaining([
        'watercourses_medium_surplus',
        'watercourses_medium_deficit',
        'watercourses_low_net_unit_change',
        'watercourses_low_cumulative_availability',
        'hedgerows_medium_net_unit_change',
        'hedgerows_low_net_unit_change',
        'hedgerows_low_cumulative_availability',
        'hedgerows_very_low_net_unit_change',
        'hedgerows_very_low_cumulative_availability'
      ])
    )
    expect(
      columnNames('feature_set_trading_rules_hedgerow_habitat_types')
    ).toEqual(
      expect.arrayContaining([
        'habitat_type',
        'distinctiveness',
        'net_unit_change'
      ])
    )
    expect(
      columnNames('feature_set_trading_rules_watercourse_habitats')
    ).toEqual(
      expect.arrayContaining([
        'habitat_type',
        'distinctiveness',
        'net_unit_change'
      ])
    )
  })

  it('keeps properties as a single jsonb column', () => {
    const properties = tableByName
      .get('baseline_habitats')
      .columns.find((column) => column.name === 'properties')

    expect(properties.type).toBe('jsonb')
  })

  it('separates baseline and post-intervention feature tables', () => {
    expect(tableByName.has('baseline_habitats')).toBe(true)
    expect(tableByName.has('post_intervention_habitats')).toBe(true)
  })

  it('builds the expected table set', () => {
    expect(model.tables.map((table) => table.table)).toEqual(WAREHOUSE_TABLES)
  })
})

describe('#buildWarehouseModel — per-feature lists', () => {
  it('keeps every per-feature list off feature_set, which has one row per document', () => {
    const listColumns = tableByName
      .get('feature_set')
      .columns.filter((column) =>
        column.jsonPaths.some((jsonPath) => jsonPath.includes('[]'))
      )
      .map((column) => column.name)

    expect(listColumns).toEqual([])
  })

  it('gives vertical area habitats a feature table per document', () => {
    for (const table of [
      'baseline_vertical_habitats',
      'post_intervention_vertical_habitats'
    ]) {
      expect(tableByName.get(table).primaryKey.column).toBe('feature_id')
      expect(tableByName.get(table).many).toBe(true)
      expect(columnNames(table)).toEqual(
        expect.arrayContaining(['ref', 'size_square_metres', 'units'])
      )
    }
  })
})

describe('#buildWarehouseModel — lost habitats (BMD-1083)', () => {
  it('gives the lost habitats a table of their own, one row each, off feature_set', () => {
    expect(
      columnNames('feature_set').some((name) => name.includes('lost_habitats'))
    ).toBe(false)
    const table = tableByName.get('feature_set_lost_habitats')
    expect(table.many).toBe(true)
    expect(table.parent.table).toBe('feature_set')
    expect(
      table.columns.find((column) => column.name === 'recreated_as').type
    ).toBe('uuid[]')
    expect(columnNames('feature_set_lost_habitats')).toEqual(
      expect.arrayContaining([
        'layer',
        'feature_id',
        'outcome',
        'lost_size_square_metres',
        'lost_size_metres'
      ])
    )
  })
})

describe('#buildWarehouseModel — baseline outcomes (BMD-1206)', () => {
  it('gives the baseline outcomes a table of their own, one row each, off feature_set', () => {
    expect(
      columnNames('feature_set').some((name) =>
        name.includes('baseline_outcomes')
      )
    ).toBe(false)
    const table = tableByName.get('feature_set_baseline_outcomes')
    expect(table.many).toBe(true)
    expect(table.parent.table).toBe('feature_set')
    expect(columnNames('feature_set_baseline_outcomes')).toEqual(
      expect.arrayContaining([
        'layer',
        'feature_id',
        'retained_units',
        'enhanced_size_square_metres',
        'lost_size_metres',
        'lost_units'
      ])
    )
  })
})

describe('#renderErdMarkdown', () => {
  const markdown = renderErdMarkdown(model)

  it('opens a mermaid fence', () => {
    expect(markdown).toContain('```mermaid')
    expect(markdown).toContain('erDiagram')
  })

  it('declares an entity block for every table', () => {
    for (const { table } of warehouseTables()) {
      expect(markdown).toContain(`    ${table} {`)
    }
  })

  it('uses one-to-many for arrays and one-to-one for singletons', () => {
    expect(markdown).toContain(
      '    feature_set ||--o| feature_set_trading_rules : "has"'
    )
    expect(markdown).toContain(
      '    feature_set_trading_rules ||--o{ feature_set_trading_rules_watercourse_habitats : "contains"'
    )
    expect(markdown).toContain(
      '    feature_set_trading_rules ||--o{ feature_set_trading_rules_hedgerow_habitat_types : "contains"'
    )
    expect(markdown).toContain(
      '    feature_set ||--o{ baseline_habitats : "contains"'
    )
    expect(markdown).toContain(
      '    feature_set ||--o| baseline_red_line : "has"'
    )
    expect(markdown).toContain('    project ||--o{ feature_set : "contains"')
  })

  it('never emits a double quote inside a mermaid attribute comment', () => {
    const trailingComment = /"([^"]*)"\s*$/
    const diagram = markdown.split('```mermaid')[1].split('```')[0]
    for (const line of diagram.split('\n')) {
      const comment = trailingComment.exec(line)
      if (comment) {
        expect(comment[1]).not.toContain('"')
      }
    }
  })

  it('documents the derived key for each 1:1 table', () => {
    expect(markdown).toContain('`{projectId}:site`')
    expect(markdown).toContain('`{projectId}:{documentKey}`')
    expect(markdown).toContain('`{projectId}:{documentKey}:habitatSizes`')
    expect(markdown).toContain('`{projectId}:postIntervention:tradingRules`')
  })

  it('states the update and stability semantics', () => {
    expect(markdown).toContain('full snapshot')
    expect(markdown).toContain('bng_project_version` is not a revision counter')
    expect(markdown).toContain('survives edits')
  })

  it('lists the JSON path each mapped column came from', () => {
    expect(markdown).toContain('`baseline.habitats[].sizeSquareMetres`')
  })
})
