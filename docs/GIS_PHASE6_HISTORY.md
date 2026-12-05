# Phase 6 property location history

Date: 2026-11-30 (Asia/Manila). Overall implementation **55% -> 56%**
(22 -> 22.5/40); Phase 6 **63% -> 75%** (2.5 -> 3/4). P6.3 saved location
metadata and preview reaches implementation credit. P6.2 and P6.4 remain
partial pending wider navigation, offline field capture and device acceptance.

Selecting a property in `/gis/properties` now reads all pages of its existing
permission-protected `housing-locations/?housing_unit=...` revisions. The panel
labels current and superseded revisions and displays recorded time, source,
collection method, source CRS, accuracy, verification status, verification time
and valid point coordinates. Earlier points are shown as history, never as
current map markers. Rows are deduplicated by ID and checked against the
selected housing unit. The panel reloads after capture, correction or
verification; changing selection aborts the old read. Denial or failure shows
**unavailable**, not an empty or sample history. GIS-disabled and unreadable
current-location views do not request history.

No schema, endpoint, permission, dependency or real record changed. Source and
accuracy metadata describe a saved revision; they do not prove survey accuracy
or official boundary jurisdiction. Full PostGIS/database and physical mobile
acceptance remain outstanding.

Validation: frontend typecheck, 199 tests in 42 files, Prettier, production
build and isolated synthetic Edge property checks at four widths passed after
formatting. Backend Ruff, Django check, migration drift and the available
non-database pytest subset passed: 113 tests, 15 deselected. The new component
test covers paginated current/superseded history and denied reads. The first
typecheck found a test mock typing issue; it was corrected before the passing
check. The existing >500 kB bundle advisory remains.
