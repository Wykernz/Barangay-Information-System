## GIS workspace redesign (2026-12-08)

The Housing map sidebar entry opens the redesigned property workspace at
`/gis/properties`. Existing `/gis?household=...` links retain house-number,
assignment, directions, hazard and household-location functions.

The four compact cards describe all loaded authorized properties: total,
current recorded locations, no current recorded location, and recorded-location
coverage. Filters affect the directory and markers, not these denominators.
A recorded location may be rejected, invalid or conflicting; it is not necessarily
usable or verified. The separate server usable-location aggregate and recorded
registry breakdown remain under expandable coverage reports. No data is invented
when an API is denied or unavailable.

Desktop uses one directory/map/details workspace. At intermediate widths details
move below; mobile presents the map first. Directory references, location and
verification states are explicit. Selected details retain protected household,
family, current-member and location-history requests. View Property and authorized
Record Location/Update Location actions precede long metadata. Staff verification
remains distinct from geographic validation. GPS view-only and capture operations,
manual coordinate preview, revision checks and explicit saving are unchanged.

The map has a compact toolbar, expandable display options, a color-key legend,
fit-to-barangay and GPS controls. Only OpenStreetMap online tiles are eligible;
OSM attribution and indicative boundary labeling remain visible. Missing location
services have concise staff messages; detailed limits remain available.

The prepared offline capture form has property selection, GPS/manual coordinate
review and PIN-protected encrypted saving as numbered steps. Guidance and the
coordinate-grid fallback are expandable. The fallback opens when the geographic
map is closed. No vault, authentication, expiry, revision, upload or retry logic
changed. Saving locally does not claim a successful upload or verification.
The field landing page links to the dedicated sync route and puts its embedded
queue review behind an expandable section.

Screenshots are actual Chromium captures with synthetic API fixtures. The desktop
fixture has a deliberately simulated square boundary and no external tiles;
it is not geographic or live-server acceptance evidence.

- Desktop: `.local/gis-desktop-1280.png`
- Mobile map: `.local/phase4-map-390.png`
- Mobile full field capture: `.local/gis-mobile-field-workspace-390.png`
- Mobile geographic capture: `.local/gis-mobile-geotagging-390.png`

Completion remains **76% rounded (76.25%, 30.5/40), change 0 percentage points**
against the ten-phase offline-first scope. This is a frontend design increment,
not additional native GIS, official boundary, real-device, privacy or production
acceptance. Backend source, migrations, SQL and database configuration are untouched.
No merge or push is authorized.

## Executed validation

From frontend:

- npm.cmd run typecheck: passed.
- npm.cmd test -- --run --configLoader runner --maxWorkers=1: 309 tests / 57 files passed, 80.77 seconds.
- npm.cmd run build -- --configLoader runner: passed (includes TypeScript); existing 575 kB entry-chunk advisory remains.
- npx.cmd prettier --check on all changed frontend TSX/CSS files: passed.

The default npm.cmd test -- --run failed before tests because sandbox esbuild
configuration bundling could not read the parent directory. The established
runner loader works. Initial wording/accessible-label regressions were corrected.
One later parallel run hit an unrelated resident form timing failure; the final
single-worker full suite passes. No unrelated resident source/test was changed.
The initial sandbox browser timed out at Page.enable; local elevated synthetic
browser execution was permitted. A stale Fit boundary selector was updated.

Browser commands from repository root (synthetic fixtures, local isolated storage):

- node scripts/check_pwa_browser.mjs --properties
- node scripts/check_pwa_browser.mjs --responsive
- node scripts/check_pwa_browser.mjs --offline-records
- node scripts/check_pwa_browser.mjs

Property and responsive modes cover 320/375/390/768/1024/1280/1440px. The property
mode additionally checks that the desktop directory and details flank a wider map.
Offline mode exercises cached geographic resources, zoom/pan/manual/GPS drafts,
resource failure/recovery, session lock, encrypted queue, expected revisions,
conflict/retry, PIN erasure, expiry and revocation. Default mode covers PWA install,
update, private-API cache exclusion and offline reopening. All four final modes
passed on the final build; this remains synthetic browser evidence, not live native
PostGIS or physical phone GPS/synchronization acceptance. No npm lint or test:e2e
script exists; the existing Chromium harness supplies browser checks.
