# Phase 5 current location API increment

Date: 2026-11-30 (Asia/Manila). Overall progress 51% -> 53% (20.5 -> 21/40); Phase 5 38% -> 50% (1.5 -> 2/4).

`GET /api/v1/housing-locations/current/` returns paginated current HousingLocation revisions under the existing strict model read permission. Existing history and revision correction APIs remain. The property explorer now uses this endpoint; it does not use the capped GeoJSON projection or download superseded revisions. The server still filters by permitted model access, and the browser still treats a failed read as unknown coverage.

No schema or migration change. Current pages are read serially by the explorer and are not an atomic snapshot. Native GDAL/PostGIS integration and full database pytest remain unverified on this host. The integration test added to `gis/test_household_map.py` checks latest revision selection and denied read permission when an isolated GIS test database is available.

Validation: Ruff, Django check, migration check, OpenAPI schema validation, 193 frontend tests, typecheck and 112 non-database backend tests passed. The first schema command targeted a nonexistent `.local` output directory and failed; rerunning with a valid output path passed. Browser validation and build results are recorded below after completion.
Production build and formatting passed; isolated synthetic Edge property explorer checks passed at 320/390/768/1280px. The existing bundle size advisory remains. No real resident data was used.
