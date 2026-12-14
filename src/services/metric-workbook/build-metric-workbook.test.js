import { createHash } from 'node:crypto'

import { METRIC_SHEETS, readWorkbookValues } from 'bng-library/workbook-writer'
import { describe, expect, test } from 'vitest'

import { zipEntries } from '../../../test/helpers/zip-entries.js'
import {
  METRIC_FORMATS,
  buildMetricWorkbook,
  metricTemplate
} from './build-metric-workbook.js'

// Writing into the real templates, several MB of XML each, takes about a
// second; a slow CI runner gets room.
const WRITE_TIMEOUT_MS = 30_000
const MACROS_PART = 'xl/vbaProject.bin'
const WORKBOOK_PART = 'xl/workbook.xml'
const CONTENT_TYPES_PART = '[Content_Types].xml'
const SHEET_PART = /^xl\/worksheets\/sheet\d+\.xml$/

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

const project = {
  name: 'Riverside Farm',
  details: {
    localPlanningAuthority: 'Riverside District Council',
    applicant: 'Riverside Homes Ltd',
    planningApplicationType: 'Outline',
    planningApplicationReference: 'RDC/24/0001'
  },
  baseline: {
    habitats: [
      {
        featureId: 'b1',
        ref: 'H-TEST-1',
        broadType: 'Grassland',
        type: 'Modified grassland',
        condition: 'Poor',
        strategicSignificance: 'Low',
        sizeSquareMetres: 15_000
      }
    ]
  }
}

function sheetParts(entries) {
  return [...entries.keys()].filter((name) => SHEET_PART.test(name))
}

const text = (entries, name) => entries.get(name).toString('utf8')

/** Every sheet's sheet protection element, by part. */
function protections(entries) {
  return sheetParts(entries).map((name) => [
    name,
    /<sheetProtection\b[^>]*>/.exec(text(entries, name))?.[0] ?? null
  ])
}

/** Every sheet's formulas, by part: the text of each <f> element. */
function formulas(entries) {
  return sheetParts(entries).map((name) => [
    name,
    [...text(entries, name).matchAll(/<f\b[^>]*>([^<]*)<\/f>/g)].map(
      (m) => m[0]
    )
  ])
}

describe('the committed metric templates', () => {
  test.each(Object.entries(METRIC_FORMATS))(
    'the %s template is release 1.1.1 exactly as GOV.UK serves it',
    async (format, { sha256: expected }) => {
      expect(sha256(await metricTemplate(format))).toBe(expected)
    }
  )
})

describe('buildMetricWorkbook', () => {
  test(
    'keeps the macro-enabled template’s macros, byte for byte',
    async () => {
      const template = zipEntries(await metricTemplate('xlsm'))
      const written = zipEntries(
        await buildMetricWorkbook(project, { format: 'xlsm' })
      )

      expect(written.get(MACROS_PART)).toEqual(template.get(MACROS_PART))
      expect(text(written, CONTENT_TYPES_PART)).toContain(
        'application/vnd.ms-excel.sheet.macroEnabled.main+xml'
      )
    },
    WRITE_TIMEOUT_MS
  )

  test(
    'gives the macro-free workbook no macros',
    async () => {
      const written = zipEntries(
        await buildMetricWorkbook(project, { format: 'xlsx' })
      )

      expect(written.has(MACROS_PART)).toBe(false)
    },
    WRITE_TIMEOUT_MS
  )

  test.each(Object.keys(METRIC_FORMATS))(
    'leaves the %s template’s formulas and sheet protection as published, and recalculates on open',
    async (format) => {
      const template = zipEntries(await metricTemplate(format))
      const written = zipEntries(await buildMetricWorkbook(project, { format }))

      expect(protections(written)).toEqual(protections(template))
      expect(formulas(written)).toEqual(formulas(template))
      expect(text(written, WORKBOOK_PART)).toMatch(
        /<calcPr\b[^>]*fullCalcOnLoad="1"/
      )
    },
    WRITE_TIMEOUT_MS
  )

  test(
    'writes the features and the project details into a copy, never into the template',
    async () => {
      const before = sha256(await metricTemplate('xlsx'))
      const written = zipEntries(
        await buildMetricWorkbook(project, { format: 'xlsx' })
      )
      const sheets = sheetParts(written)
        .map((name) => text(written, name))
        .join('')

      for (const value of [
        'H-TEST-1',
        'Modified grassland',
        'Riverside Farm',
        'Riverside District Council',
        'Riverside Homes Ltd',
        'Outline',
        'RDC/24/0001'
      ]) {
        expect(sheets, value).toContain(`>${value}</t>`)
      }
      expect(sha256(await metricTemplate('xlsx'))).toBe(before)
    },
    WRITE_TIMEOUT_MS
  )

  test(
    'still downloads a project with an Enhanced feature that has no size yet',
    async () => {
      // A legacy feature is enhanced by its baseline size, so it is that
      // which is missing.
      const incomplete = {
        ...project,
        baseline: {
          habitats: [
            { ...project.baseline.habitats[0], sizeSquareMetres: null }
          ]
        },
        postIntervention: {
          habitats: [
            {
              ref: 'H-TEST-1',
              retentionCategory: 'Enhanced',
              sizeSquareMetres: null,
              proposed: { condition: 'Good' }
            }
          ]
        }
      }

      await expect(
        buildMetricWorkbook(incomplete, { format: 'xlsx' })
      ).resolves.toBeInstanceOf(Buffer)
    },
    WRITE_TIMEOUT_MS
  )

  // BMD-1141: each sheet keeps User comments in a column of its own, so the
  // comments are read back from the cells the metric shows them in.
  test.each(Object.keys(METRIC_FORMATS))(
    'writes each habitat’s comment into its sheet’s User comments cell, as written, in the %s workbook',
    async (format) => {
      const XML_TEXT = 'Ditch & bank <north> "east" \'side\''
      const area = (featureId, ref, comment) => ({
        featureId,
        ref,
        broadType: 'Grassland',
        type: 'Modified grassland',
        condition: 'Poor',
        strategicSignificance: 'Low',
        sizeSquareMetres: 15_000,
        comment
      })
      const proposed = {
        broadType: 'Grassland',
        type: 'Other neutral grassland',
        condition: 'Moderate',
        strategicSignificanceCategory: 'Low'
      }
      const hedge = {
        featureId: 'g1',
        ref: 'HG1',
        type: 'Native hedgerow',
        condition: 'Poor',
        strategicSignificance: 'Low',
        sizeMetres: 400,
        comment: 'Gappy hedge'
      }
      const ditch = {
        featureId: 'w1',
        ref: 'R1',
        type: 'Ditches',
        condition: 'Moderate',
        strategicSignificance: 'Low',
        watercourseEncroachment: 'No Encroachment',
        riparianEncroachment: 'No Encroachment/No Encroachment',
        sizeMetres: 100,
        comment: XML_TEXT
      }
      const workbook = await buildMetricWorkbook(
        {
          ...project,
          baseline: {
            habitats: [
              area('a1', 'H1', 'First line\nsecond line'),
              area('a2', 'H2', XML_TEXT)
            ],
            hedgerows: [hedge],
            watercourses: [ditch]
          },
          postIntervention: {
            template: { name: 'bng-service', version: '1.0' },
            habitats: [
              {
                ref: 'H1',
                parentFeatureId: 'a1',
                retentionCategory: 'Retained',
                sizeSquareMetres: 15_000
              },
              {
                ref: 'H2',
                parentFeatureId: 'a2',
                retentionCategory: 'Enhanced',
                sizeSquareMetres: 15_000,
                comment: 'Reseeded',
                proposed
              },
              {
                ref: 'H3',
                retentionCategory: 'Created',
                sizeSquareMetres: 1000,
                comment: XML_TEXT,
                proposed
              }
            ],
            hedgerows: [
              {
                ref: 'HG1a',
                parentFeatureId: 'g1',
                retentionCategory: 'Enhanced',
                sizeMetres: 200,
                comment: 'Laid',
                proposed: { type: 'Native hedgerow', condition: 'Good' }
              },
              {
                ref: 'HG1b',
                parentFeatureId: 'g1',
                retentionCategory: 'Enhanced',
                sizeMetres: 200,
                comment: 'Gapped up',
                proposed: { type: 'Native hedgerow', condition: 'Good' }
              },
              {
                ref: 'HG2',
                retentionCategory: 'Created',
                sizeMetres: 50,
                comment: 'New hedge',
                proposed: { type: 'Native hedgerow', condition: 'Good' }
              }
            ],
            watercourses: [
              {
                ref: 'R1',
                parentFeatureId: 'w1',
                retentionCategory: 'Enhanced',
                sizeMetres: 130,
                comment: 'Re-meandered',
                proposed: { type: 'Ditches', condition: 'Good' }
              },
              {
                ref: 'R2',
                retentionCategory: 'Created',
                sizeMetres: 60,
                comment: 'New ditch',
                proposed: { type: 'Ditches', condition: 'Good' }
              }
            ]
          }
        },
        { format }
      )
      const sheets = readWorkbookValues(
        workbook,
        Object.values(METRIC_SHEETS).map((layout) => layout.sheet)
      ).Sheets
      const comment = (key, index) => {
        const layout = METRIC_SHEETS[key]
        const row = layout.firstRow + index
        return sheets[layout.sheet][`${layout.columns.userComments}${row}`]?.v
      }

      expect(comment('habitatBaseline', 0)).toBe('First line\nsecond line')
      expect(comment('habitatBaseline', 1)).toBe(XML_TEXT)
      expect(comment('habitatCreation', 0)).toBe(XML_TEXT)
      expect(comment('habitatEnhancement', 0)).toBe('Reseeded')
      expect(comment('hedgerowBaseline', 0)).toBe('Gappy hedge')
      expect(comment('hedgerowCreation', 0)).toBe('New hedge')
      expect(comment('hedgerowEnhancement', 0)).toBe('Laid\nGapped up')
      expect(comment('watercourseBaseline', 0)).toBe(XML_TEXT)
      expect(comment('watercourseCreation', 0)).toBe('New ditch')
      expect(comment('watercourseEnhancement', 0)).toBe('Re-meandered')
    },
    WRITE_TIMEOUT_MS
  )

  test('refuses a format it has no template for', async () => {
    await expect(
      buildMetricWorkbook(project, { format: 'xls' })
    ).rejects.toThrow('Unknown metric format: xls')
  })
})
