import Database from 'better-sqlite3'

import { ERROR_CODES } from './errors.js'
import { readGeoPackage } from './geopackage.js'
import { FEATURE_READ_MODE } from './read-feature-tables.js'
import { runFormatGate } from './format-gate.js'
import { EXTRACT_VARIANT } from './properties.js'
import {
  buildServiceTemplateBuffer,
  populatedBaselineRows,
  populatedPostInterventionRows
} from '../../../test/helpers/service-template-gpkg.js'
import { withTempGpkgFile } from '../../../test/helpers/gpkg.js'

/**
 * Run the format gate, for the given endpoint, over a BNG Service template file
 * built from `options`.
 */
function gate(documentKey, options) {
  return withTempGpkgFile(buildServiceTemplateBuffer(options), (filePath) =>
    runFormatGate(filePath, documentKey)
  )
}

const codes = (result) => result.errors.map((error) => error.code)

const TEMPLATE_1_0 = { name: 'bng-service', version: '1.0' }

describe('runFormatGate', () => {
  describe('a BNG Service template file', () => {
    test('passes a valid file to the baseline endpoint, to be read from its Baseline tables', async () => {
      const result = await gate(EXTRACT_VARIANT.BASELINE)

      expect(result).toEqual({
        valid: true,
        errors: [],
        template: TEMPLATE_1_0,
        readSource: { format: 'bng-service', version: '1.0', stage: 'baseline' }
      })
    })

    test('passes a file with post-intervention features to the baseline + post-intervention endpoint, to be read from both stages', async () => {
      const result = await gate(EXTRACT_VARIANT.POST_INTERVENTION, {
        rows: populatedPostInterventionRows()
      })

      expect(result).toEqual({
        valid: true,
        errors: [],
        template: TEMPLATE_1_0,
        readSource: {
          format: 'bng-service',
          version: '1.0',
          stage: 'post-intervention'
        },
        baselineReadSource: {
          format: 'bng-service',
          version: '1.0',
          stage: 'baseline'
        }
      })
    })

    test('counts a feature in a Post-Intervention table the service does not read yet', async () => {
      const result = await gate(EXTRACT_VARIANT.POST_INTERVENTION, {
        rows: { 'Individual Trees Post-Intervention': [{}] }
      })

      expect(result.valid).toBe(true)
    })

    test('refuses a file whose Post-Intervention tables are all empty at the baseline + post-intervention endpoint, naming its template and version', async () => {
      const result = await gate(EXTRACT_VARIANT.POST_INTERVENTION, {
        rows: populatedBaselineRows()
      })

      expect(result).toEqual({
        valid: false,
        errors: [
          {
            code: ERROR_CODES.POST_INTERVENTION_TABLES_EMPTY,
            message: expect.stringContaining(
              'Post-Intervention tables in this file are all empty'
            ),
            details: { template: TEMPLATE_1_0 }
          }
        ],
        template: TEMPLATE_1_0
      })
    })

    test('takes a file whose Post-Intervention tables are all empty at the baseline endpoint', async () => {
      const result = await gate(EXTRACT_VARIANT.BASELINE, {
        rows: populatedBaselineRows()
      })

      expect(result.valid).toBe(true)
    })

    test.each([EXTRACT_VARIANT.BASELINE, EXTRACT_VARIANT.POST_INTERVENTION])(
      'passes on the gate’s own refusal of a file that fails it, at the %s endpoint',
      async (documentKey) => {
        const result = await gate(documentKey, { records: [] })

        expect(codes(result)).toEqual([ERROR_CODES.TEMPLATE_VERSION_MISSING])
        expect(result).not.toHaveProperty('readSource')
      }
    )
  })

  describe('a file whose schema would run code when it is read', () => {
    /**
     * A valid BNG Service template file, changed by `sql`. `{table}` in `sql`
     * names one of the file's feature tables.
     */
    function buildAltered(sql) {
      const db = new Database(buildServiceTemplateBuffer())
      try {
        const { table_name: table } = db
          .prepare(
            "SELECT table_name FROM gpkg_contents WHERE data_type = 'features' LIMIT 1"
          )
          .get()
        db.exec(sql.replaceAll('{table}', `"${table}"`))
        return db.serialize()
      } finally {
        db.close()
      }
    }

    const ALTERATIONS = {
      'a generated column on a feature table':
        "ALTER TABLE {table} ADD COLUMN extra TEXT GENERATED ALWAYS AS (printf('%.*c', 1000, 'x')) VIRTUAL",
      'a generated column on gpkg_contents':
        'ALTER TABLE gpkg_contents ADD COLUMN extra TEXT GENERATED ALWAYS AS (upper(table_name)) VIRTUAL',
      'a view': 'CREATE VIEW extra_view AS SELECT * FROM {table}'
    }

    test.each(Object.entries(ALTERATIONS))(
      'refuses a file with %s at the gate',
      async (_name, sql) => {
        const result = await withTempGpkgFile(buildAltered(sql), (filePath) =>
          runFormatGate(filePath, EXTRACT_VARIANT.BASELINE)
        )

        expect(result.valid).toBe(false)
        expect(codes(result)).toEqual([ERROR_CODES.GPKG_INVALID_FILE])
      }
    )

    test.each(Object.entries(ALTERATIONS))(
      'will not read the layers of a file with %s',
      async (_name, sql) => {
        await withTempGpkgFile(buildAltered(sql), (filePath) => {
          expect(() =>
            readGeoPackage(filePath, FEATURE_READ_MODE.properties, {
              format: 'bng-service',
              version: '1.0',
              stage: 'baseline'
            })
          ).toThrow('file contains a view or a hidden column')
        })
      }
    )
  })
})
