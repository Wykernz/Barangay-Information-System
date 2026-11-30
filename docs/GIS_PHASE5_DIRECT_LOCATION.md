# Phase 5 direct location integrity increment

Date: 2026-11-30 (Asia/Manila). Overall implementation remains **53% (21/40)**;
Phase 5 remains **50% (2/4)**. This hardens the existing P5.3 history checkpoint;
native spatial acceptance and the boundary version contract remain pending.

Direct `POST /api/v1/housing-locations/` now applies the same active housing-unit
rule as household map capture. Under the housing-unit lock, the service checks up
to two current revisions before writing. If existing data has more than one
current revision, it returns HTTP 409 and preserves every revision for review.
It does not choose a point or infer which revision is authoritative. This also
protects the household map path because both paths use the same service.

A synthetic PostGIS integration test covers inactive-property rejection and a
legacy two-current-revision conflict with no new row or supersession. It cannot
run here: the host lacks an isolated native GIS test database. No migration,
dependency, frontend behavior or real record changed.

Validation passed: `./scripts/python.cmd -m ruff check backend`, Django `check`,
`makemigrations --check --dry-run`, OpenAPI `spectacular --validate`, and the
available non-database pytest subset (**112 passed, 13 deselected**). The schema
artifact was written under ignored `.local/`. Full PostGIS integration remains
unverified until a safe test database and native libraries are provisioned.
