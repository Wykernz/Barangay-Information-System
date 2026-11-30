# Phase 5 expected location revision contract

Date: 2026-11-30 (Asia/Manila). Overall implementation **53% -> 54%**
(21 -> 21.5/40); Phase 5 **50% -> 63%** (2 -> 2.5/4). P5.3 version/history/
verification reaches implementation credit because direct and household map
writes now use expected revision IDs under the housing-unit lock, corrections
preserve earlier revisions, and verification serializes against corrections.

Direct `POST /api/v1/housing-locations/` requires `expected_location` as a
current revision UUID or `null` for an unmapped unit. The service checks the
token after locking the housing unit and before inserting. A missing field is
HTTP 400; a stale token is HTTP 409 with no new row or supersession. Existing
household map writes already provide the token and remain compatible. API
clients of the direct route must reload the current revision and send the field.
No schema migration or real data change was made.

Synthetic PostGIS integration assertions cover missing tokens, a successful
initial save and correction, and rejection of a stale correction while
preserving two historic rows. Native PostGIS/GDAL/GEOS and an isolated test
database are not available here, so these assertions remain unexecuted.
The implementation score is separate from native acceptance. Official
boundary/version data, offline records and synchronization remain pending.

Validation: Ruff lint/format, Django check, migration drift and OpenAPI schema
validation passed; available non-database pytest passed **112 tests with 14
deselected**. The first Ruff run identified one long new assertion; it was
formatted before the passing rerun. The generated schema under disabled GIS
configuration cannot validate the native GIS route at runtime.
