// A setup file: it runs in each worker before each test file is imported, and
// so before src/config.js reads DB_DATABASE. It points the backend and the
// helpers/db.js client at this worker's own copy of the database, which
// global-setup.js made. The name it was given is kept apart, so that a worker
// that runs several files in one process does not add the suffix twice.
import {
  integrationWorkerCount,
  workerDatabaseName
} from './helpers/workers.js'

const poolId = Number(process.env.VITEST_POOL_ID)
const workers = integrationWorkerCount()

// global-setup.js made one database for each of integrationWorkerCount()
// workers. Vitest's --maxWorkers flag can start more workers than that, and
// those would have no database.
if (!Number.isInteger(poolId) || poolId < 1 || poolId > workers) {
  throw new Error(
    `Integration test worker ${process.env.VITEST_POOL_ID} has no database: ` +
      `global setup made ${workers}. Set the number of workers with ` +
      'INTEGRATION_TEST_WORKERS, not --maxWorkers.'
  )
}

process.env.INTEGRATION_BASE_DATABASE ??=
  process.env.DB_DATABASE ?? 'bng_metric_backend'

process.env.DB_DATABASE = workerDatabaseName(
  process.env.INTEGRATION_BASE_DATABASE,
  poolId
)
