# Phase 4: property explorer and GIS summaries

Date: 2026-11-30, Asia/Manila. User authorized the next phase after Phase 3.
**Overall implementation: 49% -> 51% (19.5 -> 20.5 / 40 credits).**
**Phase 4: 75% (3/4 checkpoints).** Property browsing is implemented; reviewed
datasets, dedicated spatial reporting contracts and native spatial acceptance
remain incomplete. The source/data gates are not waived.

## Staff behavior

Open **Housing map**, then **Browse physical properties and GIS summary**, or
go to `/gis/properties`. A housing-unit profile also links to its property on
this map. The original `/gis?household=...` map, location entry, house numbering,
directions and household navigation remain available.

The explorer lists physical `HousingUnit` records independently of households.
A property with no current household link remains selectable in the directory;
that does **not** prove physical vacancy (direct housing occupants may exist).
A shared property has one marker and one property count, with its associated
households, independently readable family groups and current resident members.
Resident identities are deduplicated across linked memberships. Health/complaint
data is never requested by the panel. Separate API denials display unavailable,
not zero records or session-only samples.

Search includes property label/reference, house number/address and linked
household labels/references. Filters use stored active status, property type,
location/verification state and household links. Property type is the existing
stored classification, not an inferred building-use or residency classification.
Metrics and the stored-property-type distribution cover all loaded records; filters affect the list/map and do not silently
change the mapping denominator. Hidden selected records are disclosed.

The existing Leaflet basemap renderer is reused through an optional overlay,
preserving its original household behavior. Property markers have 44px targets,
verification colors and selected-marker highlighting/stacking. Low-zoom grouping
uses a 60 projected-pixel grid, expands on click and exposes group records in the
panel. Selected markers are excluded from grouping; grouping stops at zoom 18.
Cluster centers are display/navigation aids, never stored property coordinates.
No jitter, invented house points or automatic correction is applied.

Layer controls retain configured street/satellite/hybrid sources and add
**Boundary only**, so imagery failure does not hide source records or outlines.
Fullscreen has a visible unsupported/failure state. Optional outside-area shading
uses the displayed Polygon/MultiPolygon rings with even-odd drawing, including
holes. It is visual context, not authoritative geofencing or a determination of
barangay jurisdiction. The source remains indicative unless its review is recorded.

**Show my position · view only** requests one browser position only after a click,
centers the map and displays browser-estimated accuracy. It never saves a geotag,
calls a write API, watches position, or classifies a property/resident. Denial,
timeout, unsupported browsers and invalid results leave manual browsing available.
This is not the later GPS capture workflow and does not advance its checkpoint.

## Existing protected data contracts

No backend schema, endpoint, permission or dependency was added in this phase.

| Source | Use |
|---|---|
| `GET /api/v1/gis/config/` | Existing GIS enablement and provider configuration |
| `GET /api/v1/housing-units/` (all pages) | All accessible physical properties, including units with no household links |
| `GET /api/v1/gis/households/` (all pages) | Server-effective household-to-property links and conflict flags |
| `GET /api/v1/housing-locations/` (all pages, only when GIS enabled) | Current point revisions by protected property foreign key; superseded revisions are ignored |
| `GET /api/v1/families/?household=...` | Selected property's family groups, including explicit archived state |
| `GET /api/v1/household-memberships/?household=...` | Inclusive effective-dated current household members, as of Asia/Manila date |
| `GET /api/v1/residents/{id}/` | Minimal displayed names/references through the existing separately authorized resident API |

The bounded `housing-locations/geojson/` projection is deliberately not used for
complete counts: its existing 1000-feature cap would otherwise risk truncation.
Paginated location reads may include history; Phase 5 should provide efficient
current-property marker/detail/aggregate contracts and a consistent snapshot.
Current joins are a loaded client view and show their load time, not an atomic
report across endpoint/page changes. There is no claim of large-dataset performance.

Location states and definitions:

- **Unknown:** GIS storage disabled or location read failed/denied. All location
  coverage/verification totals and completion remain unavailable, even if the
  property directory is empty. Household points are not used as a substitute.
- **Unmapped:** complete location read, no current revision for that property.
- **Mapped:** exactly one current valid Point, with unverified/verified stored
  state. Latitude/longitude must be finite and in range.
- **Rejected:** current rejected revision, no marker; counted separately.
- **Conflict/invalid:** multiple current revisions or unusable geometry/status,
  no marker; counted as requiring review. No arbitrary revision is chosen.

Mapping completion is mapped properties / all loaded properties; an empty
denominator has no percentage. Verified status refers to a stored location
verification flag, not approval of the boundary, survey precision or legal facts.
Households are distinct linked IDs across all property records; active properties
are reported separately. Family/member reads are scoped to the selected property
and are not presented as complete barangay-level statistics.

## Files and validation

Created property source/composition and layer modules, explorer/details components,
styles and tests under `frontend/src/features/gis/`. Updated `GeographicMap.tsx`
with optional map-ready/overlay hooks, route/navigation links in `Workspace.tsx`,
`MapPage.tsx` and housing profiles, plus the health-only route-access test.
Added `scripts/property_browser_fixtures.mjs` and `--properties` mode to the
existing isolated browser helper. Fixtures are explicitly simulated and never
served by the actual BIMS application or substituted for failed API responses.
No dependencies installed, migrations applied or real records changed.

| Executed command | Result |
|---|---|
| `npm.cmd run typecheck` in `frontend` | Passed |
| `npx.cmd vitest run --configLoader runner --maxWorkers=1` | 41 files / 193 tests passed |
| `npm.cmd run format:check` | Passed |
| `npx.cmd prettier --check ../scripts/check_pwa_browser.mjs ../scripts/property_browser_fixtures.mjs` | Passed after formatting the fixture module initially flagged by the check |
| `npx.cmd vite build --configLoader runner` | Passed; existing >500 kB bundle advisory remains |
| `node scripts/check_pwa_browser.mjs --properties` | Passed at 320/390/768/1280px: distinct/shared/unlinked counts, grouping, mask, boundary fit after animation, real marker selection, associated protected-detail reads, classification filters, one-shot/denied position; zero record-write requests |
| `node scripts/check_pwa_browser.mjs --responsive` | Passed: existing responsive route/form/navigation regression |
| `node scripts/check_pwa_browser.mjs` | Passed: existing install/cache/update/offline safety regression |
| `.\scripts\python.cmd -m ruff check backend` | Passed |
| `.\scripts\python.cmd scripts/test_backend.py -q -m 'not django_db' --ignore=common/tests.py --ignore=audit/tests.py --basetemp=../.local/pytest-gis-phase4` | 112 passed, 11 deselected; isolated test-DB dependent classes excluded |
| `.\scripts\python.cmd scripts/dev.py check` | Passed |
| `.\scripts\python.cmd scripts/dev.py makemigrations --check --dry-run` | No changes detected |
| `.\scripts\python.cmd scripts/check_migration_history.py` | Passed |
| `.\scripts\python.cmd scripts/dev.py spectacular --validate --file <temporary schema path>` | Passed |
| `check_family_api.py`, `check_resident_api.py`, `check_staff_roles.py`, `check_house_number.py`, `check_resident_profiles.py`, each through `.\scripts\python.cmd scripts/...` | All five passed; synthetic writes rolled back and profile photo storage temporary |
| `git diff --check` | Passed, including staged review before commit |

Browser checks use isolated hidden desktop Edge and synthetic API responses,
requiring sandbox escalation on this workstation. The 390px screenshot is kept
under ignored `.local/phase4-properties-390.png`; the map/shading view is in
`.local/phase4-map-390.png`, not committed. Fullscreen unavailability is also
exercised explicitly in the isolated browser. Initial component
validation caught an adjacent JSX paragraph while adding the load timestamp;
it was fixed before the passing checks. No validation or permissions were weakened.

## Remaining gates and run instructions

Purok/road/building-footprint and reviewed official-boundary datasets remain
unavailable. Area/perimeter fields remain unknown rather than fabricated.
Outside/near-boundary and purok-based statistics require reviewed source data,
authoritative spatial validation and disclosure definitions. Native GDAL/PostGIS,
dedicated scalable snapshot/marker/aggregate APIs and spatial integration tests
remain Phase 5 work. Physical-device, screen-reader and production HTTPS/backup
acceptance are not established by headless desktop tests. Full PostgreSQL pytest
still requires an appropriately provisioned isolated test database. General
ESLint/Playwright scripts, offline records/sync and GPS capture remain incomplete.

Use `RUNNING.md` and `PWA_FOUNDATION.md` to start the existing backend and build/
preview the frontend. After building:

```powershell
Set-Location C:\Users\ASUS\Barangay-Information-System
node scripts/check_pwa_browser.mjs --properties
node scripts/check_pwa_browser.mjs --responsive
node scripts/check_pwa_browser.mjs
```

No deployment or GitHub push was performed. API data is not added to PWA caches.
Rendering reference: [Leaflet 1.9.4 API](https://leafletjs.com/reference-1.9.4.html).
