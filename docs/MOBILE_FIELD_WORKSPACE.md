# Dedicated BIMS mobile field workspace

Date: 2026-12-08. Route: `/field/map`. Frontend only.

## Behavior and navigation

This route renders a dedicated viewport application, outside the administrative
shell. It has a BIMS Field header, authenticated readiness status, compact search
and collapsed filters, Leaflet map, floating GPS/boundary controls, property bottom
sheet, and fixed Map / Properties / Queue / Sync tabs above device safe areas.
It is available at any width; screen size never grants access. The existing field,
GIS and household-map pages link to it. Desktop GIS routes and functions remain.
The menu links back to full property administration and offline preparation.

Map selection and directory selection address physical housing-unit IDs. Search
uses only available references, labels and house numbers. Current property
markers reuse the existing GIS composition and selection renderer. The indicative
boundary is fitted when loaded. OSM is the only eligible online basemap; public
tiles are not added to the offline cache. Tile failure leaves boundary, markers
and coordinate capture intact, with a compact availability notice. Boundary source,
license and validation limits are available in expanded details.

Capture GPS and Set location manually create an unsaved draft. A separate Review
location step displays coordinates, source and accuracy before an explicit save.
Manual point changes clear device accuracy/provenance. Online saving uses the
existing protected location API with expected revision and an operation UUID;
confirmation remains unverified. A 409 blocks further saves and links to the full
property conflict review. No boundary classification or verification is inferred.

Local saving uses the existing PIN-encrypted vault and command constructor. It
reports Saved locally / Pending synchronization / Unverified, never a confirmed
upload. Local online saving requires the selected property in the prepared copy.
Offline prepared records contain property identifiers only: no saved coordinates,
house numbers, property classifications or household relationships are invented.
Supported household links are shown only from authorized online responses.

Queue requires a PIN unlock, reads the encrypted operations and reports only the
actual count. Sync mounts the existing manual synchronization/conflict interface
when authenticated; offline it requires reconnection and sign-in. No background
sync, new retry policy or parallel store is introduced.

## Security and PWA

App session checks still gate authenticated staff; healthcare-only and anonymous
online users cannot enter the general field interface. Unreachable services can
reach only the prepared-copy PIN gate, including a fresh offline `/field/map`
navigation. The existing shell precaches new public JS/CSS chunks automatically;
no private API response or map tile cache was introduced.

`OfflineRecords` now supports a render callback after its existing PIN, expiry,
visibility and stale-callback checks. This avoids another unlock/encryption
implementation. The tested one-shot GPS/manual draft controller was extracted into
`useFieldLocationDraft` and is shared with the prior offline form.

Switching tabs unmounts sensitive screens; returning to offline capture or Queue
requires another unlock. Backgrounding or manually locking removes field records,
PINs, draft coordinates and queue counts from the view. Online state is keyed by
staff owner. Sync tab removal aborts manual uploads as well as existing bounded
retries. A server may have received an aborted explicit request; its encrypted
command stays queued, retaining the UUID/revision for later idempotent review.
An unlock completing after locking cannot restore decrypted sync details.
Vault cryptography, seven-day expiry, screen-lock preparation, PIN attempt limits,
operation format, revisions, upload API and retry limits are preserved.

## Launch and checks

PowerShell, development only; the user's uncommitted Vite proxy configuration is
preserved and excluded from the local implementation commit:

```powershell
Set-Location C:\Users\ASUS\Barangay-Information-System\frontend
$env:BIMS_BACKEND_URL = 'http://127.0.0.1:8001'
npm.cmd run dev -- --configLoader runner
# Open http://127.0.0.1:5173/field/map
npm.cmd run typecheck
npm.cmd test -- --run --configLoader runner --maxWorkers=1
npm.cmd run build -- --configLoader runner
Set-Location ..
node scripts/check_pwa_browser.mjs --mobile-field
node scripts/check_pwa_browser.mjs --properties
node scripts/check_pwa_browser.mjs --responsive
node scripts/check_pwa_browser.mjs --offline-records
node scripts/check_pwa_browser.mjs
```

Phone use still requires the approved trusted HTTPS LAN deployment; localhost is
not a phone deployment and no HTTPS infrastructure is changed here.

## Review artifacts and limits

Actual Chromium screenshots, with synthetic API fixtures and deliberately simulated
geography (no external street tiles in the fixture):

- `.local/mobile-field-360.png`
- `.local/mobile-field-390.png`
- `.local/mobile-field-1440.png`

These are UI evidence, not actual barangay coordinates, live-server uploads or
physical-device acceptance. Native GIS, authoritative geographic validation,
official boundary review, trusted-LAN/device GPS and real Android/iOS acceptance
remain separate. Offline metadata remains limited to the existing projection.
Overall ten-phase completion stays **76% rounded / 76.25% exact (30.5/40)**,
previous 76.25%, change zero. No new acceptance credit is claimed.

## Exact implementation file inventory

Created:

- `frontend/src/features/field/MobileFieldWorkspace.tsx`
- `frontend/src/features/field/mobile-field.css`
- `frontend/src/features/field/MobileFieldWorkspace.test.tsx`
- `frontend/src/pwa/useFieldLocationDraft.ts`
- `scripts/mobile_field_browser_checks.mjs`
- `docs/MOBILE_FIELD_WORKSPACE.md`

Modified:

- `frontend/src/App.tsx`, `frontend/src/App.access.test.tsx`
- `frontend/src/Workspace.tsx`
- `frontend/src/features/field/FieldWorkspace.tsx`
- `frontend/src/features/field/LocationSync.test.tsx`
- `frontend/src/features/gis/PropertyExplorer.tsx`
- `frontend/src/pages/MapPage.tsx`
- `frontend/src/pwa/OfflineRecords.tsx`
- `frontend/src/pwa/PwaStatus.tsx`, `frontend/src/pwa/pwa.css`
- `scripts/check_pwa_browser.mjs`
- `docs/SRS.md`, `docs/ARCHITECTURE.md`, `docs/DECISIONS.md`
- `docs/REQUIREMENTS_TRACEABILITY.md`, `docs/IMPLEMENTATION_STATUS.md`
- `docs/RUNNING.md`

Unrelated and excluded: `frontend/vite.config.ts` (user proxy edits). No backend,
models, migrations, SQL, database configuration or HTTPS infrastructure changes.
No merge or push.

## Executed validation and failures

- npm.cmd run typecheck: passed.
- npm.cmd test -- --run --configLoader runner --maxWorkers=1: **327/327 tests, 58 files**, 97.42s.
- npx.cmd vitest run --configLoader runner --maxWorkers=1 src/features/field/MobileFieldWorkspace.test.tsx: **12/12** passed after the final draft guard and recorded-accuracy presentation.
- npm.cmd run build -- --configLoader runner: passed, including TypeScript and generated public-shell PWA assets. Existing approximately 578 kB entry-chunk warning remains; the mobile field JS is a separate 18.15 kB chunk.
- npx.cmd prettier --check on all changed frontend TSX/CSS and the new browser helper: passed. The unrelated Vite configuration was excluded.
- node --check scripts/check_pwa_browser.mjs and scripts/mobile_field_browser_checks.mjs: passed.
- git diff --check: passed; backend/infra diff is empty.
- All five browser commands above: **passed on the final build**. Mobile checks use the seven specifically requested widths. Existing responsive/GIS/offline checks additionally retain 375/1280px coverage.

Browser assertions cover viewport overflow, primary map/capture visibility,
touch targets, online property selection/search, mocked GPS success/denial and
accuracy, manual point adjustment, four functional tabs, real WebCrypto/IndexedDB
preparation, offline route reopening, encrypted queue persistence and PIN relocking.
Existing modes cover location revision conflicts, bounded retry, expiry, PIN
attempt erasure, revocation, no public-tile caching and private-API cache exclusion.
Component tests add session/health-only/anonymous routing, empty/denied directories,
tile/server failure, stale GPS, manual lock, conflict save blocking, late sync
unlock protection and abort/retention when leaving a manual upload.

Final failures: **none**. During development, the new test fixture initially lacked
a jsdom geolocation property, and a browser assertion had an extra function call.
A browser GPS mock did not survive navigation consistently; explicit per-document
mock installation fixed the fixture. These initial failures were corrected and
rerun; no tests were removed or weakened to claim a pass. The default test/build
configuration bundler has a known sandbox parent-directory restriction, so the
existing runner config loader was used. Chromium ran with permitted local
execution because this environment restricts sandbox browser startup. No live
Debian database, real residents, physical phone GPS or real synchronization result
was invented. No lint or test:e2e npm script is configured; browser acceptance
uses the existing local Chromium harness.

The user Vite proxy file retained SHA256
F6FBEFDE82B855B220AA2B46815AE580A9850C3A1D2752508464BBDA858E61C4
through implementation and is excluded from this commit.

Final field PIN-entry presentation uses neutral connection wording and hides legacy page-anchor navigation; the connected Queue view does not falsely claim server unavailability. The field unlock action is labeled Unlock field copy. Final affected-suite command: `npx.cmd vitest run --configLoader runner --maxWorkers=1 src/features/field/MobileFieldWorkspace.test.tsx src/pwa/OfflineRecords.test.tsx`: **18/18 passed**, 22.96s. The legacy records screen retains its original labels and navigation.
