# GIS interface finalization — 2026-12-08

Frontend-only increment on `feature/gis-interface-finalization`, based on clean
`48f998d` on `feature/geographic-validation`. The base includes the accepted local
offline geographic renderer. No backend files, migration, SQL, native environment,
database configuration or operational data were changed. No merge or push performed.

## Result

- Both existing map pages use only the configured OpenStreetMap street source.
  The shared Leaflet renderer rejects alternative sources even if legacy backend
  configuration advertises them. Going offline removes the tile layer; reconnecting
  restores it. Property Explorer has a street visibility checkbox for boundary-only
  use. No public tiles are prefetched or cached.
- Removed the ArcGIS hybrid renderer, its tests/type shim and the now-unused
  `esri-leaflet` dependency (including three transitive packages). Legacy API types
  remain compatible with the existing backend; no ArcGIS key is needed by the UI.
- The GIS heading identifies Barangay Payahan and reports browser connectivity
  separately from server reachability. Existing successful refresh timestamps use
  Asia/Manila. Six primary metrics cover properties, recorded locations, missing
  locations, usable verified/unverified locations and recorded-location coverage.
  Additional mapping counts and registry breakdown are expandable to keep the map
  prominent. The directory, clustering, selection, recorded-purok filters, registry
  links, protected relationship reads, history and correction workflow remain.
- Recorded coverage is properties with at least one current recorded location /
  all loaded properties, rounded to a whole percent. Rejected, conflicting and
  invalid revisions still constitute recorded data, counted once per property;
  they remain excluded from usable mapped markers and verified/unverified counts.
  Zero denominator or unavailable location reads produce unavailable coverage.
  Server mapping coverage retains its separate existing definition and label.
- Selected properties show their stored classification, current revision's method,
  recorded time and staff verification. Recorded-by and household-head search are
  explicitly unavailable from the current authorized API projection.
- A reusable presentation component supports INSIDE, OUTSIDE, UNCERTAIN and UNKNOWN.
  Current screens use unavailable/pending because no authoritative validation API
  is connected. No frontend geofence, residency decision or validation success is
  inferred from the indicative boundary or GPS circle.
- Field navigation prioritizes Records, Geotagging and Synchronization. Unlocked
  offline capture shows the selected prepared property, method, pending validation
  and existing coordinate/GPS/map review. Prepared snapshots do not contain a
  property-to-household relationship projection; the UI explains that limitation.
  Queueing remains an explicit PIN-protected action. No encryption, expiry, lock,
  purge, operation UUID or expected-revision contract changed.
- Synchronization distinguishes saved locally/pending, active review/upload,
  conflict, confirmed upload, authentication required and permission denied.
  Failed and conflicting commands remain queued. Retry/discard and bounded
  foreground retry retain their existing server-confirmed behavior.
- Scoped responsive styles provide touch targets and visible keyboard focus.
  Existing service worker, manifest, API clients and staff authentication are reused.

## Validation and artifacts

Only synthetic fixtures were used. Browser scripts launch an isolated local Edge
profile and serve synthetic authorized API responses. They do not connect to the
development database or establish actual Android/iOS, PostGIS or production approval.

Commands run from `frontend` unless otherwise stated:

```powershell
npm.cmd run typecheck
npm.cmd test -- --run
npm.cmd run build
npm.cmd run format:check
# From the repository root:
node scripts/check_pwa_browser.mjs --properties
node scripts/check_pwa_browser.mjs --responsive
node scripts/check_pwa_browser.mjs --offline-records
node scripts/check_pwa_browser.mjs
node --check scripts/check_pwa_browser.mjs
node --check scripts/offline_geographic_browser_checks.mjs
git diff --check
```

Final results are recorded in IMPLEMENTATION_STATUS.md. Initial sandbox Vitest
startup failed before tests because esbuild could not read its configuration's
parent directories. Authorized broader-execution reruns passed. This startup
failure is not reported as a failing test case. The production build retains its
existing >500 kB main chunk advisory. No ESLint/lint or test:e2e package scripts
exist; the repository's custom browser checks supply synthetic browser acceptance.
Backend tests were not rerun: backend files and behavior were outside this scope.

Synthetic browser evidence covers 320, 375, 390, 768, 1024, 1280 and 1440px on
property maps, authenticated staff routes and offline geographic capture. Checks
include overflow, navigation/Escape/focus, marker grouping and selection, geographic
resource failure/recovery, offline GPS/manual drafts, no automatic saves, encrypted
queue persistence across reopening, expected revision/UUID preservation, bounded
retry, conflict comparison/discard, PIN lock/erasure, expiry/revocation, shell
installation and exclusion of private API responses from service worker caches.

Local screenshots (ignored acceptance artifacts, synthetic data only):

- [Desktop GIS](../.local/gis-desktop-1280.png)
- [Mobile offline geotagging](../.local/gis-mobile-geotagging-390.png)
- [Mobile property interface](../.local/phase4-properties-390.png)

The desktop fixture uses a deliberately simulated square boundary and no external
tiles. These screenshots are UI evidence, not official geographic evidence.

## Remaining acceptance and integration

Authoritative geographic validation endpoints, reviewed official boundaries,
native GIS runtime acceptance, permission-owner review, actual LAN HTTPS/device
GPS behavior and physical Android/iOS installed-PWA acceptance remain pending.
No recorded-by or household-head endpoint or offline relationship projection was
invented. Online database writes were tested with server fixtures, not a live
native GIS deployment. No unsupported background synchronization was introduced.

Weighted completion remains **76.25% (30.5/40), change 0 percentage points**.
These refinements do not satisfy an additional weighted native/physical acceptance
gate and do not imply production readiness. See the status tracker for gate scope.

## File inventory

| Change | File |
|---|---|
| Modified | `docs/ARCHITECTURE.md` |
| Modified | `docs/DECISIONS.md` |
| Added | `docs/GIS_INTERFACE_FINALIZATION.md` |
| Modified | `docs/GIS.md` |
| Modified | `docs/IMPLEMENTATION_STATUS.md` |
| Modified | `docs/REQUIREMENTS_TRACEABILITY.md` |
| Modified | `docs/RUNNING.md` |
| Modified | `frontend/package-lock.json` |
| Modified | `frontend/package.json` |
| Modified | `frontend/src/features/field/FieldWorkspace.tsx` |
| Modified | `frontend/src/features/field/LocationSync.test.tsx` |
| Removed | `frontend/src/features/gis/esri.d.ts` |
| Removed | `frontend/src/features/gis/EsriHybrid.test.ts` |
| Removed | `frontend/src/features/gis/EsriHybrid.ts` |
| Modified | `frontend/src/features/gis/GeographicMap.test.tsx` |
| Modified | `frontend/src/features/gis/GeographicMap.tsx` |
| Added | `frontend/src/features/gis/GeographicValidationStatus.test.tsx` |
| Added | `frontend/src/features/gis/GeographicValidationStatus.tsx` |
| Modified | `frontend/src/features/gis/navigation.test.tsx` |
| Modified | `frontend/src/features/gis/properties.css` |
| Modified | `frontend/src/features/gis/properties.test.ts` |
| Modified | `frontend/src/features/gis/properties.ts` |
| Modified | `frontend/src/features/gis/PropertyExplorer.test.tsx` |
| Modified | `frontend/src/features/gis/PropertyExplorer.tsx` |
| Modified | `frontend/src/pages/MapPage.tsx` |
| Modified | `frontend/src/pwa/OfflineRecords.tsx` |
| Modified | `frontend/src/pwa/pwa.css` |
| Modified | `scripts/check_pwa_browser.mjs` |
| Modified | `scripts/offline_geographic_browser_checks.mjs` |

## 2026-12-11 - GIS functional acceptance

The subsequent Ash & Pencil GIS refinement uses neutral surfaces,
graphite typography, restrained borders and functional status colors.

The desktop property explorer prioritizes the map and property
directory, collapses secondary filters and avoids reserving an
empty details column when no property is selected.

Location capture presents GPS/manual input, review and explicit
save actions. The mobile interface prioritizes Review location
after capture and retains accessible map interaction.

Pending synchronization uses amber presentation. Successful
database uploads use green presentation. Geographic permission
restrictions use neutral presentation rather than failure styling.
Actual errors and revision conflicts retain error feedback.

The changes preserve explicit capture authorization, location
revision checks, offline encryption and staff verification rules.

Latest regression: 442 frontend tests, 535 backend tests and
all five browser acceptance modes passed. Physical phone visual
acceptance was operator-confirmed.

See [GIS final acceptance](GIS_FINAL_ACCEPTANCE_2026-12-11.md)
for current evidence and remaining limitations. Earlier results
in this document are retained as historical records.
