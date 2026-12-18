# BNG Service template fixtures

Copies of files from bng-metric-harness's curated corpus,
`example-files/service-template/`, as rebuilt for BMD-1083's lineage rules
(DEFRA/bng-metric-harness#196), again when a vertical area habitat's Area
became square metres, and again when it went back to hectares (BMD-1084). The harness's
README there says how each file was made and what the service should do with
it; the harness rebuilds them from recipes, so take a fresh copy from there
rather than editing these.

| File                                                | Harness path          |
| :-------------------------------------------------- | :-------------------- |
| `default-site.gpkg`                                 | `valid/`              |
| `plain-site.gpkg`                                   | `valid/`              |
| `large-site-baseline.gpkg`                          | `valid/`              |
| `degrade-watercourse-advance-not-encroachment.gpkg` | `incomplete/`         |
| `degrade-watercourse-encroachment-no-advance.gpkg`  | `valid/`              |
| `missing-habitat-ref.gpkg`                          | `attribute-problems/` |
| `distinctiveness-out-of-scope.gpkg`                 | `attribute-problems/` |
| `irreplaceable-area-habitat.gpkg`                   | `attribute-problems/` |
| `degrade-advance-missing.gpkg`                      | kept here, see below  |
| `degrade-not-worse.gpkg`                            | kept here, see below  |
| `degrade-watercourse-retained-and-created.gpkg`     | `attribute-problems/` |
| `no-habitats.gpkg`                                  | `empty-layer/`        |
| `lineage-parent-missing.gpkg`                       | `lineage-problems/`   |
| `lineage-parent-unknown.gpkg`                       | `lineage-problems/`   |
| `lineage-parent-geom-mismatch.gpkg`                 | `lineage-problems/`   |
| `lineage-parent-geom-missing.gpkg`                  | `lineage-problems/`   |
| `version-record-missing.gpkg`                       | `version-problems/`   |
| `version-record-duplicated.gpkg`                    | `version-problems/`   |
| `version-unsupported.gpkg`                          | `version-problems/`   |
| `no-area-habitats-baseline-table.gpkg`              | `invalid-schema/`     |
| `wrong-geometry-type-in-area-habitats.gpkg`         | `invalid-schema/`     |

`degrade-advance-missing.gpkg` and `degrade-not-worse.gpkg` were in the
harness's `attribute-problems/` until the service stopped refusing a Created
habitat for how it compares with its parent (BMD-1184), when the harness
dropped them. They are kept here, unchanged, as the default site with HG017,
a hedgerow that gets worse, recorded with no years in advance or in its
baseline condition. The service refuses both again, as
`STAGED_HABITAT_DEGRADE_NOT_VALID`: a hedgerow Created in its own type,
linked to it, with no delay, follows the guide's steps for a habitat that
gets worse.

Since the BNG Service template stopped offering "To be created" as a baseline
type (bng-metric-template#20, BMD-1219), a new hedgerow's or watercourse's
post-intervention row leaves its baseline type, distinctiveness, condition and
encroachment blank, where they were "To be created" and "N/A". The copies
were taken again from the harness for that, and these two were changed by
hand in the same way.
