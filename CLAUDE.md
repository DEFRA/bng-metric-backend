# bng-metric-backend

Hapi API on port 3001. Postgres (via Liquibase migrations) is the system of record; Drizzle ORM provides typed access; Joi validates JSONB documents before they are persisted (see [Persisting project data](#persisting-project-data)).

## Database migrations (Liquibase)

All schema changes go through Liquibase changesets in `changelog/`. **Never edit an applied changeset** — Liquibase tracks them by checksum and will reject modifications. Add a new `db.changelog-<version>.xml` file and include it in `changelog/db.changelog.xml` after the existing entries.

Two flavours of change:

- **Postgres column / table / index / function** — write a new changeset (`<addColumn>`, `<createTable>`, `<sql>` for PostGIS or trigger functions, etc.). Always set `schemaName="bng"`. Use one logical change per `<changeSet>`, give it a `<comment>`, and include a `<rollback>` for raw `<sql>`.
- **JSONB field inside an existing column** — no DDL. Update the `runOnChange="true"` test data in `changelog/db.changelog-1.0-testdata.xml` so schema reflection can regenerate Joi schemas.

### Workflow

```sh
# 1. Write the changeset under changelog/ and include it in db.changelog.xml
# 2. Apply locally (postgres must be up: docker compose up postgres -d)
npm run db:update
npm run db:validate

# 3. Reflect the live schema → JSON, then update Drizzle (src/db/schema/) and
#    Joi (src/validation/) by hand to match
node scripts/reflect-schema.js

# 3b. If you changed src/validation/project.js, regenerate the data dictionary
#     (a CI step fails the PR if data-dictionary/data-dictionary.* drifts from the schema)
npm run data-dictionary

# 4. Tests
npm test
```

After local verification, push and open a PR — the `backend-integration-tests` job in **Check Pull Request** re-runs migrations from scratch against a clean Postgres service container before running the integration suite, so a broken changeset surfaces there. Once merged, run **Publish DB Schema** from `main` and apply the published version through the CDP Portal (dev → test → ext-test → prod).

For the full end-to-end procedure, including changeset examples, JSONB handling, and the CDP Portal promotion steps, see [`docs/DATABASE_CHANGES.md`](docs/DATABASE_CHANGES.md). The reflection step is documented in [`docs/SCHEMA_REFLECTION.md`](docs/SCHEMA_REFLECTION.md).

## Persisting project data

All writes to the `bng.projects.project` JSONB column go through one validated
choke point: `src/db/persist-project.js`. Its actor-aware helpers cover project
creation, name and details changes, baseline/post-intervention replacement, and
individual feature changes. Update helpers require the verified Defra ID token
`sub` as `actorId` and stamp `projects.last_modified_by`; creation stamps the
verified `userId`. Each helper validates only the fragment it writes against
the matching Joi schema, and partial updates use `jsonb_set`. An ESLint
`no-restricted-syntax` rule bans direct `.insert(projects)` /
`.update(projects)` outside that module, so a new write **must** use a helper
and supply its actor — `npm run lint` rejects bypasses. See
[`docs/PERSISTENCE.md`](docs/PERSISTENCE.md).

The persisted shape is documented in a generated data dictionary — `data-dictionary/data-dictionary.{md,json}` via `npm run data-dictionary`, sourced from the Drizzle tables, the per-table `TABLE_DESCRIPTIONS` map in `scripts/gen-data-dictionary.js`, and the Joi `.description()` annotations in `src/validation/project.js`. A CI step fails the PR if the committed docs drift from the schema, and coverage tests assert the code only persists schema-declared fields. On merge to `main` the **Publish Data Dictionary** workflow mirrors the Markdown to Confluence (only when it changed). See [`docs/DATA_DICTIONARY.md`](docs/DATA_DICTIONARY.md).

## Code organisation

The backend serves two upload flows, **baseline** and **post-intervention**, and
they share the GeoPackage validate pipeline, the save/persist orchestration and
the engine adapters. Code is organised three ways — baseline, post-intervention,
and shared — with shared code given a domain-precise name (`geopackage`,
`upload`, `reference`, `engine-helpers`) rather than a generic `shared`.

GeoPackage validation and reference data live under
`src/validation/geopackage/` and `src/validation/reference/`; shared
save/persist lives under `src/services/upload/`; enrichment lives under
`src/utilities/enrichment/{shared,baseline,post-intervention}/`; validate
routes share `src/routes/validate-geopackage-route.js` with flow-specific
route modules; Drizzle feature tables are split by family under
`src/db/schema/`. ESLint path guardrails in `eslint.config.js` forbid
enrichment and status cross-imports (see Guardrails in
[`docs/CODE_STRUCTURE.md`](docs/CODE_STRUCTURE.md)). Check a file's
importers before assuming a `baseline/` path is baseline-only, and put
anything used by both flows in a shared module rather than under a
flow-specific folder.

Read [`docs/CODE_STRUCTURE.md`](docs/CODE_STRUCTURE.md) before adding a file or
moving one — it has the target layout, a "where does this go?" decision list,
and remaining traps. The sequenced migration that landed this layout is in
[`docs/CODE_STRUCTURE_MIGRATION.md`](docs/CODE_STRUCTURE_MIGRATION.md).

## Uploaded GeoPackages never become Buffers

An uploaded GeoPackage may be up to 100 MB (`upload.maxFileSizeBytes`), and the
validate routes are ordinary async handlers with no concurrency limit — every
`await` is a yield point, so several uploads are in flight in the same process
at once. Holding each one in memory used to mean buffer + temp-file copy +
parsed GeoJSON all alive together, and a handful of large concurrent uploads
could OOM the whole process.

The pipeline is therefore file-based end to end:

- `services/s3/download-file.js` — `downloadFileToTemp()` streams the S3 body
  chunk by chunk into a temp file and returns `{ path, size, cleanup }`. There
  is deliberately **no** buffer-returning download; do not add one back.
- `validation/geopackage/format-gate.js` — `runFormatGate(path, documentKey)`
  checks the file in place with better-sqlite3
  (`service-template/service-template-gate.js`), and
  `geopackage.js`'s `readGeoPackage(path, mode, source)` reads it in place
  later. Nothing is copied or re-staged.
- `routes/validate-geopackage-route.js` — owns the file and `cleanup()`s it in a
  `finally`, whatever the outcome.

Unit tests build their fixtures in memory and write them to a temporary file
(`withTempGpkgFile`); every production path takes a path.

What this does **not** bound is the parsed geometry: the layers stay on the
heap while the geometry checks run, so concurrent validations still add up.
Capping how many run at once is the fix for that — a Node `--max-old-space-size`
is not. Hitting V8's heap limit aborts the process (SIGABRT), it does not throw
something a route can catch; and the streamed chunks and better-sqlite3's pages
are off-heap, so the flag never sees them anyway. On Fargate each task is a
microVM sized to the task definition, so Node's default heap already derives
from the task's own memory rather than a shared host's.

## Geometry validation runs in-process, not in the database

The fifteen geometry rules run on a worker thread with GEOS compiled to
WebAssembly. **Validation takes no database connection at all** — the database is
still the system of record and `persist-upload.js` still writes geometry through
PostGIS, but nothing checks shapes there any more.

The PostGIS statement that used to do this has been removed, along with any
fallback to it. A fallback would mean the same file getting different answers
depending on how busy the box was, and would push load back onto the database
exactly when capacity got tight. Instead a full queue returns **503
`VALIDATION_BUSY`** with a `Retry-After` — the file was never looked at, so the
frontend says "try again" rather than sending the user to the file-problem page.

`geometry-validate-baseline-layers.test.js` is the rule-by-rule spec and was
written against the old engine — the fixtures are unchanged, it was just pointed
at the new one. The verdicts the old engine gave for the harness's legacy
`example-files/` corpus were replayed until the legacy template was retired;
that corpus, and the reader for it, have gone.

Three things to know before touching this code:

- **The worker takes a file path, not layers.** Cloning parsed layers across the
  thread boundary would cost ~29 MB per upload and leave the synchronous parse on
  the main thread. `filePath` must be threaded from the route through
  `validateGeoPackageLayers`, which throws without one.
- **Each worker holds ~250 MB.** WebAssembly memory grows to the largest file
  that worker has ever seen and is never returned. The pool therefore sizes
  itself from the instance — `VALIDATION_WORKER_COUNT` defaults to 0, meaning
  the lower of `availableParallelism() - 1` and what the task memory can carry —
  so a resized task needs no config change. Pinning a number still works, and
  both budgets still apply to it.
- **Habitat sizes come back with the verdict.** `calculateHabitatSizes` is a pure
  function over measurements the worker already made; there is no sizing query
  any more.

Full detail, including the coordinate-system caveat, is in
[`docs/geometry-validation.md`](docs/geometry-validation.md).

## Tests

Two suites:

- **Unit** (`src/**/*.test.js`, `npm test`) — Drizzle is mocked. No external services. CI-default.
- **Integration** (`integration-tests/**/*.test.js`, `npm run test:integration`) — boots Hapi in-process via `server.inject` against a real Postgres, asserts side-effects (rows, triggers) with a raw `pg.Client`. Requires `docker compose up -d` locally; runs in CI via the `backend-integration-tests` job in `check-pull-request.yml`. See [`docs/integration-tests.md`](docs/integration-tests.md) for full details and the pattern for adding scenarios.

## Code style

- ESM only (`"type": "module"`).
- `import` statements come first — ESLint enforces `import-x/first`. In tests, place imports above `vi.mock()` calls; vitest hoists the mocks.
- **Always attempt to respect default SonarCloud conventions where possible** — write to them in the first draft rather than waiting for the scan to flag them. Code is scanned by SonarCloud (project key in `sonar-project.properties`); after pushing, run `/check-sonar-pr` for PR-scoped issues. Commonly flagged: brace every single-line `if`/`for` body (S121), extract magic numbers to named constants (S109), keep nesting ≤ 3 levels (S134), keep cognitive complexity per function low (S3776), prefer `replaceAll`/template literals over `replace`/concat, and remove dead/commented-out code (S125).
