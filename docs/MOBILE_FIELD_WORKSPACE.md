# Dedicated BIMS mobile field workspace

Implementation: 2026-12-08. Validation closure: 2026-12-09. Route: `/field/map`. Frontend only.

The user committed the implementation as `2e29d5b` and subsequently merged the
separate backend work as `ac4f1b7`. Frontend and browser scripts are unchanged by
that merge. The user subsequently merged PR #13 as `03d8a33` and checked out
`Main`. This handoff uses local branch `docs/mobile-field-validation-20261209`;
this agent makes no commit on Main and performs no merge or push.
This continuation preserves that history and changes only this
handoff and `IMPLEMENTATION_STATUS.md`; it does not duplicate the source commit.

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
preserved without content edits by this agent (the user included it in commit 2e29d5b):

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
- npm.cmd test -- --run --configLoader runner --maxWorkers=1: **329/329 tests, 58 files**, 153.54s; includes 14 mobile and six legacy offline-record tests. No skips.
- npm.cmd run build -- --configLoader runner: passed, including TypeScript and generated public-shell assets. Existing entry-chunk advisory remains (577.85 kB); mobile field JS is a separate lazy-loaded 18.25 kB chunk.
- npx.cmd prettier --check on all changed frontend TSX/CSS and the new browser helper: passed; user Vite configuration excluded.
- node --check scripts/check_pwa_browser.mjs and scripts/mobile_field_browser_checks.mjs: passed.
- git diff --check: passed before handoff edits; repeated for the documentation commit.
- All five browser commands listed above: **passed on 2026-12-09**, against the built frontend. Dedicated mobile checks cover 320/360/390/412/768/1024/1440px. Existing GIS/responsive/offline checks also retain 375/1280px coverage.

Browser assertions cover viewport overflow, primary map/action visibility, touch
targets, property selection/search, mocked GPS success/denial/accuracy, manual pin
adjustment, four functional tabs, real encrypted preparation, offline opening,
queue persistence and PIN relocking. Existing modes cover conflicts, bounded
retry, expiry, PIN erasure, revocation, no public-tile caching and private-API cache
exclusion. Component tests cover staff/health-only/anonymous routing, empty/denied
directories, tile/server failure, stale GPS, manual lock, property-specific conflict
blocking, editable GPS review, late sync-unlock protection and upload cancellation.
Conflicts stay with their property until a refreshed workspace is loaded; they do
not disable unrelated properties. Source/coordinate edits remain visible and
require explicit rereview. Recorded API accuracy is distinct from draft accuracy.
The field PIN gate uses neutral connection wording and Unlock field copy; it does
not claim the server is unavailable merely because Queue requires a PIN.

Final failures: **none**. Initial fixture failures (undefined jsdom geolocation,
a malformed browser assertion and GPS mock installation across navigation) were
corrected and rerun. One restricted full run had **328 passes / 1 failure** in the
existing resident-form Database record wait. The complete permitted local rerun
passed all 329 without modifying that unrelated source/test, skipping tests or
weakening assertions. The established runner loader avoids the known default
config-bundler parent-directory restriction. Browser checks used permitted local
Chromium execution. No lint or test:e2e npm script exists; the existing Chromium
harness provides browser acceptance.

Native GIS regression and migration compatibility evidence belongs to the separate
backend work documented in GIS_NATIVE_ACCEPTANCE.md. This frontend verification
neither reruns nor replaces it and does not claim live database writes, physical
phone GPS, real synchronization, official boundaries or production acceptance.

The user Vite proxy file retained LF-normalized SHA256
F6FBEFDE82B855B220AA2B46815AE580A9850C3A1D2752508464BBDA858E61C4.
It is already included in the user's 2e29d5b commit and is not changed here.
Git normalized Windows line endings during the user's checkout; the filtered Git
blob remains `6c94f681d26dc907625b780f46e9388d516a2e07` in both 2e29d5b and HEAD.

## 2026-12-11 - GIS functional acceptance

Mobile fieldwork now uses Ash & Pencil styling, improved capture
action hierarchy, readable synchronization cards and clearer
distinctions between local saves and confirmed database uploads.

The four existing destinations remain Map, Properties, Queue and Sync.
Offline preparation and synchronization continue to use the existing
encrypted vault and explicit foreground upload workflow.

The offline PIN autocomplete hint was changed to new-password.
This is advisory and does not guarantee that browser password
managers will suppress credential prompts.

The physical Android demonstration confirmed one queued location
upload with zero reported revision conflicts. Subsequent read-only
PostGIS inspection confirmed persistence and revision history.

Operator-confirmed visual acceptance covered eight checks:
GPS/manual controls, GPS review visibility, manual review visibility,
map usability, expandable details, synchronization styling,
neutral permission notices and unobstructed bottom navigation.

Latest automated mobile browser acceptance passed at
320/360/390/412/768/1024/1440px. These browser tests use synthetic APIs.

Actual disconnected capture and reopening on a physical phone,
iOS acceptance and production deployment remain outstanding.

See [GIS final acceptance](GIS_FINAL_ACCEPTANCE_2026-12-11.md).
