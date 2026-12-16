import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import fs from 'node:fs'
import path from 'node:path'
import pg from 'pg'
import { getDbConfig } from './helpers/db.js'
import { resetRouteHits } from './helpers/route-hits.js'
import {
  integrationWorkerCount,
  workerDatabaseName
} from './helpers/workers.js'

const execFileAsync = promisify(execFile)
const { Client } = pg

async function probePostgres() {
  const cfg = getDbConfig()
  const client = new Client({ ...cfg, connectionTimeoutMillis: 3000 })
  try {
    await client.connect()
    await client.query('SELECT 1')
  } finally {
    await client.end().catch(() => {})
  }
}

async function applyMigrations() {
  let cmd, args

  if (process.platform === 'win32') {
    // On Windows, run the Docker Liquibase container directly rather than
    // going through a bash shell script (WSL bash may not be available).
    // Mount a pinned JDBC jar into /liquibase/lib instead of using LPM —
    // LPM package-manifest checksums periodically drift from Maven artifacts.
    const changelogDir = path.resolve('changelog').replaceAll('\\', '/')
    const postgresJdbcVersion = process.env.POSTGRES_JDBC_VERSION ?? '42.7.8'
    const driverCacheDir = path.resolve('.cache/liquibase')
    const driverJar = path.join(
      driverCacheDir,
      `postgresql-${postgresJdbcVersion}.jar`
    )
    const driverUrl = `https://repo1.maven.org/maven2/org/postgresql/postgresql/${postgresJdbcVersion}/postgresql-${postgresJdbcVersion}.jar`
    fs.mkdirSync(driverCacheDir, { recursive: true })
    if (!fs.existsSync(driverJar)) {
      const response = await fetch(driverUrl)
      if (!response.ok) {
        throw new Error(
          `Failed to download PostgreSQL JDBC driver: ${response.status} ${response.statusText}`
        )
      }
      fs.writeFileSync(driverJar, Buffer.from(await response.arrayBuffer()))
    }
    const driverJarMount = driverJar.replaceAll('\\', '/')
    cmd = 'docker'
    args = [
      'run',
      '--rm',
      '--network',
      'cdp-tenant',
      '--entrypoint',
      'sh',
      '-v',
      `${changelogDir}:/liquibase/changelog`,
      '-v',
      `${driverJarMount}:/liquibase/lib/postgresql-${postgresJdbcVersion}.jar:ro`,
      'liquibase/liquibase',
      '-c',
      'liquibase --changelog-file=changelog/db.changelog.xml --url=jdbc:postgresql://postgres:5432/bng_metric_backend --username=dev --password=dev update'
    ]
  } else {
    cmd = 'npm'
    args = ['run', 'db:update']
  }

  const { stdout, stderr } = await execFileAsync(cmd, args, {
    maxBuffer: 32 * 1024 * 1024
  })
  if (process.env.DEBUG_INTEGRATION) {
    process.stdout.write(stdout)
    process.stderr.write(stderr)
  }
}

export async function setup() {
  // Wipe any prior run's route hits before workers start collecting fresh ones.
  // Workers run with isolate:true so each test file gets a fresh module graph;
  // the recorder merges with its worker's on-disk file rather than holding
  // state across files, which only works if we start from an empty directory.
  resetRouteHits()

  const cfg = getDbConfig()
  try {
    await probePostgres()
  } catch (error) {
    throw new Error(
      `Postgres not reachable at ${cfg.host}:${cfg.port}/${cfg.database}: ${error.message}\n` +
        'Run `docker compose up -d` from this repo before running integration tests.'
    )
  }

  if (process.env.SKIP_MIGRATIONS !== '1') {
    try {
      await applyMigrations()
    } catch (error) {
      throw new Error(
        `Liquibase migrations failed: ${error.message}\n` +
          'Ensure Docker is running and the cdp-tenant network exists (compose up).\n' +
          'In CI, set SKIP_MIGRATIONS=1 and apply migrations as a separate workflow step.'
      )
    }
  }

  await createWorkerDatabases(cfg)
}

/**
 * Copy the migrated database once for each worker. Test files run in parallel,
 * and each empties the tables after its tests, so each worker needs a database
 * of its own (worker-database.js points it there). A copy made with TEMPLATE
 * takes the schema, migrations and extensions with it, so it needs no
 * migrating; a copy left by an earlier run is dropped first, so every run
 * starts from the current schema. Needs a role that may create databases,
 * which the local and CI Postgres `dev` user is.
 */
async function createWorkerDatabases(cfg) {
  const workers = integrationWorkerCount()
  const client = new Client({ ...cfg, database: 'postgres' })
  await client.connect()
  try {
    for (let worker = 1; worker <= workers; worker++) {
      const name = client.escapeIdentifier(
        workerDatabaseName(cfg.database, worker)
      )
      await client.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`)
      await client.query(
        `CREATE DATABASE ${name} TEMPLATE ${client.escapeIdentifier(cfg.database)}`
      )
    }
  } finally {
    await client.end().catch(() => {})
  }
  const noun = workers === 1 ? 'database' : 'databases'
  console.log(`Integration tests: ${workers} worker ${noun} ready`)
}
