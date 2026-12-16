-- Delete every project whose uploaded documents are in the legacy Natural
-- England template's shape, which the service no longer reads (BMD-1097).
-- Only test and demonstration projects were ever saved in that shape.
--
-- A project is legacy-shaped when it holds a baseline or post-intervention
-- document (a JSON object, as an upload writes it) that has no `template`
-- record: every BNG Service template upload records its template on both
-- documents. A project with no uploaded documents has neither key, and is
-- left alone, as is every BNG Service template project.
--
-- Each deletion is the sanctioned, audited deletion the
-- projects_reject_unaudited_delete trigger asks for: a DELETE row by a fixed
-- system actor is written to bng.audit_log first, keeping the project
-- document and its version. bng.audit_log has no foreign key to
-- bng.projects, so it survives. The project's other columns (its owner, the
-- last actor, its org and relationship, its timestamps) and its bng.uploads
-- rows are not kept: only test and demonstration projects were ever saved in
-- the legacy shape, so losing them is accepted. The uploads rows are deleted
-- because bng.uploads references bng.projects without a cascade. Its feature
-- rows (bng.baseline_* and bng.post_intervention_*) cascade.
--
-- `-> 'template' IS NULL` is true only when the key is absent. It is written
-- that way, not with the `?` operator, because the JDBC driver Liquibase runs
-- this through reads `?` as a bind parameter.
--
-- Running it where no project is legacy-shaped changes nothing.

ALTER TABLE bng.projects DISABLE TRIGGER projects_reject_unaudited_delete;

WITH legacy AS (
    SELECT id, project, bng_project_version
    FROM bng.projects
    WHERE (
            jsonb_typeof(project -> 'baseline') = 'object'
            AND project -> 'baseline' -> 'template' IS NULL
        )
        OR (
            jsonb_typeof(project -> 'postIntervention') = 'object'
            AND project -> 'postIntervention' -> 'template' IS NULL
        )
    FOR UPDATE
),
audited AS (
    INSERT INTO bng.audit_log (
        project_id,
        project,
        previous_project,
        user_id,
        bng_project_version,
        operation,
        audited_at
    )
    SELECT
        id,
        project,
        project,
        'system:retire-legacy-template',
        bng_project_version,
        'DELETE',
        CURRENT_TIMESTAMP
    FROM legacy
    RETURNING project_id
),
removed_uploads AS (
    DELETE FROM bng.uploads
    WHERE project_id IN (SELECT id FROM legacy)
    RETURNING upload_id
)
DELETE FROM bng.projects
WHERE id IN (SELECT project_id FROM audited);

ALTER TABLE bng.projects ENABLE TRIGGER projects_reject_unaudited_delete;
