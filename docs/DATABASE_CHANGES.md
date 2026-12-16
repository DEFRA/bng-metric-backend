# Making Database Changes

## BMD-1060: Invalid imported habitat combinations

No database schema changes or migration are required. Combination validation runs
on the extracted baseline and proposed attributes after standalone reference
validation and before enhancement validation and unit enrichment.

- AC1: an inconsistent area broad habitat/type pair keeps the broad habitat and
  nulls the type, condition, encroachments and timing fields that are present, including the promoted baseline timing metadata.
  Proposed strategic significance is also nulled for Created/Enhanced rows.
- AC2: conditions marked `Not Possible` (or absent for that habitat) in the metric
  reference tables are nulled across areas, trees, hedgerows and watercourses.
- AC3: Created/Enhanced rows with positive advance and delay save both as null.
  The previous whole-file rejection has been removed.
- AC4: missing or blank timing values stay null during extraction, including when
  both are missing. Explicit zero values remain zero where relevant.
- AC5: Retained/Lost rows save advance and delay as null. The original retention
  category identifies Lost area rows even though extraction maps them to Created.

Raw GeoPackage properties are preserved. Existing enrichment calculations are
unchanged; their null timing defaults remain a calculation concern for BMD-1070.
Logging belongs to BMD-1072 and is not introduced here. AC5 follows the updated
Retained/Lost condition and heading.

An end-to-end guide for introducing data model changes — from local development through to production. Covers both Postgres column changes and JSONB field changes.

## Before you start

Understand the two types of change and which path to follow:

| Change type                                                                | Needs a Liquibase changeset?                  | Needs schema reflection?                                   |
| -------------------------------------------------------------------------- | --------------------------------------------- | ---------------------------------------------------------- |
| New/modified **Postgres column** (e.g. adding `updated_at`)                | Yes — new changeset required                  | Yes                                                        |
| New/modified **field inside a JSONB column** (e.g. adding `site.boundary`) | No DDL needed — the column is already `jsonb` | Yes — update test data, then reflect to update Joi schemas |

Both paths converge at the schema reflection step.

## Step 1 — Define the change in Liquibase

### Adding or modifying a Postgres column

Create a **new changelog file** following the naming convention `db.changelog-<version>.xml`. Never modify an applied changeset — Liquibase tracks changesets by checksum and will reject changes to ones already applied.

```xml
<?xml version="1.0" encoding="UTF-8"?>
<databaseChangeLog
    xmlns="http://www.liquibase.org/xml/ns/dbchangelog"
    xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
    xsi:schemaLocation="http://www.liquibase.org/xml/ns/dbchangelog
        http://www.liquibase.org/xml/ns/dbchangelog/dbchangelog-latest.xsd">

    <changeSet id="unique-id" author="bng-team">
        <comment>Describe what this changeset does and why</comment>
        <!-- Your change here -->
    </changeSet>

</databaseChangeLog>
```

Then include it in `changelog/db.changelog.xml` **after** all existing includes:

```xml
<include file="db.changelog-1.1.xml" relativeToChangelogFile="true"/>
```

#### Common operations

**Add a column:**

```xml
<changeSet id="1" author="bng-team">
    <comment>Add updated_at timestamp to projects table</comment>
    <addColumn schemaName="bng" tableName="projects">
        <column name="updated_at" type="timestamptz"/>
    </addColumn>
</changeSet>
```

**Create a table:**

```xml
<changeSet id="2" author="bng-team">
    <comment>Create habitats table</comment>
    <createTable schemaName="bng" tableName="habitats">
        <column name="id" type="uuid">
            <constraints primaryKey="true" nullable="false"/>
        </column>
        <column name="name" type="text">
            <constraints nullable="false"/>
        </column>
        <column name="boundary" type="geometry(Polygon, 27700)"/>
        <column name="details" type="jsonb"/>
    </createTable>
</changeSet>
```

**Create an index:**

```xml
<changeSet id="3" author="bng-team">
    <comment>Add spatial index on habitats boundary</comment>
    <sql>CREATE INDEX idx_habitats_boundary ON bng.habitats USING GIST (boundary);</sql>
</changeSet>
```

#### Best practices

- **One logical change per changeset.** Don't combine unrelated DDL in a single changeset.
- **Prefer Liquibase XML tags** (`<addColumn>`, `<createTable>`, `<createIndex>`) over raw `<sql>` where possible — they support automatic rollback generation. Use `<sql>` for Postgres-specific features like PostGIS indexes or custom types.
- **Use descriptive `<comment>` elements.** Future developers need to understand _why_ a change was made, not just what it does.
- **Include a `<rollback>` for raw SQL** — Liquibase cannot auto-generate rollbacks for `<sql>` tags.
- **Always include `schemaName="bng"`** on table operations. All application tables live in the `bng` schema.

### Adding or modifying a JSONB field

No Liquibase changeset is needed — the column type is already `jsonb`. Instead, update the test data changeset in `changelog/db.changelog-1.0-testdata.xml` to include the new field structure. Because this changeset uses `runOnChange="true"`, Liquibase will re-apply it when the content changes.

For example, to add a `boundary` field to the `site` object:

```xml
<column name="project" value='{"name": "Greenfield Meadow Restoration", "site": {"name": "Greenfield Meadow", "grid_ref": "TQ 123 456", "boundary": {"type": "Polygon", "coordinates": [...]}}, "units": {"habitat": 10.5, "hedgerow": 2.3, "watercourse": 0.8}}'/>
```

This updated test data will be used by the schema reflection step to generate the Joi validation schema.

## Step 2 — Apply the migration locally

Ensure your local Postgres is running:

```sh
docker compose up postgres -d
```

Apply migrations:

```sh
npm run db:update
```

Verify the change was applied:

```sh
npm run db:validate
```

## Step 3 — Run schema reflection

This step updates the Drizzle ORM table definitions and Joi validation schemas to match the current database state. See [SCHEMA_REFLECTION.md](SCHEMA_REFLECTION.md) for full details.

From the `bng-metric-backend/` directory:

```sh
node scripts/reflect-schema.js
```

Review the JSON output, then update the corresponding files:

- **Drizzle schemas** in `src/db/schema/` — add or update the table definition to match any new or changed columns
- **Joi validation schemas** in `src/validation/` — add or update Joi schemas for any JSONB columns whose structure has changed

If using an AI coding agent, point it at [SCHEMA_REFLECTION.md](SCHEMA_REFLECTION.md) which contains the step-by-step instructions and type mapping rules to perform this update automatically.

## Step 4 — Update and run tests

- Update or add unit tests that cover the new data fields
- If the change affects JSONB validation, add test cases for both valid and invalid payloads against the Joi schemas
- If the change adds new routes or modifies existing handlers, ensure integration tests cover the new behaviour

Run the full test suite:

```sh
npm test
```

Ensure all tests pass before proceeding.

## Step 5 — Create a Pull Request

Push your branch and create a PR. The **Check DB Schema** workflow runs automatically on every PR — it spins up a clean Postgres instance, validates the changelog, and applies all migrations from scratch. Your PR should include:

- The new or modified Liquibase changeset(s)
- Updated test data (if JSONB fields changed)
- Updated Drizzle schema file(s) in `src/db/schema/`
- Updated Joi validation file(s) in `src/validation/`
- New or updated tests
- Any application code that uses the new fields

The PR will not pass CI if the changelog is invalid or migrations fail to apply.

## Step 6 — Publish the schema from main

Once the PR is merged to `main`:

1. Go to the repository's **Actions** tab on GitHub
2. Select the **Publish DB Schema** workflow
3. Click **Run workflow** from the `main` branch
4. Optionally provide a version tag (auto-generated if left blank)

This packages the `changelog/` directory and publishes it to the CDP platform. Published changesets are immutable — you cannot overwrite an existing version.

## Step 7 — Apply the migration via CDP Portal

1. Log into the [CDP Portal](https://portal.cdp-int.defra.cloud)
2. Navigate to the changelog application page
3. Select the published schema version
4. Apply it to the **dev** environment first

See the [CDP Platform documentation](https://portal.cdp-int.defra.cloud/apply-changelog) for detailed instructions on applying changelogs.

## Step 8 — Test in the dev environment

After the migration has been applied to dev:

- Verify the application starts and connects to the database
- Test the new or changed functionality end to end
- Check logs for any database errors

## Step 9 — Promote through environments

Once verified in dev, apply the same published schema version to each subsequent environment as needed:

| Environment | When to apply                         |
| ----------- | ------------------------------------- |
| `dev`       | Immediately after publishing (Step 7) |
| `test`      | After verifying in dev                |
| `ext-test`  | Before external testing / UAT         |
| `perf-test` | Before performance testing            |
| `prod`      | After sign-off from all test stages   |

Apply the migration in each environment via the CDP Portal using the same published version. The application deployment and schema migration are independent — ensure the migration is applied **before** deploying application code that depends on the new schema (applies mainly to higher environments).

## Quick reference

```
1. Write changeset (or update JSONB test data)
2. npm run db:update
3. node scripts/reflect-schema.js  →  update Drizzle + Joi files
4. npm test
5. Push branch, create PR  →  CI validates changelog automatically
6. Merge to main
7. GitHub Actions  →  Publish DB Schema workflow
8. CDP Portal  →  apply to dev
9. Test in dev
10. CDP Portal  →  promote to test → ext-test → prod
```

## BMD-1059 release notes: import validation and existing projects

BMD-1059 introduces no database schema changes. Logging imported or created
nulls is deferred to BMD-1072; this change does not collect or persist import
issue events. The logging destination will be decided in that ticket.

Missing, blank or unrecognised watercourse/riparian encroachment no longer means
"no encroachment" or a multiplier of 1. This correction deliberately applies to
existing projects when they are re-enriched, including post-intervention resync
following a baseline edit. Affected features become Incomplete and calculation
warnings identify them. Baseline and post-intervention enrichment clear
previously stored units when an encroachment lookup fails, before recalculating
project totals. Those stale units therefore no longer contribute to totals or
reports. This is a narrow correction for encroachment failures; broader null-unit
and derived-field handling remains BMD-1070.

Deployment does not bulk rewrite stored habitat documents or invent encroachment
values for old records. An absent value cannot safely be migrated to an explicit
"No Encroachment" answer. Before release, assess existing projects with missing or
invalid encroachment and communicate that their recalculated status and units may
change. Correct affected attributes from verified source data before relying on
recalculated totals. Explicit, recognised encroachment values keep their current
calculation behaviour.

## BMD-1070 release notes: incomplete habitat units

No database migration is required: baseline and post-intervention feature units
already allow JSON null. Missing required calculation inputs now save `units:
null` and `status: Incomplete`, including when existing documents are recalculated
after an edit. Previously stored units are cleared before proposed pricing or
when baseline pricing cannot run. Existing documents are not bulk rewritten.

Created and Enhanced habitats require both timing values and valid proposed
strategic significance. Explicit zero timing is valid; null is not zero.
Retained habitats do not use timing or proposed strategic significance, and
baseline calculations do not use these metadata fields. Original Lost area rows
use the Created engine with explicit zero timing: BMD-1060 AC5 declares their
saved null timing irrelevant, rather than missing required input. Watercourse calculations
require explicit encroachment values on the side being priced. Enhanced
watercourses use proposed encroachments, not baseline encroachments.

Document totals continue to sum the available numeric habitat units. Missing
habitat units do not contribute. Changing project-level totals or frontend
rendering is outside this ticket. Import issue logging remains BMD-1072.

## BMD-1233 release notes: upload records

`changelog/db.changelog-1.16.xml` (changeset 42) adds `bng.uploads`, one row for
each upload the backend starts with the CDP Uploader: the upload id, the project,
the upload type, the stage (`baseline` or `post-intervention`), the user, the
organisation (org and relationship id), the bucket, the key prefix and the start
time. `upload_type` says what kind of upload a row is for, so other kinds can be
recorded later; today the only value is `habitat-map` (`habitat-geopackage` until
changeset 43, below). The stage is
required for a habitat map and optional for any other kind (both held by
CHECK constraints). A new kind needs a changeset that widens
`uploads_upload_type_check`. The validate routes refuse a record of any other
type. The file's
full key (`s3_key`) is written when the validate request first reads it, as the
uploader only names the file once it has arrived. Rows are never deleted, and
nothing here adds an expiry rule to the uploader's bucket.

**Run the migration in each environment before deploying the backend that
needs it.** Publish DB Schema from `main`, then apply that version in the CDP
Portal to `dev`, `test`, `ext-test`, `perf-test` and `prod`, each before the
deploy. `REQUIRED_CHANGESET` (`src/db/schema-check.js`) now names changeset 42,
so a backend started without it logs the out-of-date alarm at startup. Without
the table every upload start fails with a 500 and no upload can begin.

The backend now chooses the bucket and the path of every upload
(`CDP_UPLOADER_BUCKET`, `CDP_UPLOADER_S3_PATH`, default `baseline`, where files
already went) and ignores `s3Bucket` and `s3Path` in the request, so the
frontend and the backend can be deployed in either order.

**Check the bucket settings before deploying.** Before this change the bucket
came from the frontend's `CDP_UPLOADER_BUCKET`, and nothing in the backend read
its own. Each environment must set the backend's `CDP_UPLOADER_BUCKET` to the
frontend's value, and the backend's `CDP_UPLOADER_S3_PATH` to the frontend's if
the frontend sets one. Otherwise the backend asks the uploader for the default
`baseline-files` bucket, uploads fail where that bucket does not exist, and
`s3_bucket` records the wrong bucket. Checked in cdp-app-config on 11 December
2026: the backend and the frontend set the same `CDP_UPLOADER_BUCKET` in `dev`,
`test`, `ext-test`, `perf-test` and `prod`, and neither sets
`CDP_UPLOADER_S3_PATH`, so files stay under `baseline/`. A new environment, or a
change to either value, must keep the two services in step. `POST /upload/initiate`
needs `metadata.projectId` and `metadata.uploadType`, which the frontend already
sends, and refuses a project the user cannot open.

The status check and the validate requests answer 404 for an upload with no
record, or whose project the user cannot open; the validate requests also for a
project or stage that is not the upload's. An upload started before the release
has no record, so it is refused as "not found" and the user starts it again
(the recommendation in the story's open point). Each refusal is logged as
`Upload refused - uploadId: …, reason: …`, with no personal data.

## BMD-1233 release notes: upload type `habitat-map`

`changelog/db.changelog-1.17.xml` (changeset 43) renames the `bng.uploads`
upload type `habitat-geopackage` to `habitat-map`. The upload type says what an
upload is for, not the format of its file, so it no longer names GeoPackage.
The changeset rewrites the rows already recorded, and replaces the two CHECK
constraints that name the type: `uploads_upload_type_check` and
`uploads_habitat_geopackage_stage_check`, which becomes
`uploads_habitat_map_stage_check`. Changeset 42 is unchanged, as it has
already run.

**The constraints allow both `habitat-geopackage` and `habitat-map` for now.**
The migration runs before the new backend is deployed, and until then the
older backend still writes `habitat-geopackage`. Its `REQUIRED_CHANGESET` names
changeset 42, so it would not notice a constraint that refused that value:
every upload start would fail with a 500 until the deploy. Allowing both keeps
uploads working throughout.

**Run the migration in each environment before deploying the backend that
needs it.** `REQUIRED_CHANGESET` now names changeset 43. A backend that writes
`habitat-map` against a database without it fails every upload start with a
500, as the old constraint refuses the new value. Between the migration and the
deploy, the older backend refuses, as "not found", an upload recorded before
the migration (its row now says `habitat-map`); after the deploy, the new
backend refuses one the older backend recorded in that window (its row says
`habitat-geopackage`). In both cases the user starts the upload again.

**Follow-up, once the new backend is deployed in every environment:** a later
changeset rewrites any remaining `habitat-geopackage` rows to `habitat-map` and
narrows both constraints to `habitat-map` alone. It must not ship in the same
release as changeset 43.

## BMD-1097 release notes: projects in the legacy template deleted

`changelog/db.changelog-1.18.xml` (changeset 44) deletes every project saved in
the legacy Natural England template's shape, which the backend no longer reads.
Only test and demonstration projects were saved that way. The SQL is in
`changelog/sql/retire-legacy-template-projects.sql`, which
`integration-tests/retire-legacy-template.test.js` runs too.

A project is selected when its stored `project` JSON holds a `baseline` or
`postIntervention` document (a JSON object, as an upload writes it) with no
`template` key; every BNG Service template upload records its template on both
documents. A project with no upload yet has neither key and is kept, as is
every BNG Service template project.

For each selected project the changeset, in one transaction:

- keeps its project document in `bng.audit_log`: an `operation = 'DELETE'` row
  whose `project` and `previous_project` are the deleted JSON, `user_id`
  `system:retire-legacy-template`, and the row's `bng_project_version`.
  `bng.audit_log` has no foreign key to `bng.projects`, so the history stays.
  The project's other columns (`user_id` owner, `last_modified_by`, `org_id`,
  `relationship_id`, `created_at`, `updated_at`) and its `bng.uploads` rows are
  not kept: only test and demonstration projects were saved in the legacy
  shape, so losing them is accepted;
- deletes its `bng.uploads` rows, which reference `bng.projects` without a
  cascade (their only deletion: they are otherwise never deleted);
- deletes the project, with `projects_reject_unaudited_delete` (changeset 35)
  disabled for this statement only and enabled again before the transaction
  ends. Its `bng.baseline_*` and `bng.post_intervention_*` rows cascade.

It cannot be rolled back. The deleted project documents are kept in
`bng.audit_log`.
Run again, or where no project is legacy-shaped, it changes nothing.

**Turn legacy uploads off first.** The changeset deletes the legacy-shaped
projects once; Liquibase does not run it again. Between the migration and the
deploy the older backend still serves requests, and with its
`SERVICE_TEMPLATE_ENABLED` flag off it would still save a legacy file, which
the new backend cannot read. So, in each environment, before running the
migration, check in cdp-app-config that the backend has
`SERVICE_TEMPLATE_ENABLED=true`, and set it (and the frontend's) if not. With
it on, the older backend refuses a legacy file (`LEGACY_TEMPLATE_NOT_ACCEPTED`)
and no legacy project can be saved in that window. After the deploy, this
returns 0 in every environment:

```sql
SELECT count(*) FROM bng.projects
WHERE (jsonb_typeof(project -> 'baseline') = 'object'
       AND project -> 'baseline' -> 'template' IS NULL)
   OR (jsonb_typeof(project -> 'postIntervention') = 'object'
       AND project -> 'postIntervention' -> 'template' IS NULL);
```

**Run the migration before deploying the backend that needs it.**
`REQUIRED_CHANGESET` now names changeset 44. The new backend cannot read a
legacy-shaped project: a baseline edit, a post-intervention edit, the report
or the metric workbook of one would fail or be wrong.
