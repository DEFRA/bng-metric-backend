import fs from 'node:fs'
import path from 'node:path'

// Each worker keeps its own hits file. Test files run in parallel, so one shared
// file that every worker read, merged and rewrote could lose a hit when two
// workers wrote it at once. A worker runs its files one at a time, so its own
// file has only one writer. scripts/assert-route-coverage.mjs reads them all.
const ROUTE_HITS_DIR = path.join('coverage', 'route-hits')

/**
 * @param {string} [projectRoot]
 * @returns {string}
 */
function routeHitsDir(projectRoot = process.cwd()) {
  return path.resolve(projectRoot, ROUTE_HITS_DIR)
}

/**
 * The file this worker writes. VITEST_POOL_ID is unset outside a Vitest worker.
 * @returns {string}
 */
function workerRouteHitsFile() {
  const worker = process.env.VITEST_POOL_ID ?? 'main'
  return path.join(routeHitsDir(), `worker-${worker}.json`)
}

/**
 * Empty the hits directory, so no hit from an earlier run counts.
 * @param {string} [projectRoot]
 */
function resetRouteHits(projectRoot) {
  const dir = routeHitsDir(projectRoot)
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(dir, { recursive: true })
}

/**
 * @param {string} file
 * @returns {string[]}
 */
function readHitsFile(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return []
  }
}

/**
 * Every route any worker hit, or null when the directory is missing (the
 * integration tests have not run).
 * @param {string} [projectRoot]
 * @returns {Set<string> | null}
 */
function readAllRouteHits(projectRoot) {
  const dir = routeHitsDir(projectRoot)
  if (!fs.existsSync(dir)) {
    return null
  }
  const hits = new Set()
  for (const name of fs.readdirSync(dir)) {
    if (name.endsWith('.json')) {
      for (const hit of readHitsFile(path.join(dir, name))) {
        hits.add(hit)
      }
    }
  }
  return hits
}

export {
  readAllRouteHits,
  readHitsFile,
  resetRouteHits,
  routeHitsDir,
  workerRouteHitsFile
}
