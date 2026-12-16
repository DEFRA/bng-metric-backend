import os from 'node:os'

// Beyond about a dozen workers the suite gets no faster: the upload-heavy files
// all share the one cdp-uploader and LocalStack, which become the bottleneck.
const MAX_DEFAULT_WORKERS = 12

/**
 * How many test files run at once. INTEGRATION_TEST_WORKERS overrides it (set
 * it to 1 to run the files one at a time, as the suite used to).
 * @returns {number}
 */
function integrationWorkerCount() {
  const requested = Number(process.env.INTEGRATION_TEST_WORKERS)
  if (Number.isInteger(requested) && requested > 0) {
    return requested
  }
  return Math.min(MAX_DEFAULT_WORKERS, os.availableParallelism())
}

/**
 * The database one worker uses: a copy of the migrated database, so no file's
 * TRUNCATE can wipe rows another file is using. Vitest numbers its workers
 * 1..maxWorkers in VITEST_POOL_ID.
 * @param {string} baseDatabase
 * @param {string | number} poolId
 * @returns {string}
 */
function workerDatabaseName(baseDatabase, poolId) {
  return `${baseDatabase}_it_${poolId}`
}

/**
 * The database the tests migrate and copy the worker databases from. It is not
 * DB_DATABASE itself: Postgres copies a database only while nothing else is
 * connected to it, and a developer's running server or psql session would be.
 * @param {string} baseDatabase
 * @returns {string}
 */
function templateDatabaseName(baseDatabase) {
  return `${baseDatabase}_it_template`
}

export { integrationWorkerCount, templateDatabaseName, workerDatabaseName }
