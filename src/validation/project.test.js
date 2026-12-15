import { describe, test, expect } from 'vitest'
import {
  habitatDataSchema,
  projectSchema,
  siteSchema,
  unitsSchema,
  postInterventionDataSchema,
  uploadMetadataSchema
} from './project.js'
import { MAX_FILE_SIZE_BYTES } from '../services/s3/download-file.js'

describe('#siteSchema', () => {
  test('Should validate a valid site object', () => {
    const { error } = siteSchema.validate({
      name: 'Greenfield Meadow',
      grid_ref: 'TQ 123 456'
    })
    expect(error).toBeUndefined()
  })

  test('Should reject invalid site field types', () => {
    const { error } = siteSchema.validate({ name: 123 })
    expect(error).toBeDefined()
  })
})

describe('#unitsSchema', () => {
  test('Should validate a valid units object', () => {
    const { error } = unitsSchema.validate({
      habitat: 10.5,
      hedgerow: 2.3,
      watercourse: 0.8
    })
    expect(error).toBeUndefined()
  })

  test('Should reject invalid units field types', () => {
    const { error } = unitsSchema.validate({ habitat: 'not-a-number' })
    expect(error).toBeDefined()
  })
})

describe('#projectSchema', () => {
  test('Should validate a full project object', () => {
    const { error } = projectSchema.validate({
      name: 'Greenfield Meadow Restoration',
      site: { name: 'Greenfield Meadow', grid_ref: 'TQ 123 456' },
      units: { habitat: 10.5, hedgerow: 2.3, watercourse: 0.8 }
    })
    expect(error).toBeUndefined()
  })

  test('Should allow partial project object', () => {
    const { error } = projectSchema.validate({ name: 'Minimal Project' })
    expect(error).toBeUndefined()
  })

  test('Should reject invalid nested types', () => {
    const { error } = projectSchema.validate({
      name: 'Test',
      units: { habitat: 'bad' }
    })
    expect(error).toBeDefined()
  })

  test('Should allow baseline habitat rows with metric units', () => {
    const { error } = habitatDataSchema.validate({
      importedAt: '2026-01-01T00:00:00.000Z',
      template: { name: 'bng-service', version: '1.0' },
      redLine: null,
      habitats: [
        {
          featureId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
          type: 'Grassland - Modified grassland',
          condition: 'Moderate',
          area: 100,
          sizeSquareMetres: 100.4,
          distinctiveness: 'Low',
          distinctivenessScore: 2,
          status: 'Complete',
          units: 0.04
        }
      ],
      hedgerows: [],
      watercourses: [],
      units: {
        totalUnits: 0.04,
        habitatsTotal: 0.04,
        hedgerowsTotal: 0,
        watercoursesTotal: 0,
        treesTotal: 0,
        treesUrbanTotal: 0,
        treesRuralTotal: 0
      }
    })
    expect(error).toBeUndefined()
  })

  test('Should allow baseline individual tree rows, tree size totals and site size', () => {
    const { error } = habitatDataSchema.validate({
      importedAt: '2026-01-01T00:00:00.000Z',
      template: { name: 'bng-service', version: '1.0' },
      redLine: null,
      habitats: [],
      trees: [
        {
          featureId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
          ref: 'T001',
          type: 'Urban tree',
          broadType: 'Individual trees',
          treeSize: 'Medium',
          treeSpecies: 'Native',
          ruralOrUrban: 'Urban tree',
          condition: 'Good',
          distinctiveness: 'Medium',
          distinctivenessScore: 4,
          conditionScore: 3,
          area: 163,
          sizeSquareMetres: 163,
          status: 'Complete',
          units: 0.1956
        }
      ],
      hedgerows: [],
      watercourses: [],
      habitatSizes: {
        // Total area size = parcels (10000) + trees (163); Site = parcels only.
        areaHabitats: { totalSquareMetres: 10163 },
        hedgerows: { totalMetres: 0 },
        watercourses: { totalMetres: 0 },
        trees: {
          totalSquareMetres: 163,
          urbanSquareMetres: 163,
          ruralSquareMetres: 0
        },
        site: { totalSquareMetres: 10000 }
      },
      units: {
        totalUnits: 0.1956,
        habitatsTotal: 0,
        hedgerowsTotal: 0,
        watercoursesTotal: 0,
        treesTotal: 0.1956,
        treesUrbanTotal: 0.1956,
        treesRuralTotal: 0
      }
    })
    expect(error).toBeUndefined()
  })

  test('Should reject baseline units totals with missing fields', () => {
    const { error } = habitatDataSchema.validate({
      importedAt: '2026-01-01T00:00:00.000Z',
      template: { name: 'bng-service', version: '1.0' },
      redLine: null,
      habitats: [],
      hedgerows: [],
      watercourses: [],
      units: { totalUnits: 1, habitatsTotal: 1 }
    })
    expect(error).toBeDefined()
  })

  test('Should allow post-intervention units with net unit change fields', () => {
    const { error } = postInterventionDataSchema.validate({
      importedAt: '2026-01-01T00:00:00.000Z',
      template: { name: 'bng-service', version: '1.0' },
      habitats: [],
      hedgerows: [],
      watercourses: [],
      units: {
        totalUnits: 12,
        habitatsTotal: 8,
        hedgerowsTotal: 3,
        watercoursesTotal: 1,
        treesTotal: 0,
        treesUrbanTotal: 0,
        treesRuralTotal: 0,
        habitatsNetUnitChange: 2,
        habitatsNetUnitChangePercentage: 33.33333333333333,
        hedgerowsNetUnitChange: -1,
        hedgerowsNetUnitChangePercentage: -25,
        watercoursesNetUnitChange: 0,
        watercoursesNetUnitChangePercentage: null
      }
    })

    expect(error).toBeUndefined()
  })

  test('Should reject baseline filename longer than 255 characters', () => {
    const { error } = projectSchema.validate({
      baseline: {
        template: { name: 'bng-service', version: '1.0' },
        uploadId: null,
        filename: `${'a'.repeat(256)}.gpkg`,
        fileSize: 1024
      }
    })
    expect(error).toBeDefined()
    expect(error.details[0].path).toEqual(['baseline', 'filename'])
  })

  test('Should reject baseline file size over the 100 MB limit', () => {
    const { error } = projectSchema.validate({
      baseline: {
        template: { name: 'bng-service', version: '1.0' },
        uploadId: null,
        filename: 'survey.gpkg',
        fileSize: MAX_FILE_SIZE_BYTES + 1
      }
    })
    expect(error).toBeDefined()
    expect(error.details[0].path).toEqual(['baseline', 'fileSize'])
  })
})

describe('#filename validation', () => {
  const withFilename = (filename) =>
    habitatDataSchema.validate({
      template: { name: 'bng-service', version: '1.0' },
      filename
    })

  test('Should accept a clean .gpkg filename', () => {
    const { error } = withFilename('survey.gpkg')
    expect(error).toBeUndefined()
  })

  test('Should accept filenames with dots, hyphens, underscores and spaces', () => {
    const { error } = withFilename('my survey_v2.0-final.gpkg')
    expect(error).toBeUndefined()
  })

  test('Should accept filenames with parentheses (browser duplicate downloads)', () => {
    const { error } = withFilename('survey (1).gpkg')
    expect(error).toBeUndefined()
  })

  test.each([
    { description: 'opening parenthesis', filename: '(1).gpkg' },
    { description: 'underscore', filename: '_draft.gpkg' },
    { description: 'hyphen', filename: '-copy.gpkg' },
    { description: 'dot', filename: '.survey.gpkg' },
    { description: 'space', filename: ' survey.gpkg' }
  ])('Should accept a filename starting with $description', ({ filename }) => {
    const { error } = withFilename(filename)
    expect(error).toBeUndefined()
  })

  test('Should accept null filename', () => {
    const { error } = withFilename(null)
    expect(error).toBeUndefined()
  })

  test.each([
    {
      description: 'wrong extension (extension spoofing via legitimate name)',
      filename: 'survey.exe'
    },
    {
      description: 'RTL override character (extension spoofing)',
      filename: 'survey\u202Egpkg.exe'
    },
    {
      description: 'path traversal sequences',
      filename: '../../../etc/passwd.gpkg'
    },
    {
      description: 'newline (log injection)',
      filename: 'survey\n.gpkg'
    },
    {
      description: 'zero-width space (invisible-char duplicate)',
      filename: 'sur\u200Bvey.gpkg'
    },
    {
      description: 'SQL injection characters',
      filename: "survey'; DROP TABLE projects; --.gpkg"
    },
    {
      description: 'punctuation-only stem (..gpkg)',
      filename: '..gpkg'
    },
    {
      description: 'punctuation-only stem (...gpkg)',
      filename: '...gpkg'
    },
    {
      description: 'spaces-only stem',
      filename: '   .gpkg'
    },
    {
      description: 'hyphen-only stem',
      filename: '-.gpkg'
    },
    {
      description: 'parentheses-only stem',
      filename: '().gpkg'
    }
  ])('Should reject $description', ({ filename }) => {
    const { error } = withFilename(filename)
    expect(error).toBeDefined()
  })
})

describe('#uploadMetadataSchema', () => {
  const metadata = {
    uploadId: '11111111-1111-4111-8111-111111111111',
    filename: 'site.gpkg',
    fileSize: 1024
  }

  // An upload's metadata is checked before its file is read, so before the
  // template it is in is known.
  test('accepts an upload whose template is not yet read', () => {
    expect(uploadMetadataSchema.validate(metadata).error).toBeUndefined()
  })

  test('refuses an unsafe filename', () => {
    const { error } = uploadMetadataSchema.validate({
      ...metadata,
      filename: '../site.gpkg'
    })
    expect(error).toBeDefined()
  })

  test('refuses a file over the size limit', () => {
    const { error } = uploadMetadataSchema.validate({
      ...metadata,
      fileSize: MAX_FILE_SIZE_BYTES + 1
    })
    expect(error).toBeDefined()
  })
})

describe('#habitatDataSchema', () => {
  const validBaseline = {
    uploadId: 'f6b667d8-998f-4f55-8a20-204c0c289147',
    importedAt: '2026-05-08T00:00:00.000Z',
    template: { name: 'bng-service', version: '1.0' },
    redLine: null,
    habitats: [
      {
        featureId: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
        ref: 'P1',
        type: 'Lowland meadows',
        broadType: 'Grassland',
        condition: 'Good',
        sizeSquareMetres: 10,
        status: 'Complete',
        properties: {}
      }
    ],
    hedgerows: [
      {
        featureId: 'cccccccc-cccc-cccc-cccc-cccccccccccc',
        type: 'Native species rich hedgerow',
        condition: 'Good',
        sizeMetres: 20,
        status: 'Complete',
        properties: {}
      }
    ],
    watercourses: [
      {
        featureId: 'dddddddd-dddd-dddd-dddd-dddddddddddd',
        type: 'Watercourse footprint - Watercourse footprint',
        condition: 'Moderate',
        riparianEncroachment: 'No Encroachment/No Encroachment',
        watercourseEncroachment: 'No Encroachment',
        sizeMetres: 30,
        status: 'Complete',
        properties: {}
      }
    ],
    habitatSizes: {
      areaHabitats: { totalSquareMetres: 10 },
      hedgerows: { totalMetres: 20 },
      watercourses: { totalMetres: 30 }
    }
  }

  test('Should validate persisted baseline status and size fields', () => {
    const { error } = habitatDataSchema.validate(validBaseline)
    expect(error).toBeUndefined()
  })

  test('Should require status on persisted habitat documents', () => {
    const baseline = structuredClone(validBaseline)
    delete baseline.habitats[0].status

    const { error } = habitatDataSchema.validate(baseline)
    expect(error).toBeDefined()
    expect(error.message).toMatch(/"habitats\[0\]\.status" is required/)
  })

  test('Should reject invalid persisted status values', () => {
    const baseline = structuredClone(validBaseline)
    baseline.watercourses[0].status = 'Done'

    const { error } = habitatDataSchema.validate(baseline)
    expect(error).toBeDefined()
    expect(error.message).toMatch(/"watercourses\[0\]\.status" must be one of/)
  })

  // The stored limit, apart from the upload's (BMD-1175): 999 characters,
  // counted as code points.
  test('Should accept a comment of 999 characters and refuse one of 1,000', () => {
    const baseline = structuredClone(validBaseline)
    baseline.habitats[0].comment = '🌳'.repeat(999)
    expect(habitatDataSchema.validate(baseline).error).toBeUndefined()

    baseline.habitats[0].comment = '🌳'.repeat(1000)
    const { error } = habitatDataSchema.validate(baseline)
    expect(error.details.map((detail) => detail.type)).toEqual([
      'string.maxCharacters'
    ])
  })

  test('Should reject the legacy misspelled watercoursEncroachment field', () => {
    const baseline = structuredClone(validBaseline)
    baseline.watercourses[0].watercoursEncroachment = 'None'
    delete baseline.watercourses[0].watercourseEncroachment

    const { error } = habitatDataSchema.validate(baseline)
    expect(error).toBeDefined()
    expect(error.message).toMatch(
      /"watercourses\[0\]\.watercoursEncroachment" is not allowed/
    )
  })
})

describe('#postInterventionDataSchema', () => {
  const validPostIntervention = {
    uploadId: 'e1a22345-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    importedAt: '2026-05-08T00:00:00.000Z',
    template: { name: 'bng-service', version: '1.0' },
    redLine: null,
    habitats: [
      {
        featureId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        ref: 'H2-1',
        retentionCategory: 'Created',
        area: 7850,
        sizeSquareMetres: 7850.14,
        units: 3.14,
        status: 'Complete',
        baseline: {
          type: 'Modified grassland',
          broadType: 'Grassland',
          condition: 'Moderate',
          conditionScore: 2,
          distinctiveness: 'Low',
          distinctivenessScore: 2,
          strategicSignificance: 'Low'
        },
        proposed: {
          type: 'Developed land; sealed surface',
          broadType: 'Urban',
          condition: 'N/A - Other',
          conditionScore: null,
          distinctiveness: 'Low',
          distinctivenessScore: 2,
          strategicSignificance: 'Low',
          advanceYears: 0,
          delayYears: 0
        },
        properties: {}
      }
    ],
    hedgerows: [],
    watercourses: []
  }

  test('Should validate a valid post-intervention document', () => {
    const { error } = postInterventionDataSchema.validate(validPostIntervention)
    expect(error).toBeUndefined()
  })

  test('Should accept a comment of 999 characters and refuse one of 1,000', () => {
    const doc = structuredClone(validPostIntervention)
    doc.habitats[0].comment = '🌳'.repeat(999)
    expect(postInterventionDataSchema.validate(doc).error).toBeUndefined()

    doc.habitats[0].comment = '🌳'.repeat(1000)
    const { error } = postInterventionDataSchema.validate(doc)
    expect(error.details.map((detail) => detail.type)).toEqual([
      'string.maxCharacters'
    ])
  })

  test('Should require status on habitat records', () => {
    const doc = structuredClone(validPostIntervention)
    delete doc.habitats[0].status
    const { error } = postInterventionDataSchema.validate(doc)
    expect(error).toBeDefined()
    expect(error.message).toMatch(/"habitats\[0\]\.status" is required/)
  })

  test('Should reject top-level type field on habitat records', () => {
    const doc = structuredClone(validPostIntervention)
    doc.habitats[0].type = 'Grassland'
    const { error } = postInterventionDataSchema.validate(doc)
    expect(error).toBeDefined()
    expect(error.message).toMatch(/"habitats\[0\]\.type" is not allowed/)
  })

  // BMD-534: retentionCategory is assigned on import and cannot be edited
  // post-upload, so a feature without a valid category must reject the whole
  // file rather than persist an uneditable, uncalculable record.
  test('Should require retentionCategory on habitat records', () => {
    const doc = structuredClone(validPostIntervention)
    delete doc.habitats[0].retentionCategory
    const { error } = postInterventionDataSchema.validate(doc)
    expect(error).toBeDefined()
    expect(error.message).toMatch(
      /"habitats\[0\]\.retentionCategory" is required/
    )
  })

  test('Should reject a null retentionCategory on habitat records', () => {
    const doc = structuredClone(validPostIntervention)
    doc.habitats[0].retentionCategory = null
    const { error } = postInterventionDataSchema.validate(doc)
    expect(error).toBeDefined()
    expect(error.message).toMatch(/"habitats\[0\]\.retentionCategory"/)
  })

  test('Should reject an unrecognised retentionCategory value', () => {
    const doc = structuredClone(validPostIntervention)
    doc.habitats[0].retentionCategory = 'Partial'
    const { error } = postInterventionDataSchema.validate(doc)
    expect(error).toBeDefined()
    expect(error.message).toMatch(
      /"habitats\[0\]\.retentionCategory" must be one of/
    )
  })

  test('Should reject top-level condition field on habitat records', () => {
    const doc = structuredClone(validPostIntervention)
    doc.habitats[0].condition = 'Good'
    const { error } = postInterventionDataSchema.validate(doc)
    expect(error).toBeDefined()
  })

  test('Should validate a valid watercourse with encroachments in both sub-objects', () => {
    const doc = {
      ...validPostIntervention,
      habitats: [],
      watercourses: [
        {
          featureId: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
          ref: 'WC1',
          retentionCategory: 'Retained',
          length: 120,
          sizeMetres: 120.5,
          units: 0.8,
          status: 'Complete',
          baseline: {
            type: 'Chalk stream',
            condition: 'Good',
            conditionScore: 3,
            distinctiveness: 'High',
            distinctivenessScore: 6,
            riparianEncroachment: 'No Encroachment/No Encroachment',
            watercourseEncroachment: 'No Encroachment',
            strategicSignificance: 'Low'
          },
          proposed: {
            type: 'Modified watercourse',
            condition: 'Moderate',
            conditionScore: 2,
            distinctiveness: 'Medium',
            distinctivenessScore: 4,
            advanceYears: 0,
            delayYears: 0,
            riparianEncroachment: 'Minor/Minor',
            watercourseEncroachment: 'Minor',
            strategicSignificance: 'High'
          },
          properties: {}
        }
      ]
    }
    const { error } = postInterventionDataSchema.validate(doc)
    expect(error).toBeUndefined()
  })

  test('Should validate a valid hedgerow with nested sub-objects', () => {
    const doc = {
      ...validPostIntervention,
      habitats: [],
      hedgerows: [
        {
          featureId: 'cccccccc-cccc-cccc-cccc-cccccccccccc',
          ref: 'HW1',
          retentionCategory: 'Retained',
          length: 200,
          sizeMetres: 200.3,
          units: 1.2,
          status: 'Complete',
          baseline: {
            type: 'Native species-rich hedgerow',
            condition: 'Good',
            conditionScore: 3,
            distinctiveness: 'High',
            distinctivenessScore: 6
          },
          proposed: {
            type: 'Native hedge with trees - rare species',
            condition: 'Moderate',
            conditionScore: 2,
            distinctiveness: 'High',
            distinctivenessScore: 6,
            advanceYears: 1,
            delayYears: 0
          },
          properties: {}
        }
      ]
    }
    const { error } = postInterventionDataSchema.validate(doc)
    expect(error).toBeUndefined()
  })

  test('Should validate a Created individual tree carrying proposed time/difficulty multipliers', () => {
    // Regression: trees enrich via the area-habitat path, so a Created or
    // Enhanced tree gets proposed.timeMultiplier / difficultyMultiplier from the
    // engine. The tree proposed schema must allow them or persistence 500s on
    // any non-retained tree.
    const doc = {
      ...validPostIntervention,
      habitats: [],
      trees: [
        {
          featureId: 'dddddddd-dddd-dddd-dddd-dddddddddddd',
          ref: 'T003',
          retentionCategory: 'Created',
          area: 41,
          sizeSquareMetres: 41,
          units: 0.05,
          status: 'Complete',
          baseline: {
            type: 'Urban tree',
            broadType: 'Individual trees',
            condition: 'Good',
            conditionScore: 3,
            distinctiveness: 'Medium',
            distinctivenessScore: 4,
            strategicSignificance: 'Low',
            treeSize: 'Small',
            treeSpecies: 'Native',
            ruralOrUrban: 'Urban tree',
            sizeSquareMetres: 41,
            area: 41
          },
          proposed: {
            type: 'Urban tree',
            broadType: 'Individual trees',
            condition: 'Good',
            conditionScore: 3,
            distinctiveness: 'Medium',
            distinctivenessScore: 4,
            strategicSignificance: 'Low',
            treeSize: 'Small',
            treeSpecies: 'Native',
            ruralOrUrban: 'Urban tree',
            sizeSquareMetres: 41,
            area: 41,
            advanceYears: 0,
            delayYears: 0,
            timeMultiplier: 0.965,
            difficultyMultiplier: 1
          },
          properties: {}
        }
      ]
    }
    const { error } = postInterventionDataSchema.validate(doc)
    expect(error).toBeUndefined()
  })

  test('projectSchema accepts postIntervention with nested structure', () => {
    const { error } = projectSchema.validate({
      name: 'Test Project',
      postIntervention: validPostIntervention
    })
    expect(error).toBeUndefined()
  })

  test('projectSchema rejects postIntervention habitat with flat type field', () => {
    const { error } = projectSchema.validate({
      name: 'Test Project',
      postIntervention: {
        ...validPostIntervention,
        habitats: [{ ...validPostIntervention.habitats[0], type: 'Grassland' }]
      }
    })
    expect(error).toBeDefined()
  })
})
