# Phase 5 property location summary API

Date: 2026-11-30 (Asia/Manila). Overall completion remains **53% (21/40)**;
Phase 5 remains **50% (2/4)**. P5.2 already has full implementation credit,
while native GIS acceptance and other Phase 5 contracts remain incomplete.

`GET /api/v1/housing-locations/property-summary/` returns counts from one
PostgreSQL statement. It requires both `gis.view_housinglocation` and
`households.view_housingunit`. The response contains total and active physical
housing units; unmapped, mapped, verified, pending, rejected, and review counts;
and mapped/total percent, or `null` for an empty denominator. Each unit is
counted once. A single current verified or unverified revision is mapped; a
single rejected revision is rejected; multiple current revisions or an unknown
status require review. No household or resident information is read.

The one-statement result is internally consistent under PostgreSQL's statement
snapshot. It is separate from the explorer's paginated property and household
reads, so this endpoint does not make the full browser view an atomic report.
It does not calculate vacancy, official boundary coverage, purok, area, or
jurisdiction. The frontend remains unchanged in this increment; adoption in the
display requires reconciliation of separately loaded records and permissions.

A synthetic PostGIS integration test checks a five-property example, the
ambiguous-revision category and both required permissions. The test is written
but cannot run on this host without an isolated native GIS test database. No
migration, dependency, real record or deployment changed.

Validation passed: `.\scripts\python.cmd -m ruff check backend`,
`.\scripts\python.cmd -m ruff format --check backend/gis`, Django `check`,
`makemigrations --check --dry-run`, and OpenAPI `spectacular --validate`.
The available non-database pytest subset passed **112 tests, 14 deselected**.
The first Ruff format check exposed an existing line-wrap issue in the previous
location service increment; it was fixed and the check passed on rerun.
