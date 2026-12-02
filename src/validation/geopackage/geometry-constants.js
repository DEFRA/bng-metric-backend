/**
 * Tolerances, thresholds and caps shared by every geometry-validation engine.
 *
 * These numbers are the validation policy. They used to be interpolated into a
 * PostGIS statement at module load; that statement has been replaced by the
 * in-process GEOS engine in `geos/`, and they live here so the policy is stated
 * in one place rather than buried in the checks that apply it.
 *
 * Everything is in EPSG:27700 units — metres and square metres.
 */

/**
 * Minimum area for a habitat parcel. Below this it is a digitising artefact
 * rather than a habitat anyone intended to record. Purely an area test —
 * shape is not considered, so a compact 0.9 m x 0.9 m parcel fails while a
 * 100 m x 1 m one passes. Applied to the parcel's own footprint as supplied in
 * the file; gaps *between* parcels are not checked, because the
 * redline-vs-total-parcel-area comparison (AREA_SUM_MISMATCH) already accounts
 * for any land the parcels fail to cover.
 */
export const MIN_PARCEL_AREA_SQ_M = 1

/** Minimum intersection area before two habitat parcels count as overlapping. */
export const OVERLAP_TOLERANCE_SQ_M = 0.5

/** Allowed difference between the redline area and the summed parcel areas. */
export const AREA_SUM_TOLERANCE_SQ_M = 0.5

/** Upper bound on the redline boundary — 100 square kilometres. */
export const MAX_REDLINE_AREA_SQ_M = 100 * 1000 * 1000

/**
 * Tolerance for the "parcel falls outside the redline" check. We compare the
 * area of the difference rather than relying on a Boolean predicate so that
 * parcels sharing boundary edges with the redline (the normal case) aren't
 * false-positive-flagged by GEOS robustness wobbles on shared vertices.
 */
export const PARCEL_OUTSIDE_TOLERANCE_SQ_M = 0.5

/**
 * gridSize for overlay ops (difference / intersection). With a fixed-precision
 * grid GEOS computes overlays in deterministic integer arithmetic, eliminating
 * the floating-point ghost components that otherwise turn shared-edge tilings
 * into spurious zero-area slivers.
 *
 * PostGIS passes this as the third argument to ST_Difference / ST_Intersection;
 * the GEOS engine passes it to GEOSDifferencePrec / GEOSIntersectionPrec, which
 * is the same GEOS entry point underneath.
 */
export const OVERLAY_GRID_SIZE_M = 0.001

/**
 * Tolerance for boundary-grazing linear and point features. For lines: the
 * total length lying outside the redline must exceed this before the feature
 * is flagged. For points: the perpendicular distance to the redline must
 * exceed this. Same numeric value because both serve the same purpose —
 * allowing features that QGIS has snapped to the redline edge.
 */
export const OUTSIDE_BOUNDARY_TOLERANCE_M = 0.1

/**
 * How far outside the redline a watercourse may lie, by its type (BMD-1109).
 * The riparian zone is measured from the bank top, so a channel beside the
 * site is in scope although it lies partly or wholly outside the boundary
 * (Statutory Biodiversity Metric User Guide, section 7). Every part of the
 * watercourse must lie inside the redline or within this distance of it; one
 * lying exactly on the distance passes.
 *
 * Keyed on the type in lower case. A watercourse with no type gets
 * {@link WATERCOURSE_UNSPECIFIED_OUTSIDE_TOLERANCE_M}, and a type not listed
 * here {@link WATERCOURSE_DEFAULT_OUTSIDE_TOLERANCE_M}.
 */
export const WATERCOURSE_OUTSIDE_TOLERANCE_M = Object.freeze({
  canals: 10,
  ditches: 5,
  culvert: 0
})

/**
 * A watercourse whose type is blank: the most any type is allowed, 10 m. The
 * type is not required on upload, so the file cannot say which distance
 * applies; held to none, a canal drawn without its type would be refused
 * (BMD-1109, AC9 and AC10). Taken from the table above, so it follows the
 * widest distance there if that changes.
 */
export const WATERCOURSE_UNSPECIFIED_OUTSIDE_TOLERANCE_M = Math.max(
  ...Object.values(WATERCOURSE_OUTSIDE_TOLERANCE_M)
)

/** A watercourse of any other type: entirely within the redline. */
export const WATERCOURSE_DEFAULT_OUTSIDE_TOLERANCE_M = 0

/**
 * Added to a watercourse's tolerance before the redline is grown by it, so a
 * watercourse drawn exactly on the tolerance distance passes whichever side of
 * it floating point puts a vertex. A millimetre, the same as the overlay grid.
 */
export const WATERCOURSE_TOLERANCE_ALLOWANCE_M = 0.001

/**
 * Segments per quarter circle where the grown redline rounds a corner. GEOS
 * draws that arc as chords, which lie inside the true arc by up to
 * `radius x (1 - cos(pi / (4 x segments)))`: 0.75 mm at 10 m with 64 segments,
 * inside the allowance above. So the grown redline never falls short of the
 * tolerance distance, and a watercourse within it is never refused.
 */
export const WATERCOURSE_TOLERANCE_QUADRANT_SEGMENTS = 64

/**
 * Tolerance for "redline outside England". The reference England polygon's
 * coastline isn't perfectly aligned with any digitised redline, so a strict
 * within-test trips on sub-mm numerical noise; same area-difference pattern as
 * the habitat-parcel-outside-redline check.
 */
export const REDLINE_OUTSIDE_ENGLAND_TOLERANCE_SQ_M = 0.5

/**
 * Per-error-code cap on the number of offending features included in the
 * `details.sample` array of the response. The total `details.count` is always
 * truthful; the sample is bounded so a malformed file with thousands of
 * offenders can't blow up the response. Tunable.
 */
export const ERROR_LIST_SAMPLE_CAP = 50

/**
 * Logical layer names, in the order both engines walk them. The order fixes
 * the `idx` a feature is reported under, so it is part of the payload contract
 * rather than an implementation detail.
 */
export const LAYER_NAMES = Object.freeze([
  'redline',
  'areas',
  'hedgerows',
  'watercourses',
  'iggis',
  'trees',
  'verticalHabitats'
])
