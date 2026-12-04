/**
 * The fifteen geometry rules, run against GEOS in-process.
 *
 * Every function here began as a transliteration of one CTE in the PostGIS
 * statement this engine replaced — same tolerance, same predicate, same choice
 * between the geometry as supplied and its MakeValid repair. That statement is
 * gone now, so this file is the only remaining statement of what each rule is;
 * the verdicts the SQL used to produce are preserved as a regression fixture
 * (integration-tests/fixtures/postgis-geometry-verdicts.json).
 *
 * The raw/repaired split is the subtlest of them, and it is not arbitrary:
 *
 *  - area TOTALS and LINEAR differences read the geometry as supplied, because
 *    the SQL's `redline` / `areas` / `hedgerows` CTEs select `geom` unrepaired;
 *  - overlaps, parcel areas, containment and the dissolved unions read the
 *    repaired geometry, because those CTEs wrap it in `ST_MakeValid`.
 *
 * Getting that backwards changes verdicts on exactly the files where it matters
 * most — the ones with broken geometry — so it is asserted per check in the
 * unit tests and re-checked by the parity suite.
 */
import { ERROR_CODES } from '../errors.js'
import {
  AREA_SUM_TOLERANCE_SQ_M,
  MAX_REDLINE_AREA_SQ_M,
  MIN_PARCEL_AREA_SQ_M,
  OUTSIDE_BOUNDARY_TOLERANCE_M,
  OVERLAP_TOLERANCE_SQ_M,
  OVERLAY_GRID_SIZE_M,
  PARCEL_OUTSIDE_TOLERANCE_SQ_M,
  REDLINE_OUTSIDE_ENGLAND_TOLERANCE_SQ_M,
  WATERCOURSE_DEFAULT_OUTSIDE_TOLERANCE_M,
  WATERCOURSE_OUTSIDE_TOLERANCE_M,
  WATERCOURSE_TOLERANCE_ALLOWANCE_M,
  WATERCOURSE_TOLERANCE_QUADRANT_SEGMENTS,
  WATERCOURSE_UNSPECIFIED_OUTSIDE_TOLERANCE_M
} from '../geometry-constants.js'
import {
  hasNoBaselineType,
  isBaselineRow
} from '../../../services/upload/baseline-rows.js'
import { isLostRetentionCategory } from '../../../utilities/enrichment/post-intervention/retention-category.js'
import { EXTRACT_VARIANT, pickProp, PROP_KEYS } from '../properties.js'
import { englandGeometry } from './england.js'
import { candidatePairs } from './geometry.js'
import {
  featureListPayload,
  invalidGeometryPayload,
  outsideRedlinePayload,
  overlapPayload,
  sliverPayload,
  tooSmallPayload
} from './payloads.js'

/**
 * DE-9IM pattern for "the two interiors meet somewhere".
 *
 * Only the first cell is constrained: `T` on interior/interior, and every other
 * cell left as `*`. For two polygons that is precisely the condition for a
 * shared area greater than zero — see {@link checkParcelOverlaps}.
 */
const INTERIORS_INTERSECT = 'T********'

/**
 * Total area of a layer's features, computed on the geometry as supplied.
 *
 * @param {import('./geometry.js').LoadedFeature[]} features
 * @param {import('./geos-runtime.js').GeosRuntime} runtime
 * @returns {number}
 */
function totalArea(features, runtime) {
  return features.reduce((sum, feature) => sum + runtime.area(feature.geom), 0)
}

/**
 * Area of `geometry` minus `subtrahend`, on the fixed-precision overlay grid —
 * the `ST_Area(ST_Difference(a, b, gridSize))` the SQL uses to measure how much
 * of a shape escapes another.
 */
function escapeArea(geometry, subtrahend, runtime) {
  const difference = runtime.geos.GEOSDifferencePrec(
    geometry,
    subtrahend,
    OVERLAY_GRID_SIZE_M
  )
  const area = runtime.area(difference)
  runtime.free(difference)
  return area
}

/**
 * Length of `geometry` minus `subtrahend`, on the fixed-precision overlay grid.
 * The linear-layer counterpart of {@link escapeArea}.
 */
function escapeLength(geometry, subtrahend, runtime) {
  const difference = runtime.geos.GEOSDifferencePrec(
    geometry,
    subtrahend,
    OVERLAY_GRID_SIZE_M
  )
  const length = runtime.length(difference)
  runtime.free(difference)
  return length
}

/**
 * True when the prepared redline covers `geometry` outright, so subtracting the
 * redline from it can only yield an empty result.
 *
 * This is a short-circuit the SQL does not need and does not have: PostgreSQL
 * reaches the same conclusion through the planner. It is safe in the strict
 * sense — "covers" implies an empty difference implies zero area or length,
 * which is below every tolerance here — so it can only skip work, never change
 * a verdict.
 */
function coveredByRedline(context, geometry) {
  return (
    context.runtime.geos.GEOSPreparedCovers(
      context.preparedRedline,
      geometry
    ) === 1
  )
}

/** NO_REDLINE — the file carries no redline boundary polygon at all. */
function checkNoRedline(context, emit) {
  if (context.layers.redline.length === 0) {
    emit(ERROR_CODES.NO_REDLINE, {})
  }
}

/** NO_HABITAT_AREAS — the file carries no area habitat polygons at all. */
function checkNoHabitatAreas(context, emit) {
  if (context.layers.areas.length === 0) {
    emit(ERROR_CODES.NO_HABITAT_AREAS, {})
  }
}

/** REDLINE_AREA_TOO_LARGE — the redline exceeds the 100 sq km cap. */
function checkRedlineTooLarge(context, emit) {
  if (context.redlineTotal > MAX_REDLINE_AREA_SQ_M) {
    emit(ERROR_CODES.REDLINE_AREA_TOO_LARGE, { total: context.redlineTotal })
  }
}

/**
 * REDLINE_OUTSIDE_ENGLAND — any part of the redline falls outside the England
 * reference polygon by more than the tolerance. The SQL stops at the first
 * offender (`LIMIT 1`) and so does this: the payload is empty, so a second
 * offender would add nothing.
 */
function checkRedlineOutsideEngland(context, emit) {
  const england = englandGeometry(context.runtime)
  const escaped = context.layers.redline.some(
    (feature) =>
      escapeArea(feature.valid, england, context.runtime) >
      REDLINE_OUTSIDE_ENGLAND_TOLERANCE_SQ_M
  )
  if (escaped) {
    emit(ERROR_CODES.REDLINE_OUTSIDE_ENGLAND, {})
  }
}

/**
 * REDLINE_INVALID_GEOMETRY — self-intersection, bad ring orientation, a hole
 * outside its shell, and so on. Reports the first offender in layer order with
 * the reason and the location, which is what the SQL's `LIMIT 1` over the
 * unordered scan resolves to.
 */
function checkRedlineInvalid(context, emit) {
  const offender = context.layers.redline.find(
    (feature) => !context.runtime.isValid(feature.geom)
  )
  if (!offender) {
    return
  }
  const detail = context.runtime.validDetail(offender.geom)
  const locationWkt = detail.location
    ? context.runtime.toWkt(detail.location)
    : null
  context.runtime.free(detail.location)
  emit(ERROR_CODES.REDLINE_INVALID_GEOMETRY, {
    reason: detail.reason,
    location_wkt: locationWkt
  })
}

/** AREA_PARCELS_INVALID_GEOMETRY — every invalid area habitat polygon. */
function checkAreaParcelsInvalid(context, emit) {
  const offenders = []
  for (const feature of context.layers.areas) {
    if (context.runtime.isValid(feature.geom)) {
      continue
    }
    const detail = context.runtime.validDetail(feature.geom)
    context.runtime.free(detail.location)
    offenders.push({ feature, reason: detail.reason })
  }
  if (offenders.length > 0) {
    emit(
      ERROR_CODES.AREA_PARCELS_INVALID_GEOMETRY,
      invalidGeometryPayload(offenders)
    )
  }
}

/**
 * PARCEL_OVERLAPS — every pair of area habitat parcels sharing more than the
 * tolerance.
 *
 * Runs on the repaired geometries, as the SQL does: the temp table the self-join
 * reads is materialised with `ST_MakeValid` already applied. That is what lets a
 * pair GEOS refuses to evaluate against the raw ring ("side location conflict")
 * be compared at all.
 *
 * The DE-9IM test in front of the overlay is not an approximation, and it is
 * what makes this check affordable on a real file. `GEOSIntersects` is true for
 * two parcels that merely share an edge, which is the NORMAL case: habitat
 * parcels tile their site, so most of the candidate pairs the bounding-box sweep
 * reports are neighbours. Every one of those used to pay for a full
 * fixed-precision overlay that could only ever return zero area — 38,353 of them
 * on an 11,554-parcel survey, and 78% of all candidate pairs. Requiring the two
 * INTERIORS to meet skips exactly those: interiors are open sets, so if they
 * intersect at all the intersection has positive area, and if they do not the
 * shared geometry is boundary alone and its area is zero, which is below any
 * tolerance. The overlay still decides every pair that reaches it.
 */
function checkParcelOverlaps(context, emit) {
  const parcels = context.layers.areas
  const offenders = []

  for (const [left, right] of candidatePairs(parcels.map((p) => p.bbox))) {
    const a = parcels[left]
    const b = parcels[right]
    if (!context.runtime.relatePattern(a.valid, b.valid, INTERIORS_INTERSECT)) {
      continue
    }
    const shared = context.runtime.geos.GEOSIntersectionPrec(
      a.valid,
      b.valid,
      OVERLAY_GRID_SIZE_M
    )
    const sharedArea = context.runtime.area(shared)
    context.runtime.free(shared)
    if (sharedArea > OVERLAP_TOLERANCE_SQ_M) {
      offenders.push({ a, b })
    }
  }

  if (offenders.length > 0) {
    emit(ERROR_CODES.PARCEL_OVERLAPS, overlapPayload(offenders))
  }
}

/** AREA_PARCELS_TOO_SMALL — parcels under the 1 sq m minimum. */
function checkAreaParcelsTooSmall(context, emit) {
  const offenders = context.layers.areas
    .map((feature) => ({
      feature,
      areaSqM: context.runtime.area(feature.valid)
    }))
    .filter(({ areaSqM }) => areaSqM < MIN_PARCEL_AREA_SQ_M)

  if (offenders.length > 0) {
    emit(ERROR_CODES.AREA_PARCELS_TOO_SMALL, tooSmallPayload(offenders))
  }
}

/**
 * AREA_PARCELS_OUTSIDE_REDLINE — parcels whose own footprint leaves the
 * redline, reported per parcel with the area and location of the escaping part.
 *
 * @returns {boolean} whether EVERY parcel was covered by the redline outright.
 *   Reported rather than recomputed because {@link checkSliversOutside} can skip
 *   its dissolve entirely when it holds, and this check has already paid for the
 *   `covers` test on every parcel. Returning it rather than stashing it on the
 *   context keeps the dependency visible in {@link runRedlineDependentChecks},
 *   which is also where the ordering that makes it safe lives.
 */
function checkAreaParcelsOutside(context, emit) {
  const offenders = []
  let allCovered = true

  for (const feature of context.layers.areas) {
    if (coveredByRedline(context, feature.valid)) {
      continue
    }
    allCovered = false
    // Not `escape`: that is a global function, and shadowing it is the kind of
    // name collision that reads fine here and confuses everything else.
    const escaped = context.runtime.geos.GEOSDifferencePrec(
      feature.valid,
      context.redlineUnion,
      OVERLAY_GRID_SIZE_M
    )
    const escapeAreaSqM = context.runtime.area(escaped)
    if (escapeAreaSqM > PARCEL_OUTSIDE_TOLERANCE_SQ_M) {
      offenders.push({
        feature,
        escapeAreaSqM,
        escapeWkt: context.runtime.toWkt(escaped)
      })
    }
    context.runtime.free(escaped)
  }

  if (offenders.length > 0) {
    emit(
      ERROR_CODES.AREA_PARCELS_OUTSIDE_REDLINE,
      outsideRedlinePayload(offenders)
    )
  }

  return allCovered
}

/**
 * SLIVERS_OUTSIDE_REDLINE — the same escaping land as the check above, but cut
 * the other way: the dissolved parcels minus the dissolved redline, split into
 * pieces. A single sliver spanning four parcels is one row here and four there.
 *
 * That difference in how the land is cut is why the check cannot be replaced by
 * the per-parcel one: four parcels each escaping by 0.3 sq m are all below the
 * per-parcel tolerance, while the 1.2 sq m sliver they form together is not.
 *
 * `allParcelsCovered` is the one case where the two ARE equivalent, and it is
 * the expensive one. The dissolve is a unary union of every parcel in the file —
 * 225,748 vertices on a large survey, and the single heaviest call in the check
 * set. When `covers` held for every parcel individually, each is a subset of the
 * redline, so their union is too and the difference is empty: no piece can clear
 * the tolerance because there are no pieces. Note that this is `covers`, which
 * is exact, and not the tolerance the check above reports on — a parcel escaping
 * by less than the tolerance is not covered, does not set the flag, and the
 * dissolve still runs. Same short-circuit, and the same reasoning, as
 * {@link coveredByRedline}.
 *
 * @param {object} context
 * @param {(code: string, payload: object) => void} emit
 * @param {boolean} allParcelsCovered from {@link checkAreaParcelsOutside}
 */
function checkSliversOutside(context, emit, allParcelsCovered) {
  if (allParcelsCovered) {
    return
  }

  const parcelsUnion = context.runtime.unionAll(
    context.layers.areas.map((feature) =>
      context.runtime.geos.GEOSGeom_clone(feature.valid)
    )
  )
  if (!parcelsUnion) {
    return
  }

  const leftover = context.runtime.geos.GEOSDifferencePrec(
    parcelsUnion,
    context.redlineUnion,
    OVERLAY_GRID_SIZE_M
  )
  const pieces = []
  const count = context.runtime.geos.GEOSGetNumGeometries(leftover)
  for (let index = 0; index < count; index++) {
    const piece = context.runtime.geos.GEOSGetGeometryN(leftover, index)
    const areaSqM = context.runtime.area(piece)
    if (areaSqM > PARCEL_OUTSIDE_TOLERANCE_SQ_M) {
      pieces.push({ areaSqM, wkt: context.runtime.toWkt(piece) })
    }
  }
  context.runtime.free(leftover)
  context.runtime.free(parcelsUnion)

  if (pieces.length > 0) {
    emit(ERROR_CODES.SLIVERS_OUTSIDE_REDLINE, sliverPayload(pieces))
  }
}

/**
 * True when more of a line lies outside the redline than a feature snapped to
 * its edge could account for. Runs on the geometry as supplied, matching the
 * SQL.
 */
function escapesRedline(context, feature) {
  return (
    !coveredByRedline(context, feature.geom) &&
    escapeLength(feature.geom, context.redlineUnion, context.runtime) >
      OUTSIDE_BOUNDARY_TOLERANCE_M
  )
}

/**
 * Hedgerows and the lines along the base of vertical area habitats — flagged
 * on the LENGTH of the part outside the redline.
 */
function checkLinearOutside(context, emit, layerName, code) {
  const offenders = context.layers[layerName].filter((feature) =>
    escapesRedline(context, feature)
  )
  if (offenders.length > 0) {
    emit(code, featureListPayload(offenders))
  }
}

/** The raw layer key the baseline rows of a watercourse are filtered under. */
const WATERCOURSES_LAYER = 'watercourses'

/**
 * A watercourse's type under `keys`, trimmed and in lower case; '' if it has
 * none. A placeholder a legacy file writes where nothing was chosen, such as
 * "(no selection)" or "To be created", is no type, as a blank is: the same
 * values the baseline rows are filtered by.
 */
function riverTypeOf(properties, keys) {
  const value = pickProp(properties, keys)
  if (typeof value !== 'string' || hasNoBaselineType(value)) {
    return ''
  }
  return value.trim().toLowerCase()
}

/** How far outside the redline a watercourse of this type may lie. */
function typeToleranceOf(type) {
  if (type === '') {
    return WATERCOURSE_UNSPECIFIED_OUTSIDE_TOLERANCE_M
  }
  // The type is whatever the uploaded file holds, so only the table's own
  // keys count: "constructor" must not find the one every object inherits.
  return Object.hasOwn(WATERCOURSE_OUTSIDE_TOLERANCE_M, type)
    ? WATERCOURSE_OUTSIDE_TOLERANCE_M[type]
    : WATERCOURSE_DEFAULT_OUTSIDE_TOLERANCE_M
}

/**
 * The distance for a post-intervention watercourse with no proposed type.
 *
 * A row that continues a baseline habitat is held to that habitat's type. A
 * Created row has no baseline habitat: its baseline columns are saved
 * nowhere, whatever they hold, and nothing copies a type onto it. It is saved
 * as a watercourse with no type, so it gets the distance one is given.
 * `isBaselineRow` is the save path's own test for a row having a baseline
 * habitat.
 */
function unproposedToleranceOf(feature, baseline) {
  return isBaselineRow(WATERCOURSES_LAYER, feature)
    ? baseline
    : WATERCOURSE_UNSPECIFIED_OUTSIDE_TOLERANCE_M
}

/**
 * How far outside the redline this watercourse may lie, in metres (BMD-1109).
 *
 * A baseline upload reads the baseline type alone: a legacy file carries the
 * proposed design in the same layer, and it says nothing about the site as it
 * stands. A post-intervention upload holds the watercourse to the type it is
 * proposed to be, and to its baseline type if that is missing or blank and
 * the row has a baseline habitat (see {@link unproposedToleranceOf}).
 *
 * A watercourse left with no type at all is given the widest distance, as
 * the file cannot say which applies; a type the table does not list is given
 * none.
 *
 * A legacy post-intervention upload is saved twice: as the post-intervention
 * document, and as the baseline derived from the same rows
 * (`context.derivesBaseline`). One line is then drawn for both, so it is held
 * to the type of each document it is saved to, by the rules that save it. A
 * Lost row is in the baseline alone, and gets its baseline type's distance
 * whatever it is proposed as. A Retained or Enhanced row is in both, and gets
 * the shorter of the two. A Created row is in the post-intervention document
 * alone.
 *
 * One row is saved to neither: a Lost row with no baseline type. It is still
 * checked, against its proposed type, and the file refused if it is too far
 * out. That is deliberate: every line drawn in the file is checked, as it
 * always was, so a watercourse well outside the site is reported to the
 * surveyor rather than dropped without a word.
 */
function watercourseToleranceOf(feature, context) {
  const { properties } = feature
  const baseline = typeToleranceOf(riverTypeOf(properties, PROP_KEYS.riverType))
  if (context.variant !== EXTRACT_VARIANT.POST_INTERVENTION) {
    return baseline
  }
  const proposedType = riverTypeOf(properties, PROP_KEYS.proposedRiverType)
  const proposed =
    proposedType === ''
      ? unproposedToleranceOf(feature, baseline)
      : typeToleranceOf(proposedType)
  if (!context.derivesBaseline) {
    return proposed
  }
  const inBaseline = isBaselineRow(WATERCOURSES_LAYER, feature, {
    strict: true
  })
  const inPostIntervention = !isLostRetentionCategory(
    pickProp(properties ?? {}, PROP_KEYS.retentionCategory)
  )
  if (inBaseline && inPostIntervention) {
    return Math.min(baseline, proposed)
  }
  // In the baseline alone, or in the post-intervention document alone, or,
  // for a Lost row with no baseline type, in neither: see above.
  return inBaseline ? baseline : proposed
}

/**
 * The redline grown by each tolerance asked for, prepared for repeated
 * covers-tests. Built on first use — most files keep every watercourse inside
 * the redline and never need one — and released by `free`.
 */
function grownRedlines(context) {
  const { runtime } = context
  const grown = new Map()
  return {
    prepared(toleranceM) {
      if (!grown.has(toleranceM)) {
        const geom = runtime.geos.GEOSBuffer(
          context.redlineUnion,
          toleranceM + WATERCOURSE_TOLERANCE_ALLOWANCE_M,
          WATERCOURSE_TOLERANCE_QUADRANT_SEGMENTS
        )
        grown.set(toleranceM, {
          geom,
          prepared: runtime.geos.GEOSPrepare(geom)
        })
      }
      return grown.get(toleranceM).prepared
    },
    free() {
      for (const { geom, prepared } of grown.values()) {
        runtime.geos.GEOSPreparedGeom_destroy(prepared)
        runtime.free(geom)
      }
    }
  }
}

/**
 * Whether a geometry has no points. Nothing covers an empty geometry, so a
 * covers-test would call an empty line outside the redline; it has no length
 * outside it, and the rule the other linear layers follow passes it.
 */
function isEmptyGeometry(context, geom) {
  return context.runtime.geos.GEOSisEmpty(geom) === 1
}

/**
 * WATERCOURSES_OUTSIDE_REDLINE — a watercourse may lie outside the redline, up
 * to a distance set by its type (BMD-1109): every part of it must be inside
 * the redline or within that distance of it. One wholly outside the redline
 * passes if all of it is that close.
 *
 * A type with no tolerance — a culvert, and any named type not listed — is
 * held to the rule the other linear layers follow, snapping allowance
 * included.
 */
function checkWatercoursesOutside(context, emit) {
  const grown = grownRedlines(context)
  try {
    const offenders = context.layers.watercourses.filter((feature) => {
      const toleranceM = watercourseToleranceOf(feature, context)
      if (toleranceM === 0) {
        return escapesRedline(context, feature)
      }
      return (
        !isEmptyGeometry(context, feature.geom) &&
        !coveredByRedline(context, feature.geom) &&
        context.runtime.geos.GEOSPreparedCovers(
          grown.prepared(toleranceM),
          feature.geom
        ) !== 1
      )
    })
    if (offenders.length > 0) {
      emit(
        ERROR_CODES.WATERCOURSES_OUTSIDE_REDLINE,
        featureListPayload(offenders)
      )
    }
  } finally {
    grown.free()
  }
}

/** IGGIS_OUTSIDE_REDLINE — polygons, so flagged on area like the parcels are. */
function checkIggisOutside(context, emit) {
  const offenders = context.layers.iggis.filter(
    (feature) =>
      !coveredByRedline(context, feature.valid) &&
      escapeArea(feature.valid, context.redlineUnion, context.runtime) >
        PARCEL_OUTSIDE_TOLERANCE_SQ_M
  )
  if (offenders.length > 0) {
    emit(ERROR_CODES.IGGIS_OUTSIDE_REDLINE, featureListPayload(offenders))
  }
}

/**
 * TREES_OUTSIDE_REDLINE — points, so flagged on DISTANCE. A tree exactly on the
 * boundary passes: a point has no interior to intersect the polygon's, so a
 * strict within-test would reject every tree a surveyor snapped to the edge.
 */
function checkTreesOutside(context, emit) {
  const offenders = context.layers.trees.filter(
    (feature) =>
      context.runtime.geos.GEOSPreparedDistanceWithin(
        context.preparedRedline,
        feature.geom,
        OUTSIDE_BOUNDARY_TOLERANCE_M
      ) !== 1
  )
  if (offenders.length > 0) {
    emit(ERROR_CODES.TREES_OUTSIDE_REDLINE, featureListPayload(offenders))
  }
}

/**
 * AREA_SUM_MISMATCH — the parcels should tile the redline exactly. Only
 * meaningful when both layers carry features, hence the guard the SQL also
 * applies.
 */
function checkAreaSumMismatch(context, emit) {
  const { redlineTotal, habitatsTotal } = context
  if (
    context.layers.redline.length === 0 ||
    context.layers.areas.length === 0
  ) {
    return
  }
  if (Math.abs(redlineTotal - habitatsTotal) > AREA_SUM_TOLERANCE_SQ_M) {
    emit(ERROR_CODES.AREA_SUM_MISMATCH, {
      redline_total: redlineTotal,
      habitats_total: habitatsTotal
    })
  }
}

/**
 * The checks that need a dissolved redline to compare against. Skipped wholesale
 * when the file has no redline — which is exactly what the SQL's
 * `WHERE redl.geom IS NOT NULL` does, and why a file with no redline reports
 * NO_REDLINE alone rather than also reporting every parcel as outside it.
 */
function runRedlineDependentChecks(context, emit) {
  checkRedlineOutsideEngland(context, emit)
  // Ordered, not merely sequential: the parcel check is what establishes
  // whether the sliver check has anything left to look for.
  const allParcelsCovered = checkAreaParcelsOutside(context, emit)
  checkSliversOutside(context, emit, allParcelsCovered)
  checkLinearOutside(
    context,
    emit,
    'hedgerows',
    ERROR_CODES.HEDGEROWS_OUTSIDE_REDLINE
  )
  checkWatercoursesOutside(context, emit)
  checkIggisOutside(context, emit)
  checkTreesOutside(context, emit)
  checkLinearOutside(
    context,
    emit,
    'verticalHabitats',
    ERROR_CODES.VERTICAL_HABITATS_OUTSIDE_REDLINE
  )
}

/**
 * Run every geometry check over already-loaded layers.
 *
 * @param {Record<string, import('./geometry.js').LoadedFeature[]>} layers
 * @param {import('./geos-runtime.js').GeosRuntime} runtime
 * @param {string} [variant] the stage the layers are read at, one of
 *   EXTRACT_VARIANT; defaults to baseline
 * @param {object} [options]
 * @param {boolean} [options.derivesBaseline] the upload's baseline is derived
 *   from these same rows, as a legacy post-intervention file's is, so a
 *   watercourse is held to the type of each document it is saved to
 * @returns {Map<string, object>} error code -> payload, for the codes that fired
 */
export function runChecks(
  layers,
  runtime,
  variant,
  { derivesBaseline = false } = {}
) {
  const payloads = new Map()
  const emit = (code, payload) => payloads.set(code, payload)

  const context = {
    runtime,
    layers,
    variant,
    derivesBaseline,
    redlineTotal: totalArea(layers.redline, runtime),
    habitatsTotal: totalArea(layers.areas, runtime),
    redlineUnion: null,
    preparedRedline: null
  }

  checkNoRedline(context, emit)
  checkNoHabitatAreas(context, emit)
  checkRedlineTooLarge(context, emit)
  checkRedlineInvalid(context, emit)
  checkAreaParcelsInvalid(context, emit)
  checkParcelOverlaps(context, emit)
  checkAreaParcelsTooSmall(context, emit)

  context.redlineUnion = runtime.unionAll(
    layers.redline.map((feature) => runtime.geos.GEOSGeom_clone(feature.valid))
  )
  if (context.redlineUnion) {
    context.preparedRedline = runtime.geos.GEOSPrepare(context.redlineUnion)
    try {
      runRedlineDependentChecks(context, emit)
    } finally {
      runtime.geos.GEOSPreparedGeom_destroy(context.preparedRedline)
      runtime.free(context.redlineUnion)
    }
  }

  checkAreaSumMismatch(context, emit)

  return payloads
}
