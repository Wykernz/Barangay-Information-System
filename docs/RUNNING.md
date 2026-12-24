## BASE-04 recovered development baseline (2026-12-13)

BASE-04.1: lifecycle/status contention now waits up to 30 seconds per lock, prints
one waiting notice and returns exit 2 on timeout. Optional
`-LockTimeoutSeconds 10` changes the wait (0–300; zero checks immediately).
Status stays serialized; never delete the lock file to force access. See
[lifecycle acceptance](BASE04_LIFECYCLE_RELIABILITY.md).

Use [BASE04_RECOVERY.md](BASE04_RECOVERY.md) for current verified service state,
HTTPS access, guarded startup/shutdown and remaining operator acceptance. From
repository root: `.\scripts\bims-dev.ps1 -Action start`, `-Action status`,
`-Action restart-backend` or `-Action stop`. Existing native PostgreSQL and Redis
are prerequisites; stop preserves both and all offline browser storage. Current
staff HTTPS origin is `https://192.168.254.107:8444/`, with static built PWA and API
forwarding to 8001. Later dated evidence supersedes conflicting historical port,
gateway and completion statements below. No production/mobile acceptance is implied.

## Consolidated development workflow (2026-12-10)

Use the Windows checkout as the single editable repository; use Debian's existing
virtual environment against `/mnt/c/Users/ASUS/Barangay-Information-System`.
See [DEVELOPMENT_WORKFLOW.md](DEVELOPMENT_WORKFLOW.md) for exact VS Code,
frontend/backend/private-gateway and disposable native regression commands.
See [CONSOLIDATION_REPORT.md](CONSOLIDATION_REPORT.md) for reconciled source,
current tests, arithmetic-corrected 77.5% tracker and operational acceptance gates.
Older startup/workspace references below are historical where they conflict.

## Current GIS and field interface (2026-12-08)

Open /gis/properties for the Geographic Information System, or follow the existing
Property explorer link from /gis. Only OpenStreetMap street tiles are used online;
turn off Online street map for boundary-only viewing. No ArcGIS browser key is
needed. See [GIS_INTERFACE_FINALIZATION.md](GIS_INTERFACE_FINALIZATION.md) for
current metrics, screenshots and executed checks. Overall weighted implementation
is 76.25%; older dated estimates below are historical.

For field work, sign in while connected and prepare the authorized encrypted copy
in /field. When the server is unavailable, unlock Offline staff records with the
existing app PIN and select Geotagging. Select a prepared property, propose GPS or
manual coordinates, review the point/source/accuracy, and explicitly queue it.
Reconnect and use /field/sync to unlock, review and upload; conflicts stay queued.
Public OpenStreetMap tiles are never prepared for offline use. Device GPS, trusted
LAN HTTPS and physical Android/iOS acceptance remain pending.

# Run BIMS on Windows

Upgrade status (2026-11-29): the user now targets an offline-first PWA and trusted
HTTPS LAN deployment. Phase 2 now provides an installable shell with offline
fallback and safe updates; see [PWA_FOUNDATION.md](PWA_FOUNDATION.md) for build,
preview and installation commands. Current development commands below do not
enable offline collection/sync or establish production LAN access. See
[IMPLEMENTATION_STATUS.md](IMPLEMENTATION_STATUS.md) (68% estimated upgrade
implementation coverage; Phase 5 75%, Phase 6 88%, Phase 7 38%, Phase 10 50%; official boundary/spatial acceptance and
field/sync completion pending). [RESPONSIVE_PHASE3.md](RESPONSIVE_PHASE3.md)
describes the online Field workspace and responsive browser checks.
For a future private HTTPS LAN rollout, use
[DEPLOYMENT_PREFLIGHT.md](DEPLOYMENT_PREFLIGHT.md). Android phone testing steps
are in [ANDROID_ACCEPTANCE.md](ANDROID_ACCEPTANCE.md); iPhone testing steps are
in [IOS_ACCEPTANCE.md](IOS_ACCEPTANCE.md). Limited read-only offline registry
copy behavior and its device-policy limits are in
[OFFLINE_RECORDS.md](OFFLINE_RECORDS.md).
The authenticated `/api/v1/readiness/` route checks the primary database and
returns only `ready` or `unavailable`; the PWA connection indicator uses it.
Run focused backend tests with `.\scripts\python.cmd scripts/test_backend.py
common/test_readiness.py -q` from the repository root. Broad database tests
still require an isolated test database.
The Housing map links to **Property explorer** (`/gis/properties`); see
[GIS_PHASE4.md](GIS_PHASE4.md) for its sources, counts and limitations.
If a property correction returns 409, the editor compares the proposed point
with the protected current revision. Staff must discard the draft and refresh
before starting a new correction. See [GIS_CONFLICT_REVIEW.md](GIS_CONFLICT_REVIEW.md).
In the property editor, select a housing unit, place or drag the house pin, or
enter known WGS84 latitude/longitude and select **Preview typed coordinates**.
Review the point and source, then explicitly save it as unverified. Device GPS
is a proposal with estimated accuracy, not a surveyed house coordinate.

For the Payahan geographic map, database household links, native GIS prerequisites
and licensed online/offline map sources, see [GIS.md](GIS.md). The basemap works
with GIS storage disabled; saving household house locations requires PostGIS and
the native GIS runtime. Existing sample profiles are not database records.

If your ArcGIS browser key permits `localhost`, open **http://localhost:5173**
instead of `127.0.0.1:5173`. The latest replacement key was accepted for localhost
and rejected for 127.0.0.1. Use the hostname allowed by the key, or add the intended
origin in its ArcGIS website restrictions. Sign in again when switching hosts.

The current backend provides authenticated family, resident, household, housing-unit,
GIS, and health APIs, plus the overview and audit endpoints. These require a
migrated PostgreSQL database and staff permissions. See [FAMILY_REGISTRY.md](FAMILY_REGISTRY.md)
for persistent households, family groups, assignments and history. Appointments,
complaints/cases, social-assistance programs, and document workflows remain
deferred or setup-only; do not enter operational data into their preview screens.

## Current workstation blocker

Windows Application Control blocked PostgreSQL 18's
`C:/Program Files/PostgreSQL/18/lib/plpgsql.dll` during verification. Database
initialization of a separate cluster failed and no database or staff account was
created by that attempt. The existing service on port 5432 is accepting connections;
use the recommended existing-server setup below first. If it also reports a policy
block, ask IT to repair or approve PostgreSQL; do not disable security controls.

The frontend can be served now with `npm.cmd run dev` from `frontend`; sign-in
requires a working database and API. A Python 3.12 environment exists at
`backend/.venv`; use `.\scripts\python.cmd scripts/dev.py ...` so it is selected
consistently. The field planner requires a staff account with form-definition
model permissions (a superuser works for local synthetic development).

The default `DJANGO_ENABLE_GIS=false` keeps the non-GIS field-planning foundation
available on a normal PostgreSQL backend. Before enabling GIS, install/approve
GDAL and GEOS, provision PostGIS, create the extension in the database, set
`DJANGO_ENABLE_GIS=true`, and run the full spatial migration/integration checks.
Do not enable it merely to test startup: the current workstation has no discoverable
GDAL library, so GeoDjango correctly refuses to start when the flag is enabled.

## First-time setup

### Recommended on this workstation: use existing PostgreSQL on port 5432

The existing PostgreSQL service was confirmed accepting connections. Use your
pgAdmin administrator account through this interactive helper; do not send its
password in chat or put it in a command:

```powershell
Set-Location C:\Users\ASUS\Barangay-Information-System
.\scripts\python.cmd scripts/setup_existing.py
```

Accept port 5432 if that is your server's port, enter the PostgreSQL administrator
username (usually `postgres`), choose a new database/role name, and enter the
password at the hidden prompt. This is the PostgreSQL server password, not a
pgAdmin master password. The helper creates a dedicated non-superuser account
and database and saves generated application credentials in ignored `backend/.env`.
It does not store your administrator password or overwrite existing names/files.

After success:

```powershell
.\scripts\python.cmd scripts/dev.py migrate
.\scripts\python.cmd scripts/dev.py createsuperuser
.\scripts\python.cmd scripts/dev.py runserver 127.0.0.1:8000
```

Create or assign staff roles only for the intended account. Use the commands in
[HEALTH_ACCESS.md](HEALTH_ACCESS.md); they grant `barangay_admin` access to the
main and Health workspaces, while `healthcare_admin` is limited to Health. A
superuser can access all model permissions during local setup, but is not a
substitute for provisioning the named staff accounts.

Keep Django running and start `npm.cmd run dev` in a separate frontend terminal.
Use the Django account you created to sign in. For this option, use your existing
PostgreSQL service; skip the `.local/postgres` start/stop commands below.

The application role deliberately lacks CREATEDB. To run database integration
tests, have the administrator provision a separate test database owned by that
role and run pytest with `--reuse-db`, or use a separately authorized test role.
Do not grant production application accounts database-administration privileges.

If `.env.pending` exists after failure, retain it privately and inspect the named
database/role in pgAdmin. Complete provisioning with your administrator before
renaming it to `.env`; do not blindly repeat setup or delete an existing database.

### Alternative: provision a separate local PostgreSQL cluster

Prerequisites: Node.js 24, Python 3.12 with a complete standard library, and
PostgreSQL server tools. Use PowerShell and synthetic development data only.

If this checkout already has a working runtime through `scripts/python.cmd`, skip
creating the environment. Otherwise, install Python 3.12 and run:

```powershell
Set-Location C:\Users\ASUS\Barangay-Information-System
py -3.12 -m venv backend/.venv
backend/.venv/Scripts/python.exe -m pip install -r backend/requirements.lock
```

Create the development database and your staff account once:

```powershell
Set-Location C:\Users\ASUS\Barangay-Information-System
.\scripts\python.cmd scripts/setup_local.py
.\scripts\python.cmd scripts/dev.py migrate
.\scripts\python.cmd scripts/dev.py createsuperuser
```

Choose a synthetic staff username and strong password at the prompts. There is no
default password. Setup creates an isolated database at `127.0.0.1:55432` and stores
random credentials in ignored `backend/.env`. Database files are in ignored
`.local/postgres`. Existing system databases are untouched. The local database
role is a cluster administrator so it can create test databases; never use this
configuration or account for production.

The helper expects PostgreSQL binaries in `C:\Program Files\PostgreSQL\18\bin`.
Set `$env:POSTGRES_BIN` to a different bin directory if needed. It refuses to
overwrite an existing cluster or `.env`. If setup fails midway, inspect the error
and `.local/postgres.log`; do not delete database files as a troubleshooting shortcut.

## Daily startup

The initial setup starts PostgreSQL. After a reboot or manual stop, start it with:

```powershell
Set-Location C:\Users\ASUS\Barangay-Information-System
& 'C:\Program Files\PostgreSQL\18\bin\pg_ctl.exe' -D .local/postgres -l .local/postgres.log -o '-h 127.0.0.1 -p 55432' -w start
```

Terminal 1 — API:

```powershell
Set-Location C:\Users\ASUS\Barangay-Information-System
.\scripts\python.cmd scripts/dev.py runserver 127.0.0.1:8000
```

Terminal 2 — interface:

```powershell
Set-Location C:\Users\ASUS\Barangay-Information-System\frontend
npm.cmd ci
npm.cmd run dev
```

Open **http://127.0.0.1:5173** and sign in with the account you created. If Vite
reports a different port, use its displayed URL. Run `npm.cmd ci` only initially
or when the lockfile changes. Vite proxies `/api` to Django on port 8000.

Press Ctrl+C in both terminals to stop the application. To stop the database:

```powershell
Set-Location C:\Users\ASUS\Barangay-Information-System
& 'C:\Program Files\PostgreSQL\18\bin\pg_ctl.exe' -D .local/postgres -m fast -w stop
```

## Verification

The offline copy allows five failed app-PIN unlock attempts. The fifth wrong
PIN erases the encrypted IndexedDB copy and removes the unlock form. Staff
must reconnect, sign in and prepare a new copy; pending local commands in
the erased copy cannot be recovered. Do not use real personal data for this
lockout check before physical-device and deployment acceptance.

When preparing an offline copy for mapped houses, the app also tries to read
current location revision IDs through the protected GIS API. The unlocked
house form shows the prepared revision for a selected unit. A queued
correction includes that expected revision, and the server checks it again at
upload. If the read was denied or unavailable, the copy remains usable for
collection but warns that mapped corrections may conflict. No current
database coordinates are added to the copy by this step.

In an unlocked offline copy, select `Propose one device position` while at
the physical house. The browser may request location permission. Review the
coordinates and reported accuracy, select the prepared housing-unit
reference, confirm the source, and enter the app PIN before selecting `Queue
encrypted location`. A denied or timed-out reading leaves the form available
for known-coordinate entry. A device reading is an unverified proposal and
does not establish survey accuracy or boundary jurisdiction.

For a temporary network or server failure, select `Retry up to 3 times while
open` for one queued location. Keep the sync screen visible and unlocked. The
same operation UUID and expected revision are reused; the app stops on a 409
or permission denial and leaves the command encrypted for review. Closing or
backgrounding the page cancels the retry. The app PIN is not saved for later
uploads, and this control does not schedule background synchronization.

Open `/field/sync` after reconnecting to review the encrypted queue. The
database check must show reachable before upload. `Upload all queued
locations` processes the listed commands in order. A 409 retains the affected
property's commands and blocks their uploads until explicit review; unrelated
properties can continue. Conflict details compare the queued point with the
current protected database revision. Staff may discard the conflicting queued
point after review; automatic retry does not resolve a revision conflict.
Network, permission or session failures stop synchronization. A failed
readiness probe leaves the queue intact. This is manual sync; no background
upload is active.

Use `Lock sync workspace` to clear the PIN and decrypted queue details and
stop foreground work immediately. Unlock again to review retained encrypted
commands. An unconfirmed request may already have reached the server; its
operation UUID is preserved for safe replay.

Sign-out and `Remove offline copy` now show a loss warning when a copy exists.
Use `Review pending synchronization` or keep working to retain it. Confirmed
removal discards unsynchronized locations. Expiry, owner mismatch/revocation
and failed-PIN erasure still follow the existing access policy. Open offline
views lock when a copy is removed/replaced in this tab or a browser tab that
supports storage events. Background preparation is canceled rather than saved.

In Housing units, enter a search and choose `Search all housing units`; status
and search run on the server across all pages. Open a housing record and choose
`Capture in field workspace` to select that property on `/field/map`. The
property's associated household records remain separate protected links.
After a mobile 409, use `Compare current database location` for read-only
comparison. `Discard draft and reload property` clears the unsaved draft;
review the refreshed revision and explicitly capture again. It never overwrites
the current database point. The desktop property map retains its existing
correction and verification workflows.

To try synthetic offline house collection on a trusted HTTPS PWA: sign in,
open Field workspace, confirm the device screen lock and prepare an encrypted
copy with an app PIN. Disconnect, reopen the app, unlock Offline staff records,
select a prepared housing-unit reference and enter known WGS84 coordinates.
Queue the unverified point with the PIN. Reconnect and use Field workspace >
Location sync to review and upload it. A 409 stays queued for explicit GIS
review; do not prepare a replacement copy while commands remain. Offline map
preview uses available prepared geographic assets without cached street tiles.
Previewed coordinates remain unverified and do not establish official boundaries.

When the configured development PostgreSQL role cannot create pytest's test
database, run the full synthetic backend suite in a new isolated cluster:

```powershell
.\scripts\python.cmd scripts/test_backend_isolated.py -q
```

The script needs local PostgreSQL 18 binaries (or `POSTGRES_BIN`) and permission
to start a loopback-only server. It generates random credentials, stops the
server when tests finish, and retains ignored `.local/test-clusters` artifacts
for review. It does not connect to the configured development database. Native
PostGIS tests remain skipped when GIS is disabled in this isolated run.

Synthetic PWA browser checks can be run from `frontend` with
`node ../scripts/check_pwa_browser.mjs --offline-records` and the other modes
`--responsive`, `--properties`, or no flag. The test launches a temporary Edge
profile and needs local loopback DevTools access. A `Page.enable` timeout in a
restricted sandbox does not establish an application failure; rerun only in an
approved local test environment. These checks do not replace physical phone
acceptance.

With the database running:

```powershell
Set-Location C:\Users\ASUS\Barangay-Information-System
.\scripts\python.cmd scripts/dev.py check
.\scripts\python.cmd scripts/dev.py makemigrations --check --dry-run
.\scripts\python.cmd scripts/check_staff_roles.py
.\scripts\python.cmd scripts/check_resident_api.py
.\scripts\python.cmd scripts/test_backend.py
Set-Location frontend
npm.cmd run typecheck
npm.cmd test
npm.cmd run build
npm.cmd audit
```

Backend tests create a separate test database. Never use production credentials.
The workspace fallback Python installation, when used, is under ignored `.tools/`.
The launcher prefers `backend/.venv` when available. The fallback interpreter is
for local synthetic verification only; install a current full Python release for
ongoing development and deployment. The fallback and packages are not committed.

## Troubleshooting

- `ModuleNotFoundError: No module named 'django'` after `runserver` with the
  fallback interpreter was caused by Django's auto-reloader launching
  `backend/manage.py` directly without the fallback package paths. The current
  launcher restores them in the child process, and Django auto-reload remains
  enabled. Restart an older server once after updating these launcher files.

- `Missing ... backend/.env`: database setup has not completed. Run
  `.\scripts\python.cmd scripts/setup_local.py` from the repository root first.
  After it succeeds, run `migrate`, `createsuperuser`, then `runserver` as shown
  above. Do not just copy the example and leave placeholder credentials. If setup
  reports the Application Control DLL block, resolve that with IT before continuing.
  The previous short handoff omitted this prerequisite.

- A blank 500 at `:5173/api/v1/session/` can come from Vite when Django is stopped.
  This was reproduced with port 8000 refusing connections. The development proxy
  now returns JSON with status 503 and the interface shows startup instructions.
  Restart Vite after pulling proxy changes. This does not repair the PostgreSQL
  Application Control block described above; database setup still needs IT action.
- If `/api/v1/overview/` returns Django's 404 page while `/api/v1/session/` or
  `/api/v1/residents/` returns JSON, the Django process is serving an older URL
  configuration or a different checkout. Stop it with Ctrl+C in the terminal
  where that backend was started, then from the repository root run:

  ```powershell
  .\scripts\python.cmd scripts/dev.py runserver 127.0.0.1:8000
  ```

  The fallback Python runtime now supports Django auto-reload. Restart the
  backend once after updating this launcher. If the route is still missing after
  restarting, confirm that the deployment/repository contains
  `backend/config/urls.py` from this checkout and redeploy the backend.
- The React DevTools console suggestion is informational and does not cause errors.
- Run `npm.cmd run format` in `frontend` to format TSX, TypeScript, and CSS;
  `npm.cmd run format:check` verifies formatting without changing files.

- Connection refused on port 55432: start the isolated database.
- Port in use: inspect the owning process; do not stop an unknown database.
- Missing `.env`: complete setup or configure a dedicated database using the
  fields in `backend/.env.example`.
- Login fails: confirm API/database availability and account creation; after too
  many attempts, wait five minutes for the development limiter to reset.
- Local HTTP requires `DJANGO_DEBUG=true`; production uses secure cookies.

Package installation needs internet; runtime assets are local. These commands bind
development services to localhost. LAN/TLS deployment, shared login throttling,
PostGIS, and production operations are separate remaining work.

See [REVIEW_GUIDE.md](REVIEW_GUIDE.md) for commit review commands.

## Registry migration reconciliation (2026-11-24)

The development database contained four applied resident/household migrations
that had been lost from the checkout during branch integration. Their exact
definitions were recovered from Git and restored. Current migrations now depend
on that preserved history, and model state includes the existing household,
housing-occupant, property, residency, and verification constraints. Do not fake
or delete these migration records. Run the following before schema work:

```powershell
.\scripts\python.cmd scripts/check_migration_history.py
.\scripts\python.cmd scripts/dev.py makemigrations --check --dry-run
```

The resident/overview rollback check is safe for the configured local development
database and leaves no synthetic records behind:

```powershell
.\scripts\python.cmd scripts/check_resident_api.py
```
# Backend validation follow-up (2026-11-23)

The fallback `scripts/python.cmd` launcher supports script paths, `-m` modules,
and `-c` commands. Django checks and tests still need the configured environment;
the launcher does not automatically read credentials.

Household API validation rejects closure dates earlier than establishment dates
on creation and partial updates. Unknown dates remain optional. The four
household serializer tests passed through pytest with the local environment
loaded using `scripts.dev.load_environment`; these checks do not use the database.

The full backend pytest run currently stops at setup: the configured PostgreSQL
role cannot create `test_bims_dev`. Provision an isolated test database with an
appropriate test role before running the database suite. Do not point Django's
test database at the operational database. Filtering with `-m 'not django_db'`
does not exclude Django TestCase classes and therefore does not bypass this
requirement. This is a test setup failure, not a passing backend suite.

### GIS workspace review (2026-12-08)

Open **Housing map** in the staff sidebar for the property workspace
(`/gis/properties`). Use **Field workspace** to prepare the encrypted offline copy;
after unlocking offline records, use **Collect house coordinates**. Local saving
queues an unverified operation; the **Location sync** route performs explicit
review/upload after reconnection. Existing household map deep links still work.
See [GIS_WORKSPACE_REDESIGN.md](GIS_WORKSPACE_REDESIGN.md) for screenshot paths and
validation limits. Do not use synthetic browser fixtures as real staff records.

### Dedicated field application

`/field/map` opens the map-first mobile field interface at any width. The desktop
Field and GIS screens link to it; its menu returns to full property administration.
For Windows frontend development against Debian GIS, use the preserved proxy and
`$env:BIMS_BACKEND_URL = 'http://127.0.0.1:8001'`, then
`npm.cmd run dev -- --configLoader runner` from `frontend`. See
[MOBILE_FIELD_WORKSPACE.md](MOBILE_FIELD_WORKSPACE.md) for exact launch/test commands,
offline preparation, screenshots and limitations.

### Private demonstration checkpoint (2026-12-09)

See [DEMO_READINESS_2026-12-09.md](DEMO_READINESS_2026-12-09.md) for verified
listeners, frontend/gateway startup commands, separate production-build gateway,
certificate trust blockers and the physical Android/iOS demonstration checklist.
Port 5174 already belongs to this repository; do not start a duplicate server.

### Synthetic demonstration preparation

Frontend deadline verification and a concise staff demonstration sequence are in
[FRONTEND_DEADLINE_HANDOFF.md](FRONTEND_DEADLINE_HANDOFF.md). Use registry Refresh
records after separately approved backend data preparation; no browser reload is
needed. Production offline testing requires the trusted HTTPS static-build origin.

See [SYNTHETIC_DEMO_DATA.md](SYNTHETIC_DEMO_DATA.md) for seed_demo, pinned database
identity/configuration prerequisites, exact WSL dry-run/apply commands and isolated
acceptance results. Default execution rolls back. No invocation against the running
demo database has been performed; persistent apply needs separate user approval.

## Separate Railway presentation deployment

The DEP05 image does not replace or restart the Windows/WSL local installation.
See [DEP05_RAILWAY.md](DEP05_RAILWAY.md) for cloud service/variable/volume mapping,
explicit migration and interactive administrator commands, synthetic-only demo
procedure, checks, acceptance gates and rollback. Docker is not currently available
locally; source packaging is not evidence of a successful image/cloud rollout.
From repository root, with Caddy installed and frontend built:

```powershell
.\scripts\python.cmd scripts/check_railway_caddy.py
```

This test opens temporary loopback ports with a synthetic API stub, then shuts
them down. It does not contact Django or any operational database.
# Account security Batch 1 review (2026-12-18)

The source adds migration `accounts/0005_credential_state.py`; no operational
migration was executed. Review in an isolated synthetic environment using
[ACCOUNT_SECURITY_BATCH1.md](ACCOUNT_SECURITY_BATCH1.md), including its manual
checklist. `BIMS_TEMPORARY_PASSWORD_SECONDS` defaults to the proposed 86400 seconds
and accepts 60..604800. Existing accounts keep passwords/status and are not forced
to change by migration. Issuing a temporary credential explicitly activates an
eligible managed account and invalidates prior credentials/sessions. Managed
operational workspace access still requires authorization migration.

With existing reviewed `BIMS_ADMINISTRATION_ENABLED=true` and MFA configuration,
use Account recovery to issue a temporary password. Deliver it privately; the
one-time display is cleared after a minute, on dismissal, leaving the section,
backgrounding or disconnection. No stored-plaintext retrieval exists; reissue if
delivery fails. Administrator recovery preserves the existing authenticator and
requires both a different verified issuer and target MFA before password change.
Lost-MFA recovery and System Administrator creation remain operator review.

## Account security Batch 1.1 isolated acceptance (2026-12-19)

The owner approved 24-hour temporary validity (60 seconds..7 days), one-minute
transient disclosure and direct private handoff to the verified holder. Migration
accounts/0006 adds explicit pending activation; existing inactive accounts require
review. Deactivation clears pending eligibility and both recovery paths deny them.
No new activation interface or operational migration was performed.

Use only the opted-in disposable runtime for security acceptance:

```powershell
Set-Location C:\Users\ASUS\bims-https\approved-sync-20261214
wsl.exe -d Debian -- bash -lc 'cd /mnt/c/Users/ASUS/bims-https/approved-sync-20261214 && BIMS_ISOLATED_SECURITY_ACCEPTANCE=1 bash scripts/run-native-acceptance.sh -q --tb=short'
wsl.exe -d Debian -- bash -lc 'cd /mnt/c/Users/ASUS/bims-https/approved-sync-20261214 && BIMS_ISOLATED_SECURITY_ACCEPTANCE=1 bash scripts/run-native-acceptance.sh --schema'
wsl.exe -d Debian -- bash -lc 'cd /mnt/c/Users/ASUS/bims-https/approved-sync-20261214 && BIMS_ISOLATED_SECURITY_ACCEPTANCE=1 BIMS_SECURITY_BROWSER_ROOT=/mnt/c/Users/ASUS/bims-https/approved-sync-20261214 bash scripts/run-native-acceptance.sh --account-security-browser'
```

Requires the existing native virtualenv, PostgreSQL/PostGIS, Redis executable and
installed Windows Edge/Chromium/Node. It creates synthetic random-port loopback
services and owned browser contexts; never substitute operational connection
settings. Keep fixture-control routes out of production application URLs. Output
is redacted; do not capture credentials or browser request-body dumps. These checks
are not trusted HTTPS, physical-device or deployment acceptance. Full evidence and
remaining limits: ACCOUNT_SECURITY_BATCH1_1.md. No commit/push/merge/deploy permission.

## Account security Batch 1.2 review (2026-12-20)

Use the same opted-in disposable commands above, adding a standalone fixture check:

```powershell
wsl.exe -d Debian -- bash -lc 'cd /mnt/c/Users/ASUS/bims-https/approved-sync-20261214 && BIMS_ISOLATED_SECURITY_ACCEPTANCE=1 bash scripts/run-native-acceptance.sh accounts/test_reactivation_concurrency.py accounts/test_exception_redaction.py -q --tb=short'
```

Build the canonical frontend before browser acceptance (`npm.cmd run build` from
frontend). Eligible inactive operational accounts now offer Reactivate account in
Account recovery. Verify holder identity/eligibility, supply a meaningful review
reason, confirm review and enter a fresh unused administrator authenticator code.
Deliver the disclosed temporary password privately to the verified holder. The
holder must change it before workspace access; existing operational isolation
still applies. Credentials never belong in review reasons, URLs or logs.

Migration 0007 and all acceptance migrations were exercised only on disposable
synthetic clusters. Operational migration/rollback, release and Batch 2 remain
separate approvals. Denied-attempt audit policy is unchanged. Production exception
redaction applies with DEBUG=false to auth/administration request locals/forms;
it does not sanitize arbitrary exception-message text or third-party telemetry.
Full source map, evidence and limitations: ACCOUNT_SECURITY_BATCH1_2_FINAL.md.

## Batch 1.2 closeout audit behavior (2026-12-20)

The approved closeout supersedes the earlier pending denial-audit decision.
Invalid/replayed operation MFA, ineligible accounts and missing/protected targets
now produce sanitized durable denial events for otherwise authorized requests.
No raw review reason, password, code, token, cookie or submitted identifier is
included in denial metadata. Malformed, unauthorized, CSRF and rate denials retain
their prior behavior; rate-limit waits still apply. A security-audit outage returns
503 without reactivation or a success claim. No deployment/database operations
are authorized by this source increment.

Focused disposable regression command:

```powershell
wsl.exe -d Debian -- bash -lc 'cd /mnt/c/Users/ASUS/bims-https/approved-sync-20261214 && BIMS_ISOLATED_SECURITY_ACCEPTANCE=1 bash scripts/run-native-acceptance.sh accounts/test_reactivation_audit.py accounts/test_account_reactivation.py accounts/test_exception_redaction.py -q --tb=short'
```

The current frontend source and build are verified against the accepted checkpoint;
frontend test/build results are explicitly reused when fingerprints match, not
claimed rerun. Integrated browser acceptance still runs against the final backend.

## Batch 2 staff identity workflow and disposable acceptance

The approved new administration flow is Add staff (username/display label only),
then Assign role with explicit selection/review/confirmation, then separate Account
recovery temporary issuance. Changing a select sends no mutation. A conflict requires
refresh and a new review. Awaiting initial password does not mean usable credentials
exist. NULL-role accounts cannot be deactivated or receive credentials. Assigned
managed accounts retain the operational access gate after mandatory password change.

Controlled API callers must remove role from collection creation and send role plus
expected_revision string to the distinct initial-role or existing role-change action.
No combined compatibility helper exists. Backend/client rollout must be coordinated;
an old/malformed session response fails closed. Staff management cannot create an
administrator or assign legacy groups to bypass managed isolation.

The new migration is source only until separately authorized rollout. Reversal is
blocked after staff-origin use, including assigned identities; review roll-forward.
Never change/delete identities or flush protected tables to permit reversal.

PowerShell entry points below use the existing owned disposable native runner, not
an operational database. They require the established Debian/native environment.

```powershell
wsl.exe -d Debian -- bash -lc 'cd /mnt/c/Users/ASUS/bims-https/approved-sync-20261214 && BIMS_ISOLATED_SECURITY_ACCEPTANCE=1 bash scripts/run-native-acceptance.sh -q --tb=short'
wsl.exe -d Debian -- bash -lc 'cd /mnt/c/Users/ASUS/bims-https/approved-sync-20261214 && BIMS_ISOLATED_SECURITY_ACCEPTANCE=1 bash scripts/run-native-acceptance.sh --staff-identity-migrations'
wsl.exe -d Debian -- bash -lc 'cd /mnt/c/Users/ASUS/bims-https/approved-sync-20261214 && BIMS_ISOLATED_SECURITY_ACCEPTANCE=1 bash scripts/run-native-acceptance.sh --schema'
Set-Location .\frontend
npm.cmd run typecheck
npm.cmd test -- --run --maxWorkers=1
npm.cmd run build
Set-Location ..
wsl.exe -d Debian -- bash -lc 'cd /mnt/c/Users/ASUS/bims-https/approved-sync-20261214 && BIMS_ISOLATED_SECURITY_ACCEPTANCE=1 BIMS_SECURITY_BROWSER_ROOT=/mnt/c/Users/ASUS/bims-https/approved-sync-20261214 bash scripts/run-native-acceptance.sh --account-security-browser'
```

The ordinary pytest suite also invokes the migration worker in its own fresh cluster;
historical preservation assertions use that worker to avoid retained-race conflicts.
Browser acceptance serves the built client against a real isolated HTTP fixture and
protected Redis with unchanged budgets. Private fixture controls are absent from app
URLs. See [actual results and limits](STAFF_IDENTITY_BATCH2_ACCEPTANCE.md); these commands
are repeatable instructions, not a claim every check has passed on the current source.
