import { checkHabitatComments } from './comment-check.js'
import { checkHabitatDistinctiveness } from './distinctiveness-check.js'
import { readGeoPackage } from './geopackage.js'
import { checkHabitatRefs } from './habitat-ref-check.js'
import { checkIrreplaceableHabitats } from './irreplaceable-habitat-check.js'
import { refuseInvalidInterventions } from './post-intervention/refuse-invalid-interventions.js'
import { EXTRACT_VARIANT } from './properties.js'
import { FEATURE_READ_MODE } from './read-feature-tables.js'
import { checkTreeCountIsWhole } from './tree-count-check.js'
import { checkVerticalHabitatAreas } from './vertical-area-check.js'
import { config } from '../../config.js'
import { createLogger } from '../../common/helpers/logging/logger.js'
import {
  logPerf,
  msSince,
  perfNow
} from '../../common/helpers/perf-evidence.js'
import { getGeosWorkerPool } from './geos/worker-pool.js'
import { validateGeoPackageFileGeos } from './geos/validate-file.js'

const logger = createLogger()

// The geometry checks below assume the format gate already ran and passed —
// the upload route gets both from validateAndReadGpkg in one read.

/**
 * The worker pool, with its settings read from config at first use. Started
 * lazily rather than at boot so a process that never validates anything — a
 * test, a one-off script — never pays for the workers.
 */
function workerPool() {
  return getGeosWorkerPool({
    size: config.get('validation.workerCount'),
    queueLimit: config.get('validation.workerQueueLimit'),
    timeoutMs: config.get('validation.workerTimeoutMs')
  })
}

/**
 * The data-quality checks: pure JavaScript over the layers' attributes, with no
 * geometry involved. Exported for the tests, and for the metric comparison in
 * bng-metric-harness until its main branch calls importUploadFile, which runs
 * them through validateGeoPackageLayers with `inThread`.
 *
 * @param {object} layers Output of readGeoPackage
 * @param {string} [variant] one of EXTRACT_VARIANT
 * @returns {Array<{ code: string, message: string }>} one error per failed check
 */
export function runDataQualityChecks(layers, variant) {
  return [
    checkHabitatDistinctiveness(layers, variant),
    ...checkHabitatRefs(layers),
    ...checkHabitatComments(layers),
    checkTreeCountIsWhole(layers),
    checkIrreplaceableHabitats(layers),
    checkVerticalHabitatAreas(layers),
    // The post-intervention rows' intervention types (BMD-847). Here, not at
    // the save, so a check with no project to save against refuses them too.
    variant === EXTRACT_VARIANT.POST_INTERVENTION
      ? refuseInvalidInterventions(layers)
      : null
  ].filter(Boolean)
}

/**
 * The geometry checks, in the worker pool or, for `inThread`, on this thread.
 *
 * @returns {Promise<{ valid: boolean, errors: Array<object>, sizes?: object, poolTelemetry?: { queueWaitMs: number, queueDepth: number } }>}
 */
async function runGeometryChecks(filePath, jobOptions, inThread) {
  if (inThread) {
    const verdict = await validateGeoPackageFileGeos(filePath, jobOptions)
    return {
      valid: verdict.valid,
      errors: verdict.errors,
      sizes: verdict.sizes
    }
  }
  const pool = workerPool()
  const start = perfNow()
  const { valid, errors, sizes, geosVersion, queueWaitMs } = await pool.run(
    filePath,
    jobOptions
  )
  const stats = pool.stats()
  logPerf(logger, 'geos-worker-validate', {
    validateMs: msSince(start),
    queueWaitMs,
    geosVersion,
    ...stats
  })
  // Handed back so the route can promote them to metrics. They are measured
  // here because this is the only place that sees both the pool and the clock,
  // and emitted there because the route owns the per-request metric budget.
  return {
    valid,
    errors,
    sizes,
    poolTelemetry: { queueWaitMs, queueDepth: stats.queued }
  }
}

/**
 * Run every geometry check against an open baseline GeoPackage file.
 *
 * @param {string} filePath
 * @param {string} [variant]
 * @returns {Promise<{ valid: boolean, errors: Array<{ code: string, message: string }> }>}
 */
export async function validateBaselineFile(filePath, variant) {
  // Attributes only: the geometry work happens in the worker against the file,
  // and the data-quality checks below read properties.
  const layers = readGeoPackage(filePath, FEATURE_READ_MODE.properties)
  return validateGeoPackageLayers(layers, variant, { filePath })
}

/**
 * Run the geometry and data-quality checks over already-parsed layers.
 *
 * NO DATABASE CONNECTION IS TAKEN. The geometry work runs on a worker thread
 * with GEOS-WASM; the data-quality checks are pure JavaScript. That is the whole
 * point of the exercise — validation used to hold a pooled connection for its
 * full duration, starving logins and page loads of a resource the service cannot
 * scale.
 *
 * `options.filePath` is REQUIRED for the geometry checks. The worker reads the
 * GeoPackage itself rather than being handed a structured clone of the parsed
 * layers, which would cost ~29 MB per upload and leave the synchronous parse on
 * the main thread. Callers that genuinely have no file — none in production —
 * get the data-quality checks alone.
 *
 * Throws {@link import('./geos/worker-pool.js').ValidationQueueFullError} when
 * the pool is saturated. The route turns that into a 503 telling the user to try
 * again; it is back-pressure, not a problem with their file.
 *
 * @param {object} layers Output of readGeoPackage
 * @param {string} [variant] one of EXTRACT_VARIANT; selects Baseline* vs
 *   Proposed* columns for the distinctiveness scope check, and is sent to the
 *   worker, which reads it to choose the river type column a watercourse's
 *   distance outside the redline is set by (WATERCOURSES_OUTSIDE_REDLINE,
 *   BMD-1109). Defaults to baseline.
 * @param {object} [options]
 * @param {string} options.filePath the same GeoPackage, on local disk
 * @param {boolean} [options.includeSizes] also return per-feature areas and
 *   lengths, so the sizing pass need not re-measure the same geometry
 * @param {import('./service-template/template-tables.js').TemplateReadSource} [options.source]
 *   how the worker reads a BNG Service template file; omitted for a legacy one
 * @param {import('./service-template/template-tables.js').TemplateReadSource} [options.lineageSource]
 *   the Baseline tables the `source` rows are linked to, whose parent links
 *   the worker checks too (BMD-1083); omitted when there is no baseline stage
 * @param {boolean} [options.derivesBaseline] the upload's baseline will be
 *   derived from this file's own rows, with the same lines, so a watercourse
 *   is held to the type of each document it is saved to (BMD-1109). The
 *   caller decides it by the save path's rule; see checkUploadLayers
 * @param {boolean} [options.inThread] run the geometry checks on this thread
 *   rather than in the worker pool, for a caller with no pool and no event
 *   loop to keep free: importUploadFile, which the metric comparison in
 *   bng-metric-harness calls. Never the upload route. No pool telemetry is
 *   returned.
 */
export async function validateGeoPackageLayers(
  layersOrLoad,
  variant,
  options = {}
) {
  const {
    filePath,
    includeSizes = false,
    source,
    lineageSource,
    derivesBaseline = false,
    inThread = false
  } = options
  if (!filePath) {
    throw new Error('validateGeoPackageLayers requires a GeoPackage file path')
  }

  // A FUNCTION here means "unpack the shapes only once a worker is free".
  //
  // The geometry work needs the file, not the parsed layers — the worker opens
  // `filePath` itself. Only the data-quality checks below need layers, and they
  // run after the pool has answered. So a caller that passes a loader keeps
  // nothing but a path while it waits in the queue, where a caller that passes
  // layers is holding the whole unpacked object graph for the entire wait —
  // 57 MB per 5,000-parcel file, 121 MB per 12,000-parcel one, times the queue
  // depth. Both forms are supported because most callers already have layers in
  // hand and are not queueing behind anything.
  const deferLayers = typeof layersOrLoad === 'function'

  const { valid, errors, sizes, poolTelemetry } = await runGeometryChecks(
    filePath,
    { includeSizes, source, lineageSource, variant, derivesBaseline },
    inThread
  )

  // Now — and only now — are the shapes needed. Unpacking here rather than
  // before the queue is the whole point: the wait costs a path, not a heap.
  const layers = deferLayers ? layersOrLoad() : layersOrLoad

  // JS-side checks that don't need geometry. Surface ahead of geometry errors so
  // the user sees blocking policy/data-quality issues first.
  const dataQualityErrors = runDataQualityChecks(layers, variant)

  if (dataQualityErrors.length === 0) {
    return { valid, errors, sizes, poolTelemetry }
  }
  return {
    valid: false,
    errors: [...dataQualityErrors, ...errors],
    sizes,
    poolTelemetry
  }
}
