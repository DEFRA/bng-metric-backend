// A setup file: it runs in each worker before each test file is imported, and
// so before src/config.js reads DB_DATABASE. It points the backend and the
// helpers/db.js client at this worker's own copy of the database, which
// global-setup.js made. The name it was given is kept apart, so that a worker
// that runs several files in one process does not add the suffix twice.
import { workerDatabaseName } from './helpers/workers.js'

process.env.INTEGRATION_BASE_DATABASE ??=
  process.env.DB_DATABASE ?? 'bng_metric_backend'

process.env.DB_DATABASE = workerDatabaseName(
  process.env.INTEGRATION_BASE_DATABASE,
  process.env.VITEST_POOL_ID
)
