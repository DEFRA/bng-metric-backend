import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { startServer, stopServer } from './helpers/server.js'
import { HTTP_OK, HTTP_BAD_REQUEST } from './helpers/http-status.js'

let server

describe('GET /reference/local-planning-authorities', () => {
  it('serves the complete seeded lookup without authentication or geometry', async () => {
    const res = await server.inject({
      method: 'GET',
      url: '/reference/local-planning-authorities'
    })
    expect(res.statusCode).toBe(HTTP_OK)
    expect(res.result).toHaveLength(308)
    expect(res.result[0].name).toBe('Adur LPA')
    expect(res.result).toContainEqual({
      name: 'South Downs National Park LPA',
      reference: 'E60000325'
    })
    expect(res.result).toContainEqual({
      name: "King's Lynn and West Norfolk LPA",
      reference: 'E60000179'
    })
    expect(new Set(res.result.map((entry) => entry.reference)).size).toBe(
      res.result.length
    )
    for (const entry of res.result) {
      expect(Object.keys(entry).sort()).toEqual(['name', 'reference'])
    }
  })
})

beforeAll(async () => {
  server = await startServer()
})

afterAll(async () => {
  await stopServer(server)
})

describe('GET /reference/broad-habitats', () => {
  it('returns the alphabetised list of broad habitats for area habitats', async () => {
    const res = await server.inject({
      method: 'GET',
      url: '/reference/broad-habitats'
    })
    expect(res.statusCode).toBe(HTTP_OK)
    expect(Array.isArray(res.result)).toBe(true)
    expect(res.result).toContain('Cropland')
    expect(res.result).toContain('Grassland')
    expect(res.result).not.toContain('Wetland')
  })
})

describe('GET /reference/habitat-types', () => {
  it('returns habitat types with distinctiveness band and score', async () => {
    const res = await server.inject({
      method: 'GET',
      url: '/reference/habitat-types?broad=Cropland'
    })
    expect(res.statusCode).toBe(HTTP_OK)
    expect(res.result.map((t) => t.name)).toContain('Cereal crops')
    res.result.forEach((entry) => {
      expect(entry).toHaveProperty('name')
      expect(entry).toHaveProperty('distinctiveness')
      expect(entry).toHaveProperty('distinctivenessScore')
    })
  })

  it('returns 400 when broad query param is missing', async () => {
    const res = await server.inject({
      method: 'GET',
      url: '/reference/habitat-types'
    })
    expect(res.statusCode).toBe(HTTP_BAD_REQUEST)
  })
})

describe('GET /reference/habitat-types-by-broad', () => {
  it('returns the full lookup grouped by broad with band + score per type', async () => {
    const res = await server.inject({
      method: 'GET',
      url: '/reference/habitat-types-by-broad'
    })
    expect(res.statusCode).toBe(HTTP_OK)
    expect(typeof res.result).toBe('object')
    expect(res.result).toHaveProperty('Grassland')
    res.result.Grassland.forEach((entry) => {
      expect(entry).toHaveProperty('name')
      expect(entry).toHaveProperty('distinctiveness')
      expect(entry).toHaveProperty('distinctivenessScore')
    })
  })
})

describe('GET /reference/conditions', () => {
  it('returns the five-band condition list for a grassland habitat type', async () => {
    const res = await server.inject({
      method: 'GET',
      url: '/reference/conditions?habitatType=Grassland%20-%20Modified%20grassland'
    })
    expect(res.statusCode).toBe(HTTP_OK)
    expect(res.result.map((c) => c.condition)).toEqual([
      'Good',
      'Fairly Good',
      'Moderate',
      'Fairly Poor',
      'Poor'
    ])
  })

  it('returns 400 when habitatType query param is missing', async () => {
    const res = await server.inject({
      method: 'GET',
      url: '/reference/conditions'
    })
    expect(res.statusCode).toBe(HTTP_BAD_REQUEST)
  })
})

describe('GET /reference/trading-rules', () => {
  it('returns the trading-rules map keyed by distinctiveness band', async () => {
    const res = await server.inject({
      method: 'GET',
      url: '/reference/trading-rules'
    })
    expect(res.statusCode).toBe(HTTP_OK)
    expect(Object.keys(res.result).sort()).toEqual(
      ['High', 'Low', 'Medium', 'V.High', 'V.Low'].sort()
    )
  })
})

describe('GET /reference/hedgerow-types', () => {
  // Route-coverage check requires every manifest route to be hit, so this
  // smoke test stays even though the endpoint returns an empty array until
  // BMD-427/428 lands the hedgerow reference data. Full content assertions
  // (name / distinctiveness / distinctivenessScore) belong in that ticket.
  it('is reachable and returns a JSON array', async () => {
    const res = await server.inject({
      method: 'GET',
      url: '/reference/hedgerow-types'
    })
    expect(res.statusCode).toBe(HTTP_OK)
    expect(Array.isArray(res.result)).toBe(true)
  })
})

describe('GET /reference/watercourse-types', () => {
  it('returns the watercourse types with distinctiveness band and score', async () => {
    const res = await server.inject({
      method: 'GET',
      url: '/reference/watercourse-types'
    })
    expect(res.statusCode).toBe(HTTP_OK)
    const names = res.result.map((t) => t.name)
    // High and V.High are filtered out of the watercourse dropdown.
    expect(names).toContain('Ditches')
    expect(names).not.toContain('Priority habitat')
    res.result.forEach((entry) => {
      expect(entry).toHaveProperty('name')
      expect(entry).toHaveProperty('distinctiveness')
      expect(entry).toHaveProperty('distinctivenessScore')
    })
  })
})

describe('GET /reference/watercourse-encroachments', () => {
  it('returns both encroachment lists in one response', async () => {
    const res = await server.inject({
      method: 'GET',
      url: '/reference/watercourse-encroachments'
    })
    expect(res.statusCode).toBe(HTTP_OK)
    expect(res.result.watercourse).toContain('No Encroachment')
    expect(res.result.watercourse).toContain('N/A - Culvert')
    expect(res.result.riparian).toContain('No Encroachment/No Encroachment')
    expect(res.result.riparian).toContain('N/A - Culvert')
  })
})

describe('GET /reference/tree-creation', () => {
  it('serves the Urban tree and Rural tree creation options without authentication', async () => {
    const res = await server.inject({
      method: 'GET',
      url: '/reference/tree-creation'
    })
    expect(res.statusCode).toBe(HTTP_OK)
    expect(res.result.habitatTypes.map((t) => [t.broad, t.name])).toEqual([
      ['Individual trees', 'Rural tree'],
      ['Individual trees', 'Urban tree']
    ])
    expect(res.result.habitatTypes[0]).toMatchObject({
      difficulty: 'Low',
      difficultyMultiplier: 1
    })
    expect(res.result.habitatTypes[0].conditions).toContainEqual({
      condition: 'Poor',
      score: 1,
      years: 10,
      difficultySteps: [
        { fromAdvanceYears: 0, difficulty: 'Low', difficultyMultiplier: 1 }
      ]
    })
  })
})

describe('GET /reference/tree-enhancement', () => {
  it('serves the target conditions each baseline condition can be enhanced to, without authentication', async () => {
    const res = await server.inject({
      method: 'GET',
      url: '/reference/tree-enhancement'
    })
    expect(res.statusCode).toBe(HTTP_OK)
    expect(res.result.habitatTypes.map((t) => [t.broad, t.name])).toEqual([
      ['Individual trees', 'Rural tree'],
      ['Individual trees', 'Urban tree']
    ])
    const [rural] = res.result.habitatTypes
    expect(rural).toMatchObject({ difficulty: 'Low', difficultyMultiplier: 1 })
    expect(rural.enhancements.Moderate).toEqual([
      {
        condition: 'Good',
        score: 3,
        years: 16,
        difficultySteps: [
          { fromAdvanceYears: 0, difficulty: 'Low', difficultyMultiplier: 1 }
        ]
      },
      {
        condition: 'Fairly Good',
        score: 2.5,
        years: 8,
        difficultySteps: [
          { fromAdvanceYears: 0, difficulty: 'Low', difficultyMultiplier: 1 }
        ]
      }
    ])
    expect(rural.enhancements.Good).toEqual([])
  })
})

describe('GET /reference/area-creation', () => {
  it('serves creation options without authentication', async () => {
    const res = await server.inject({
      method: 'GET',
      url: '/reference/area-creation'
    })
    expect(res.statusCode).toBe(HTTP_OK)
    const type = res.result.habitatTypes.find(
      (t) => t.broad === 'Grassland' && t.name === 'Modified grassland'
    )
    expect(type).toMatchObject({ difficulty: 'Low', difficultyMultiplier: 1 })
    expect(type.conditions).toContainEqual({
      condition: 'Good',
      score: 3,
      years: 7,
      difficultySteps: [
        { fromAdvanceYears: 0, difficulty: 'Low', difficultyMultiplier: 1 }
      ]
    })
    expect(
      res.result.habitatTypes.some((t) => t.broad === 'Individual trees')
    ).toBe(false)
    expect(res.result.strategicSignificance).toContainEqual({
      value: 'High',
      score: 1.15
    })
  })
})

describe('GET /reference/area-enhancement', () => {
  it('serves the valid enhancements of a baseline without authentication', async () => {
    const res = await server.inject({
      method: 'GET',
      url: '/reference/area-enhancement?broadType=Grassland&type=Modified%20grassland&condition=Poor'
    })
    expect(res.statusCode).toBe(HTTP_OK)
    const type = res.result.habitatTypes.find(
      (t) => t.broad === 'Grassland' && t.name === 'Modified grassland'
    )
    expect(type.conditions).toContainEqual({
      condition: 'Moderate',
      score: 2,
      years: 10,
      difficultySteps: [
        { fromAdvanceYears: 0, difficulty: 'Low', difficultyMultiplier: 1 }
      ]
    })
    expect(type.conditions.map((c) => c.condition)).not.toContain('Poor')
    expect(res.result.strategicSignificance).toContainEqual({
      value: 'High',
      score: 1.15
    })
  })

  it('serves no habitat types for a baseline it does not know', async () => {
    const res = await server.inject({
      method: 'GET',
      url: '/reference/area-enhancement'
    })
    expect(res.statusCode).toBe(HTTP_OK)
    expect(res.result.habitatTypes).toEqual([])
  })
})

describe('GET /reference/hedgerow-enhancement', () => {
  it('serves the valid enhancements of a baseline hedgerow without authentication', async () => {
    const res = await server.inject({
      method: 'GET',
      url: '/reference/hedgerow-enhancement?type=Native%20hedgerow&condition=Moderate'
    })
    expect(res.statusCode).toBe(HTTP_OK)
    expect(res.result.featureType).toBe('hedgerow')
    const native = res.result.habitatTypes.find(
      (t) => t.name === 'Native hedgerow'
    )
    expect(native.conditions.map((c) => c.condition)).toEqual(['Good'])
    expect(res.result.habitatTypes.map((t) => t.name)).not.toContain(
      'Line of trees'
    )
  })

  it('serves no habitat types for a baseline it does not know', async () => {
    const res = await server.inject({
      method: 'GET',
      url: '/reference/hedgerow-enhancement'
    })
    expect(res.statusCode).toBe(HTTP_OK)
    expect(res.result.habitatTypes).toEqual([])
  })
})

describe('GET /reference/watercourse-enhancement', () => {
  it('serves the valid enhancements of a baseline watercourse without authentication', async () => {
    const res = await server.inject({
      method: 'GET',
      url: '/reference/watercourse-enhancement?type=Culvert&condition=Poor'
    })
    expect(res.statusCode).toBe(HTTP_OK)
    expect(res.result.featureType).toBe('watercourse')
    expect(res.result.habitatTypes.map((t) => t.name).sort()).toEqual([
      'Canals',
      'Ditches'
    ])
    expect(res.result.watercourseEncroachment).toContain('No Encroachment')
    expect(res.result.riparianEncroachment.length).toBeGreaterThan(0)
  })

  it('serves no habitat types for a baseline it does not know', async () => {
    const res = await server.inject({
      method: 'GET',
      url: '/reference/watercourse-enhancement'
    })
    expect(res.statusCode).toBe(HTTP_OK)
    expect(res.result.habitatTypes).toEqual([])
  })
})

describe('GET /reference/hedgerow-creation', () => {
  it('returns hedgerow-only creation choices without authentication', async () => {
    const res = await server.inject({
      method: 'GET',
      url: '/reference/hedgerow-creation'
    })
    expect(res.statusCode).toBe(HTTP_OK)
    expect(res.result.featureType).toBe('hedgerow')
    expect(res.result.habitatTypes.map((t) => t.name)).toContain(
      'Native hedgerow'
    )
    expect(res.result.habitatTypes.map((t) => t.name)).not.toContain(
      'Modified grassland'
    )
    for (const type of res.result.habitatTypes) {
      expect(
        type.conditions.every(
          (c) => typeof c.years === 'number' || c.years === '30+'
        )
      ).toBe(true)
    }
  })
})

describe('GET /reference/watercourse-creation', () => {
  it('returns watercourse-only creation choices and two separate encroachment lists without authentication', async () => {
    const response = await server.inject({
      method: 'GET',
      url: '/reference/watercourse-creation'
    })
    expect(response.statusCode).toBe(HTTP_OK)
    expect(response.result.featureType).toBe('watercourse')
    expect(response.result.habitatTypes.map((t) => t.name)).toEqual([
      'Canals',
      'Culvert',
      'Ditches'
    ])
    expect(
      response.result.habitatTypes
        .find((t) => t.name === 'Culvert')
        .conditions.map((c) => c.condition)
    ).toEqual(['Poor'])
    expect(response.result.watercourseEncroachment).toContain('Minor')
    expect(response.result.riparianEncroachment).toContain(
      'Minor/No Encroachment'
    )
    expect(response.result.riparianEncroachment).not.toContain('Minor')
  })
})
