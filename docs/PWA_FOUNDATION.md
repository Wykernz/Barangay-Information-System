# Phase 2: installable shell and boundary contract

User authorized Phase 2 on 2026-11-29. Implementation coverage advances from
36% to **44% (17.5/40 credits)**. Phase 2 is **88% (3.5/4)**: the PWA engineering
foundation is implemented/tested; reviewed official boundary data is still absent.
Do not claim official geographic coverage or advance the unresolved data gate.
No Phase 3 field/mobile redesign, offline personal-data store, sync engine,
database migration, or dependency installation is included.

## Install and run locally

The application remains one React frontend and Django backend. Start the backend
as documented in `RUNNING.md`, then build and preview in a second terminal:

```powershell
Set-Location C:\Users\ASUS\Barangay-Information-System\frontend
npm.cmd run typecheck
npx.cmd vite build --configLoader runner
npm.cmd run preview -- --configLoader runner --port 4173
```

Open `http://localhost:4173` (or the provider-authorized localhost hostname).
The preview proxies `/api` to the existing backend at `127.0.0.1:8000`. Use the
same browser hostname consistently for sessions and provider-origin restrictions.
Localhost preview is development verification, not a production server. Real
LAN clients require trusted HTTPS and a production deployment in Phase 10;
ordinary HTTP LAN addresses cannot provide the required secure context.

Supporting browsers expose **Install BIMS** when they offer an installation
prompt. Browser-menu instructions are always available under **Installation and
offline availability**; iOS uses Share / Add to Home Screen. The manifest has
the Payahan BIMS name, root scope/start URL, standalone display, theme colors,
and 192/512 PNG icons rendered from the existing BIMS SVG. This preserves the
current generic branding and does not claim an officially approved barangay seal.
`npm.cmd run dev` does not register a worker, preventing development asset caches.

## Cache and authentication boundary

`frontend/build/pwa.ts` generates `dist/sw.js` after Vite builds. The shell cache
name hashes the worker template and every explicitly included asset's path/content.
Only the following are precached:

- Built application JS/CSS/font/image assets emitted under `assets/`.
- Static `index.html`, `offline.html`, manifest, BIMS branding and install icons.
- The existing public indicative `maps/payahan.geojson` boundary.

The worker never caches runtime responses. API/session/health/profile/photo
requests, private files, map-provider requests, PDF forms, unknown routes,
non-GET requests and assets with query strings are outside the cache strategy.
Install fetches omit credentials. A successful session response is never stored.
The backend's `PrivateApiCacheMiddleware` additionally marks **all `/api/v1/`
responses** `Cache-Control: private, no-store` with `Vary: Cookie`, including
errors and API-served local tiles. This closes ordinary HTTP/proxy caching as
well as service-worker caching; it introduces no new access permission.

Known app navigations use the cached public HTML shell. If that HTML is missing,
the worker returns the static connection fallback. Offline reopening still runs
the existing session gate and cannot sign in or recover database records.
Already rendered session-memory data remains governed by the existing app;
this increment adds no downloaded records or offline authentication policy.

Server reachability checks issue a bounded, uncached request to the session API.
JSON responses 200/401/403 mean reachable, not authenticated/authorized; HTML
fallbacks, errors, timeout and failed connections mean unavailable. Polling occurs
while the page is visible and after online/offline/visibility events; the browser's
`navigator.onLine` flag is not treated as proof of backend availability. No session
response body is read or retained by this probe. Synchronization is explicitly
labeled unavailable until its later phase is implemented.

## Updates and pending work

New workers install in the background and wait normally. The UI announces an
available update and asks staff to finish work, close **all** BIMS tabs/windows
and reopen. There is no forced reload, skipWaiting message, automatic activation
button, or automatic form reset. **Check for app updates** checks availability;
it does not activate a waiting worker. Multiple tabs therefore retain the same
worker while open.

On natural activation, cleanup deletes only caches whose names start with
`bims-shell-`, excluding the newly activated shell. It never opens/deletes
IndexedDB, clears browser storage, or touches differently named pending-record
caches. Future offline record stores must use a separate namespace and approved
policy. The isolated browser test creates synthetic pending cache/IndexedDB
entries, verifies they and an unsaved form survive a waiting update, then checks
retention and old-shell cleanup after natural activation. This does not claim
that the future offline queue has been implemented.

Deployment must serve `/sw.js` and `/manifest.webmanifest` with correct MIME
types and revalidation/no-cache headers, keep the service worker at origin root,
and serve public `index.html` without injecting account-specific data. Existing
API authentication stays on Django. Stale/missing shell assets, blocked workers,
storage quotas and browser eviction are reported or require reconnection; cached
shell availability is not a durable record backup. Changing the deployment base
away from `/` fails the build explicitly.

## Versioned geographic data

`boundary.ts` validates a nonempty GeoJSON FeatureCollection of Polygon and/or
MultiPolygon geometries in EPSG:4326, closed rings and coordinate ranges. It
requires metadata schema version 1, identity/local boundary version, source
agency/date/URL/license, verification state/person/time, and separately named
official/calculated area and calculated perimeter fields. Unknown measurements
remain null. This is structural/provenance checking, not full topology approval,
authoritative point-in-polygon validation or proof of legal verification.

The bundled feature's coordinates and original source/provenance are unchanged.
`local-hdx-extract-v1` is a **local package version**, not an invented agency
release number. Source version, verification personnel/time and all measurements
remain null. The map accepts indicative, unverified, simulated and verified
contracts; verified state requires consistent evidence fields. Static dataset
changes must still be reviewed before deployment. Verified outlines display solid
teal; other outlines remain dashed with explicit status labels. Validated boundary
data triggers fit-to-boundary; selected-property focusing remains available.
Malformed or missing data clears the previous outline and shows boundary
unavailable. Official/purok data is never fabricated or inferred.

Remaining gate: obtain a licensed, reviewed official Payahan boundary and owner/
verification/version details. The current HDX outline stays indicative until then.

## Tests and handoff

Reproduce the isolated desktop browser checks after building:

```powershell
Set-Location C:\Users\ASUS\Barangay-Information-System
node scripts/check_pwa_browser.mjs
# Only when regenerating branding icons:
node scripts/check_pwa_browser.mjs --icons-only
```

The helper uses installed Edge/Chromium (or `BIMS_TEST_BROWSER`), binds a temporary
HTTP server to loopback, supplies synthetic API responses and uses a separate
ignored `.local/pwa-browser-*` profile. It does not sign in to the actual database
or use an existing browser profile. Browser launch required sandbox escalation
on this workstation. Physical Android/iPhone installation, full mobile UX,
trusted LAN HTTPS and production service-worker hosting remain unverified.

Exact check results are in `VALIDATION_PHASE2.md`; progress is tracked in
`IMPLEMENTATION_STATUS.md`. No deployment or GitHub push was performed.

Implementation references: [MDN service-worker lifecycle](https://developer.mozilla.org/en-US/docs/Web/API/Service_Worker_API/Using_Service_Workers),
[Cache.addAll](https://developer.mozilla.org/en-US/docs/Web/API/Cache/addAll),
[Vite plugin API](https://vite.dev/guide/api-plugin).
