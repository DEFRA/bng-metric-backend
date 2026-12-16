import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import fs from 'node:fs'
import path from 'node:path'
import pg from 'pg'
import { getDbConfig } from './helpers/db.js'
import { resetRouteHits } from './helpers/route-hits.js'
import {
  integrationWorkerCount,
  templateDatabaseName,
  workerDatabaseName
} from './helpers/workers.js'

const execFileAsync = promisify(execFile)
const { Client } = pg

// Postgres refuses to copy a database while another session is connected to it.
const SOURCE_DATABASE_IN_USE = '55006'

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

async function applyMigrations(database) {
  let cmd, args
  let env = process.env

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
      `liquibase --changelog-file=changelog/db.changelog.xml --url=jdbc:postgresql://postgres:5432/${database} --username=dev --password=dev update`
    ]
  } else {
    cmd = 'npm'
    args = ['run', 'db:update']
    env = { ...process.env, LIQUIBASE_DATABASE: database }
  }

  const { stdout, stderr } = await execFileAsync(cmd, args, {
    env,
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

  const source = await prepareSourceDatabase(cfg)
  await createWorkerDatabases(cfg, source)
}

/**
 * The migrated database the worker databases are copied from. Postgres copies
 * a database only while no other session is connected to it, so locally the
 * tests migrate a template database of their own, which nothing else opens:
 * a running `npm run dev` or a psql session on DB_DATABASE does not stop them.
 * It is kept between runs, so Liquibase applies only new changesets.
 *
 * With SKIP_MIGRATIONS=1 (CI), the caller has migrated DB_DATABASE itself and
 * nothing else is connected to it, so the copies are made from it.
 * @returns {Promise<string>}
 */
async function prepareSourceDatabase(cfg) {
  if (process.env.SKIP_MIGRATIONS === '1') {
    return cfg.database
  }
  const template = templateDatabaseName(cfg.database)
  await ensureDatabase(cfg, template)
  try {
    await applyMigrations(template)
  } catch (error) {
    throw new Error(
      `Liquibase migrations failed: ${error.message}\n` +
        'Ensure Docker is running and the cdp-tenant network exists (compose up).\n' +
        'In CI, set SKIP_MIGRATIONS=1 and apply migrations as a separate workflow step.'
    )
  }
  return template
}

/**
 * Create the database if it is missing, with PostGIS, which the schema needs
 * and the changelog does not create (the Postgres image adds it only to the
 * database it was started with).
 */
async function ensureDatabase(cfg, name) {
  const admin = new Client({ ...cfg, database: 'postgres' })
  await admin.connect()
  try {
    const { rowCount } = await admin.query(
      'SELECT 1 FROM pg_database WHERE datname = $1',
      [name]
    )
    if (rowCount === 0) {
      await admin.query(`CREATE DATABASE ${admin.escapeIdentifier(name)}`)
    }
  } finally {
    await admin.end().catch(() => {})
  }

  const client = new Client({ ...cfg, database: name })
  await client.connect()
  try {
    await client.query('CREATE EXTENSION IF NOT EXISTS postgis')
  } finally {
    await client.end().catch(() => {})
  }
}

/**
 * Copy the source database once for each worker. Test files run in parallel,
 * and each empties the tables after its tests, so each worker needs a database
 * of its own (worker-database.js points it there). A copy made with TEMPLATE
 * takes the schema, migrations and extensions with it, so it needs no
 * migrating; a copy left by an earlier run is dropped first, so every run
 * starts from the current schema. Needs a role that may create databases,
 * which the local and CI Postgres `dev` user is.
 */
async function createWorkerDatabases(cfg, source) {
  const workers = integrationWorkerCount()
  const client = new Client({ ...cfg, database: 'postgres' })
  await client.connect()
  try {
    for (let worker = 1; worker <= workers; worker++) {
      await copyDatabase(
        client,
        workerDatabaseName(cfg.database, worker),
        source
      )
    }
  } finally {
    await client.end().catch(() => {})
  }
  const noun = workers === 1 ? 'database' : 'databases'
  console.log(
    `Integration tests: ${workers} worker ${noun} ready, copied from ${source}`
  )
}

async function copyDatabase(client, name, source) {
  const target = client.escapeIdentifier(name)
  await client.query(`DROP DATABASE IF EXISTS ${target} WITH (FORCE)`)
  try {
    await client.query(
      `CREATE DATABASE ${target} TEMPLATE ${client.escapeIdentifier(source)}`
    )
  } catch (error) {
    if (error.code !== SOURCE_DATABASE_IN_USE) {
      throw error
    }
    throw new Error(
      `Could not copy ${source} for the integration test workers: another ` +
        'session is connected to it, and Postgres copies a database only ' +
        `while nothing else is. Close any connection to ${source} (a psql, ` +
        'pgAdmin or DBeaver session, or a running server) and run again.'
    )
  }
}
