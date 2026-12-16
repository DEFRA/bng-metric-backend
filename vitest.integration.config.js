import { defineConfig } from 'vitest/config'

import { integrationWorkerCount } from './integration-tests/helpers/workers.js'

export default defineConfig({
  test: {
    environment: 'node',
    include: ['integration-tests/**/*.test.js'],
    testTimeout: 30_000,
    hookTimeout: 60_000,
    pool: 'forks',
    // Test files run in parallel, one per worker. Each worker has its own copy
    // of the database (global-setup.js makes them, worker-database.js points a
    // worker at its copy), so an afterEach TRUNCATE in one file cannot wipe
    // rows another file is using. INTEGRATION_TEST_WORKERS=1 runs them one at
    // a time.
    fileParallelism: true,
    maxWorkers: integrationWorkerCount(),
    globalSetup: ['./integration-tests/global-setup.js'],
    setupFiles: ['./integration-tests/worker-database.js'],
    // Vitest sets NODE_ENV=test by default, which means the backend's convict
    // config does NOT default `s3.endpoint` to LocalStack (that branch only
    // fires when NODE_ENV=development). Without these, the validate route's
    // downloadFileToTemp() tries to hit real AWS and hangs / 502s. Set explicitly so
    // the SDK points at LocalStack on both local dev and CI.
    env: {
      S3_ENDPOINT: 'http://localhost:4566',
      S3_FORCE_PATH_STYLE: 'true',
      AWS_ACCESS_KEY_ID: 'test',
      AWS_SECRET_ACCESS_KEY: 'test',
      AWS_REGION: 'eu-west-2',
      AWS_DEFAULT_REGION: 'eu-west-2',
      // The suites call the limited routes (validate, report, upload start)
      // many times as one user, so the rate limits would refuse them. The
      // limits have their own unit tests (src/plugins/rate-limit.test.js).
      RATE_LIMIT_ENABLED: 'false'
    },
    coverage: {
      enabled: false,
      provider: 'v8',
      reportsDirectory: './coverage/integration',
      reporter: ['text', 'lcov', 'json-summary'],
      include: [
        'src/routes/**/*.js',
        'src/services/**/*.js',
        'src/validation/**/*.js'
      ],
      exclude: [
        '**/*.test.js',
        'src/plugins/**',
        'src/common/**',
        'src/config.js',
        'src/index.js',
        'src/server.js'
      ]
      // Thresholds intentionally omitted — measure first, then commit numbers
      // in a follow-up PR (see plan: i-want-to-extend-serene-forest.md).
    }
  }
})
