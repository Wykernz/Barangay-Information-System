# Phase 1 validation and working-tree handoff

Date: 2026-11-29, Asia/Manila. Offline-first/GIS upgrade: **36% (14.5/40)**;
inspection/planning: **100%**. First baseline, not a production-readiness score.

## Reviewed changes

- Recorded the supplied ten-phase master prompt as the new upgrade scope, with
  Phase 1 inspection/planning only. Added the detailed source/API/domain inventory,
  expected future files, dependencies/gates, risks and completion rubric.
- Added a permanent instruction to report progress, evidence and tests on every
  implementation handoff. Updated scope, architecture and traceability notes.
- Retained the existing local KP description contrast adjustment and the GIS
  detail component's removal of redundant assignment controls. The routed
  household profiling page remains the persistent assignment/family workspace.
- Moved the existing assignment-control styles out of `gis.css` into
  `HouseholdAssignments.css`, imported by the component. This preserves styling
  after the pending GIS stylesheet cleanup and keeps its mobile breakpoint.
- Corrected existing migration-guard tests to instantiate the compatibility
  operation they intend to test. Recovered migration history had replaced their
  positional/name-selected operations with AlterField; no migrations or stored
  records were changed. The retained compatibility helper is tested directly;
  this does not establish fresh-database migration acceptance.
- Applied Prettier to seven existing source/test/style files flagged by the
  repository-wide check. No new runtime behavior or dependencies are introduced
  by formatting. Excluded the local editor workspace from Prettier and ignored
  the exact local backup/workspace paths in Git; both files remain on disk.

No dependencies installed, no database migrations created/applied in this phase,
no real data ingested, no PWA/offline/synchronization functionality activated.

## Executed checks

Commands below start at the repository root unless a frontend directory is shown.

| Command | Result |
|---|---|
| `.\scripts\python.cmd -m ruff check backend` | Passed |
| `.\scripts\python.cmd scripts/test_backend.py -q --maxfail=3` | Blocked: first test-database creation denied; stopped after 3 setup errors. Full database suite is not verified |
| `.\scripts\python.cmd scripts/test_backend.py -q -m 'not django_db' --ignore=common/tests.py --ignore=audit/tests.py --basetemp=../.local/pytest-offline-phase1` | Passed: 93 tests, 11 deselected; excluded the two Django TestCase files because they require the isolated test DB |
| `.\scripts\python.cmd scripts/test_setup_existing.py` | Passed: 5 provisioning guard tests, no PostgreSQL provisioning |
| `.\scripts\python.cmd scripts/check_migration_history.py` | Passed: applied history matches checkout |
| `.\scripts\python.cmd scripts/dev.py check` | Passed |
| `.\scripts\python.cmd scripts/dev.py makemigrations --check --dry-run` | Passed: no changes detected |
| `.\scripts\python.cmd scripts/dev.py spectacular --validate --file <temporary schema path>` | Passed; output kept outside tracked source |
| `.\scripts\python.cmd scripts/check_family_api.py` | Passed: household/family persistence, dated reassignment/unassignment and permission denial; synthetic transaction rolled back |
| `.\scripts\python.cmd scripts/check_resident_api.py` | Passed: resident/overview and membership/occupancy history; synthetic transaction rolled back |
| `.\scripts\python.cmd scripts/check_staff_roles.py` | Passed: real PostgreSQL grants, sessions, health isolation, direct API denial; synthetic transaction rolled back |
| `.\scripts\python.cmd scripts/check_house_number.py` | Passed: stored number/shared housing links; synthetic transaction rolled back |
| `.\scripts\python.cmd scripts/check_resident_profiles.py` | Passed: resident fields, revisions, private photos/replacement history and access; synthetic transaction rolled back and temporary photo storage used |
| `.\scripts\python.cmd scripts/dev.py check --deploy` | Five development warnings: DEBUG, SSL redirect, HSTS, secure session cookie, secure CSRF cookie; production deployment not accepted |
| `$env:DJANGO_ENABLE_GIS = 'true'; .\scripts\python.cmd scripts/dev.py check` (isolated shell) | Blocked: GDAL library unavailable. No persistent environment change or GIS migration |
| `npm.cmd run typecheck` in `frontend` | Passed |
| `npx.cmd vitest run --configLoader runner --maxWorkers=1` in `frontend` | Passed: 31 files / 130 tests; final rerun after style/format cleanup also passed |
| `npx.cmd vite build --configLoader runner` in `frontend` | Passed, including final rerun after style/format cleanup; existing >500 kB chunk warning |
| `npm.cmd run format:check` in `frontend` | Initially 8 files flagged; source formatting corrected and local editor artifact excluded; rerun passed |
| `npm.cmd run lint` in `frontend` | Unavailable: no lint script/ESLint tooling configured |
| `npm.cmd run test:e2e` in `frontend` | Unavailable: no e2e script/Playwright tooling configured |
| `npm.cmd audit --offline` in `frontend` | Cached/offline check reported 0 vulnerabilities; does not establish a current registry advisory audit |
| `git diff --check` | Passed before final staging; staged check also required |

The initial non-database run found 3 stale test failures and one default temporary
directory permission error (89 passed). Correcting the operation targets and
using a writable repository-local test directory produced the 93-test pass above.
The full database suite was not redirected to the operational database, and no
application-role privileges were elevated to bypass test provisioning.

## Unexecuted acceptance and remaining blockers

- Full PostgreSQL pytest suite requires an independently provisioned test database
  owned by an appropriate test role. Do not grant production accounts CREATEDB.
- Native GDAL/GEOS/PostGIS integration, official-boundary source/reviewer, and
  approved GPS accuracy/tolerance values are still required.
- Browser visual/keyboard/screen-reader review, real Android/mobile testing,
  install/update/offline/restart/sync/conflict tests, LAN HTTPS clients and backup
  restoration have not been executed. Their new functionality is not implemented.
- Offline authorization/minimization/key/device-loss/logout policies remain open.
- No deployment, push or publication occurs in this phase. The prior push to
  `Wykernz/Barangay-Information-System` was automatically rejected for lack of
  explicit destination authorization; the user's current request authorizes local
  commits and tests, not resolution of that rejected publication.

Run instructions remain in `RUNNING.md`; planned phase gates are in
`OFFLINE_GIS_PHASE1.md`. These results do not authorize production or real-data use.
