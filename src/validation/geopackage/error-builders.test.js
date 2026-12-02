import { describe, it, expect } from 'vitest'
import { expectDeclaredDetails } from '../../../test/helpers/declared-details.js'

import { ERROR_CODES } from './errors.js'
import { ERROR_BUILDERS } from './error-builders.js'

// Sample-cap fixtures for the "(and N more)" assertion. Values match the
// backend's ERROR_LIST_SAMPLE_CAP (50) and pick a total above the cap so the
// tail message is exercised.
const SAMPLE_CAP = 50
const TOTAL_OVER_CAP = 73
const EXPECTED_REMAINDER = TOTAL_OVER_CAP - SAMPLE_CAP

describe('ERROR_BUILDERS — non-list errors', () => {
  it('NO_REDLINE returns code + message, no details', () => {
    const err = ERROR_BUILDERS[ERROR_CODES.NO_REDLINE]()
    expect(err).toEqual({
      code: ERROR_CODES.NO_REDLINE,
      message: 'Baseline file contains no redline boundary polygon'
    })
    expect(err.details).toBeUndefined()
  })

  it('REDLINE_AREA_TOO_LARGE includes the area in the message', () => {
    const err = ERROR_BUILDERS[ERROR_CODES.REDLINE_AREA_TOO_LARGE]({
      total: 121_000_000
    })
    expect(err.code).toBe(ERROR_CODES.REDLINE_AREA_TOO_LARGE)
    expect(err.message).toMatch(/121000000 sq m/)
    expect(err.details).toEqual({ areaSqM: 121_000_000 })
  })

  it('REDLINE_INVALID_GEOMETRY weaves reason and location into the message', () => {
    const err = ERROR_BUILDERS[ERROR_CODES.REDLINE_INVALID_GEOMETRY]({
      reason: 'Self-intersection',
      location_wkt: 'POINT(123 456)'
    })
    expect(err.message).toBe(
      'Redline boundary geometry is invalid: Self-intersection at POINT(123 456)'
    )
    expect(err.details).toEqual({
      reason: 'Self-intersection',
      location: 'POINT(123 456)'
    })
    expectDeclaredDetails(err)
  })

  it('REDLINE_INVALID_GEOMETRY sends a location only with the reason it follows', () => {
    const build = ERROR_BUILDERS[ERROR_CODES.REDLINE_INVALID_GEOMETRY]
    expect(build({ reason: 'Self-intersection' }).details).toEqual({
      reason: 'Self-intersection'
    })
    expect(build({ location_wkt: 'POINT(1 2)' }).details).toBeUndefined()
  })

  it('AREA_SUM_MISMATCH sends both areas as numbers', () => {
    const err = ERROR_BUILDERS[ERROR_CODES.AREA_SUM_MISMATCH]({
      habitats_total: 100.123,
      redline_total: '99'
    })
    expect(err.message).toBe(
      'Sum of area habitat polygons (100.12 sq m) does not equal redline boundary area (99.00 sq m)'
    )
    expect(err.details).toEqual({
      habitatsAreaSqM: 100.123,
      redlineAreaSqM: 99
    })
    expectDeclaredDetails(err)
  })
})

describe('ERROR_BUILDERS — list errors: feature labelling and details', () => {
  it('AREA_PARCELS_OUTSIDE_REDLINE renders Feature Ref labels and surfaces details', () => {
    const payload = {
      count: 2,
      sample: [
        { idx: 0, fid: '1', feature_ref: 'PR-42' },
        { idx: 1, fid: '2', feature_ref: 'PR-43' }
      ]
    }
    const err =
      ERROR_BUILDERS[ERROR_CODES.AREA_PARCELS_OUTSIDE_REDLINE](payload)
    expect(err.code).toBe(ERROR_CODES.AREA_PARCELS_OUTSIDE_REDLINE)
    expect(err.message).toBe(
      'One or more area habitat polygons are not entirely within the redline boundary: Feature Ref PR-42, Feature Ref PR-43'
    )
    expect(err.details).toEqual(payload)
  })

  // BMD-1109: a watercourse may lie outside the redline, so the sentence
  // says it is too far outside for its type, not that it is not within.
  it('WATERCOURSES_OUTSIDE_REDLINE says the watercourses are further outside than their type allows', () => {
    const payload = {
      count: 2,
      sample: [
        { idx: 0, fid: '1', feature_ref: 'R001' },
        { idx: 1, fid: '2', feature_ref: 'R002' }
      ]
    }
    const err =
      ERROR_BUILDERS[ERROR_CODES.WATERCOURSES_OUTSIDE_REDLINE](payload)
    expect(err.code).toBe(ERROR_CODES.WATERCOURSES_OUTSIDE_REDLINE)
    expect(err.message).toBe(
      'One or more watercourses extend further beyond the redline boundary than is allowed for their watercourse type: Feature Ref R001, Feature Ref R002'
    )
    expect(err.details).toEqual(payload)
  })

  it('falls back to fid when feature_ref is null', () => {
    const err = ERROR_BUILDERS[ERROR_CODES.HEDGEROWS_OUTSIDE_REDLINE]({
      count: 1,
      sample: [{ idx: 5, fid: '17', feature_ref: null }]
    })
    expect(err.message).toMatch(/fid 17$/)
  })

  it('falls back to feature #idx when both feature_ref and fid are missing', () => {
    const err = ERROR_BUILDERS[ERROR_CODES.TREES_OUTSIDE_REDLINE]({
      count: 1,
      sample: [{ idx: 3 }]
    })
    expect(err.message).toMatch(/feature #3$/)
  })

  it('appends "(and N more)" when count exceeds sample length', () => {
    const sample = Array.from({ length: SAMPLE_CAP }, (_, i) => ({
      idx: i,
      fid: String(i + 1),
      feature_ref: `PR-${i + 1}`
    }))
    const err = ERROR_BUILDERS[ERROR_CODES.AREA_PARCELS_OUTSIDE_REDLINE]({
      count: TOTAL_OVER_CAP,
      sample
    })
    expect(err.message).toMatch(
      new RegExp(String.raw`\(and ${EXPECTED_REMAINDER} more\)$`)
    )
    expect(err.details.count).toBe(TOTAL_OVER_CAP)
    expect(err.details.sample).toHaveLength(SAMPLE_CAP)
  })
})

describe('ERROR_BUILDERS — list errors: code-specific payload shapes', () => {
  it('AREA_PARCELS_OUTSIDE_REDLINE includes escape area + WKT when present', () => {
    const err = ERROR_BUILDERS[ERROR_CODES.AREA_PARCELS_OUTSIDE_REDLINE]({
      count: 1,
      sample: [
        {
          idx: 0,
          fid: '1',
          feature_ref: 'PR-42',
          escape_area_sqm: 1.5,
          escape_location_wkt: 'POLYGON((0 0,1 0,1 1,0 1,0 0))'
        }
      ]
    })
    expect(err.message).toBe(
      'One or more area habitat polygons are not entirely within the redline boundary: Feature Ref PR-42 — ~1.50 sq m near POLYGON((0 0,1 0,1 1,0 1,0 0))'
    )
  })

  it("AREA_PARCELS_INVALID_GEOMETRY appends each row's reason in parentheses", () => {
    const err = ERROR_BUILDERS[ERROR_CODES.AREA_PARCELS_INVALID_GEOMETRY]({
      count: 1,
      sample: [
        {
          idx: 0,
          fid: '1',
          feature_ref: 'PR-42',
          reason: 'Self-intersection'
        }
      ]
    })
    expect(err.message).toBe(
      'One or more area habitat polygons have invalid geometry: Feature Ref PR-42 (Self-intersection)'
    )
  })

  it('PARCEL_OVERLAPS renders pairs with a ↔ separator', () => {
    const payload = {
      count: 1,
      sample: [
        {
          idx_a: 0,
          fid_a: '1',
          feature_ref_a: 'PR-42',
          idx_b: 1,
          fid_b: '2',
          feature_ref_b: 'PR-43'
        }
      ]
    }
    const err = ERROR_BUILDERS[ERROR_CODES.PARCEL_OVERLAPS](payload)
    expect(err.message).toBe(
      'One or more area habitat parcels overlap with other parcels: Feature Ref PR-42 ↔ Feature Ref PR-43'
    )
    expect(err.details).toEqual(payload)
  })

  it('AREA_PARCELS_TOO_SMALL names each undersized parcel and its area', () => {
    const err = ERROR_BUILDERS[ERROR_CODES.AREA_PARCELS_TOO_SMALL]({
      count: 1,
      sample: [{ idx: 0, fid: '1', feature_ref: 'PR-42', area_sqm: 0.32 }]
    })
    expect(err.code).toBe(ERROR_CODES.AREA_PARCELS_TOO_SMALL)
    expect(err.message).toBe(
      'One or more area habitat parcels are smaller than 1 square metre: Feature Ref PR-42 — ~0.32 sq m'
    )
  })

  it('AREA_PARCELS_TOO_SMALL falls back to the plain feature label when no area is supplied', () => {
    const err = ERROR_BUILDERS[ERROR_CODES.AREA_PARCELS_TOO_SMALL]({
      count: 1,
      sample: [{ idx: 3, fid: null, feature_ref: null }]
    })
    expect(err.message).toBe(
      'One or more area habitat parcels are smaller than 1 square metre: feature #3'
    )
  })

  it('SLIVERS_OUTSIDE_REDLINE uses the "habitat parcel parts outside" prefix', () => {
    const err = ERROR_BUILDERS[ERROR_CODES.SLIVERS_OUTSIDE_REDLINE]({
      count: 1,
      sample: [{ area_sqm: 1.5, location_wkt: 'POINT(530100 180100)' }]
    })
    expect(err.code).toBe(ERROR_CODES.SLIVERS_OUTSIDE_REDLINE)
    expect(err.message).toBe(
      'Baseline file contains habitat parcel parts outside the redline boundary: ~1.50 sq m near POINT(530100 180100)'
    )
    expect(err.details.count).toBe(1)
  })
})
