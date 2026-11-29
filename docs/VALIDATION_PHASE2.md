# Phase 2 validation handoff — 2026-11-29

Scope: PWA/boundary foundation, authorized by the user's next-phase instruction.
Progress: **36% -> 44% overall (14.5 -> 17.5 / 40 credits)**; **Phase 2 88%**.
Official data review stays pending. The engineering foundation is implemented;
physical-device installation and production hosting are not claimed complete.

## Changes

- Created `frontend/src/pwa/`: production-only worker registration, conservative
  update notices, install prompt/guidance, real backend-connection probe, responsive
  status UI, allowlisted worker template and safety tests.
- Created `frontend/build/pwa.ts`: content-versioned worker generation from
  explicitly approved static shell assets. No runtime cache, skipWaiting,
  automated reload, IndexedDB store or storage wipe.
- Created manifest, static offline fallback, PNG install icons from the existing
  SVG; updated HTML metadata, main composition, Vite build/preview and package
  scripts. No dependencies installed and no lockfile dependency changes.
- Added versioned boundary metadata/parser/tests, updated map legend/status and
  automatic fit, and adapted map tests to the real public boundary contract.
  Existing coordinate geometry and source provenance are preserved; measurements
  and official verification remain unknown.
- Added typed backend API cache-policy middleware and 19 tests covering records,
  sessions/health/GIS, success/error responses, and public static-policy isolation.
  Family API smoke also asserts the actual response's no-store policy.
- Added `scripts/check_pwa_browser.mjs`, an isolated Edge/Chromium test helper and
  reproducible icon renderer; updated decisions, requirements, run instructions,
  current scope notes and completion tracker. No database migrations or production
  deployment; local test profiles/artifacts remain under ignored `.local/`.

## Executed checks

| Command | Result |
|---|---|
| `npm.cmd run typecheck` in `frontend` | Passed |
| `npx.cmd vitest run --configLoader runner --maxWorkers=1` | Final pass: 35 files / 166 tests, including worker/cache exclusions, registration/update notices, server-response validation, boundary schema/geometry/provenance, automatic fit/unavailable states and existing workflows |
| `npx.cmd vite build --configLoader runner` | Passed; generates content-versioned `dist/sw.js`; existing >500 kB chunk advisory remains |
| `npm.cmd run format:check` | Passed after formatting a new test initially flagged by the check |
| `npx.cmd prettier --check build/pwa.ts public/manifest.webmanifest public/offline.html ../scripts/check_pwa_browser.mjs` | Passed for files outside the existing format script |
| `node scripts/check_pwa_browser.mjs --icons-only` | Passed: existing SVG rendered to 192/512 PNG; isolated hidden desktop Edge, no new emblem |
| `node scripts/check_pwa_browser.mjs` | Passed, including final production build: browser manifest/installability has no errors; worker installed; API responses absent from caches; update waits without resetting an unsaved input; synthetic cache and IndexedDB operations retained; natural activation cleans only old shell caches; offline deep link opens shell with staff session blocked; missing cached HTML returns static fallback |
| `.\scripts\python.cmd -m ruff check backend` | Passed |
| `.\scripts\python.cmd scripts/test_backend.py -q -m 'not django_db' --ignore=common/tests.py --ignore=audit/tests.py --basetemp=../.local/pytest-pwa-phase2-cache` | Passed: 112 tests, 11 deselected; isolated PostgreSQL-dependent classes excluded explicitly |
| `.\scripts\python.cmd scripts/check_family_api.py` | Passed, synthetic writes rolled back |
| `.\scripts\python.cmd scripts/check_resident_api.py` | Passed, synthetic writes rolled back |
| `.\scripts\python.cmd scripts/check_staff_roles.py` | Passed, synthetic writes rolled back |
| `.\scripts\python.cmd scripts/check_house_number.py` | Passed, synthetic writes rolled back |
| `.\scripts\python.cmd scripts/check_resident_profiles.py` | Passed, synthetic writes rolled back and temporary private photo storage used |
| `.\scripts\python.cmd scripts/check_migration_history.py` | Passed: applied history matches checkout |
| `.\scripts\python.cmd scripts/dev.py check` | Passed |
| `.\scripts\python.cmd scripts/dev.py makemigrations --check --dry-run` | Passed: no model changes |
| `.\scripts\python.cmd scripts/dev.py spectacular --validate --file <temporary schema path>` | Passed |
| `git diff --check` | Passed; staged check also performed before commit |

Browser launch inside the restricted sandbox stalled; the authorized isolated
browser run with escalation passed. The test uses loopback hosting, synthetic
API responses and a separate ignored profile; it does not access real staff data
or the user's normal browser profile. The icon renderer and browser test terminate
their helper process; no system/browser security configuration is changed.

Two additional map integration tests exercise automatic fitting/status and the
invalid-boundary unavailable state. The first new test exposed Vite's transformation
of a file URL inside the jsdom fixture; resolving its public-data path directly
corrected the fixture. Both integration checks pass (12 navigation tests total).
No runtime validation was weakened to make a fixture pass.

## Remaining gates and limitations

- P2.3: no licensed officially reviewed Payahan boundary, verified owner/person/
  timestamp or official measurements were supplied. The HDX outline remains
  indicative. Structural metadata validation is not GIS/legal approval.
- Full database pytest remains unavailable because the local application role
  cannot create the isolated test database. No test was pointed at the
  operational database to bypass this. Live smoke writes are transactional and
  synthetic. Native GDAL/PostGIS remains unavailable on this workstation.
- Physical Android/iPhone install/update behavior, keyboard/screen-reader review,
  production service-worker MIME/cache headers, trusted HTTPS LAN deployment and
  backup/restore acceptance are still outstanding. Desktop headless Chromium
  installability is not a substitute for those checks.
- General ESLint and Playwright/e2e scripts are still absent. The explicit PWA
  browser helper adds focused coverage without claiming a general e2e suite.
- Offline resident downloads/access, survey persistence, device-loss/key policy,
  GPS/geofencing and synchronization/conflict resolution are future phases.
- Existing development deployment warnings and bundle-size advisory are not
  resolved by a PWA shell. No production or real-data approval is implied.

Run/install/cache contract and source references: `PWA_FOUNDATION.md`.
No GitHub push: the earlier unverified-destination rejection remains unresolved.
