# Private demonstration verification — 2026-12-09

Completion remains **78.75% (31.5/40), change 0 percentage points**.
This is synthetic automated and runtime evidence, not production acceptance.

## Runtime findings

- Windows HEAD at inspection: `21cc4bc`, clean worktree.
- Port 5174: PID 21352, this repository's `node.exe` Vite dev server,
  `--host 127.0.0.1 --port 5174 --strictPort`. A second startup collided with
  the already running correct frontend. No process needed termination.
- Frontend HTML contains Vite development injection. It serves current source;
  production-only service worker registration is intentionally disabled there.
- Django: Debian PID 19879, `python manage.py runserver 127.0.0.1:8001 --noreload`,
  workspace `/home/Adrian/bis-gis/sprint-demo-bfa263b`. The directory has no Git
  metadata. All backend Python/SQL sources match Windows after CRLF normalization.
- PostgreSQL: Debian PID 19617, loopback 55432. No running DB/server restart,
  demonstration migration, or synthetic write to the demonstration DB occurred.
- Caddy: PID 23272, private `192.168.101.13:8443`, config
  `C:\Users\ASUS\bims-https\Caddyfile`. API routes directly to 8001; other
  requests route to 5174. It currently serves development, not production assets.
- Through frontend: session without authentication returns 403; CSRF GET returns
  200 with Secure/SameSite=Lax cookie; login POST without CSRF returns 403.
- HTTPS with Node's explicit Caddy public root CA and `rejectUnauthorized:true`:
  root 200, CSRF 200, session and GIS config 403; private APIs use
  `Cache-Control: private, no-store`. No certificate bypass was used.
- Windows curl default trust fails with untrusted root; explicit CA encounters
  unknown revocation status. Windows/browser and physical-phone trust are pending.
  Authenticated end-to-end live login, cookie replay and staff workflows remain
  unverified; unit/synthetic browser coverage must not be mistaken for live login.

## Fix and validation

The offline browser harness asserted IndexedDB deletion as soon as the UI locked.
Locking is immediate; conditional expiry deletion completes asynchronously.
The harness now polls for actual deletion using its existing bounded `eventually`
helper. It still requires removal and does not weaken the expiry requirement.
No application, schema, permission, encryption, or synchronization contract changed.

Executed from `frontend`:

```powershell
npm.cmd run typecheck
npm.cmd test -- --maxWorkers=1
npm.cmd run build
```

Passed: TypeScript, 390 tests / 65 files, production build. Existing main chunk
589.06 kB advisory remains. No lint or test:e2e package scripts exist.

Executed from repository root:

```powershell
node scripts/check_pwa_browser.mjs
node scripts/check_pwa_browser.mjs --offline-records
node scripts/check_pwa_browser.mjs --mobile-field
node scripts/check_pwa_browser.mjs --properties
node scripts/check_pwa_browser.mjs --responsive
git diff --check
```

All five Edge modes passed against production `dist` and synthetic APIs. Offline
mode initially failed on the deletion race above and passed after the fix.
Coverage includes installability metadata, service worker/cache update lifecycle,
private API cache exclusion, offline reopening, encrypted records and queue
persistence, GPS/manual capture, PIN failures, revocation/expiry purge, responsive
field/property screens and conflict review. These are desktop browser simulations.

`infra/Caddyfile.demo.example` passed installed Caddy validation. It is a separate
static-build configuration on private port 8444; it has not been started.
It does not replace the working 8443 development gateway.

## Startup and demonstration checklist

Keep currently running services. For an absent development frontend only:

```powershell
Set-Location C:\Users\ASUS\Barangay-Information-System\frontend
$env:BIMS_BACKEND_URL = 'http://127.0.0.1:8001'
npm.cmd run dev -- --host 127.0.0.1 --port 5174 --strictPort
```

The existing native environment requires its private environment configuration;
do not invent replacement credentials or run migrations to start it. After loading
that existing configuration in Debian and confirming the database is available:

```powershell
wsl.exe -d Debian -- bash -lc 'cd /home/Adrian/bis-gis/sprint-demo-bfa263b/backend && /home/Adrian/bis-gis/.venv/bin/python manage.py runserver 127.0.0.1:8001 --noreload'
```

That command requires the existing environment to be loaded first. A fully
self-contained database/backend cold-start command has not been verified.
Do not restart the working cluster to test startup instructions.

For the separate production-build demo, first configure Django to accept the
private host/origin on 8444 through its existing approved configuration, then:

```powershell
Set-Location C:\Users\ASUS\Barangay-Information-System\frontend
npm.cmd run build
Set-Location ..
$env:BIMS_DEMO_BIND = '192.168.101.13'
$env:BIMS_FRONTEND_DIST = 'C:/Users/ASUS/Barangay-Information-System/frontend/dist'
$caddyExe = 'C:\Users\ASUS\AppData\Local\Microsoft\WinGet\Packages\CaddyServer.Caddy_Microsoft.Winget.Source_8wekyb3d8bbwe\caddy.exe'
& $caddyExe validate --config infra/Caddyfile.demo.example --adapter caddyfile
& $caddyExe run --config infra/Caddyfile.demo.example --adapter caddyfile
```

Use a separate terminal; Ctrl+C stops only this gateway. The static demo has no
Vite dependency. Do not use it with real personal data or open public access.
The existing development gateway can be started, only if absent, with:

```powershell
& $caddyExe run --config C:\Users\ASUS\bims-https\Caddyfile --adapter caddyfile
```

Before demonstrating:

1. Verify the private address is still assigned; inspect listeners before starting.
2. Establish approved CA trust on Windows and each phone, verifying the public CA
   fingerprint through a trusted channel. Never transfer the CA private key or
   accept browser certificate warnings. Restrict firewall access to approved LAN.
3. Verify staff login, CSRF mutation and logout on the chosen HTTPS origin.
4. Show synthetic registries, relationships, overview, property map/detail/history
   and unverified location correction. Missing official validation stays unknown.
5. Install on physical Android/iOS; prepare the seven-day encrypted copy with PIN
   and device lock. Disconnect, close/reopen, unlock, capture GPS/manual coordinates,
   reload and verify retained commands. OS permission/GPS accuracy needs real devices.
6. Reconnect; explicitly review/upload. Use two physical devices to confirm conflicts,
   independent properties, UUID replay, history and session-loss behavior.
7. Check manual lock, backgrounding, expiration, logout/owner reconciliation and
   no private API entries in Cache Storage. Repeat after actual network loss.

Remaining blockers: trusted device certificates, physical install/offline/GPS and
multi-device/network acceptance, authenticated live workflow walkthrough, official
GIS data/tolerance approvals, operational security/recovery and production review.
No public deployment, production migration, push or merge was performed.

Native verification in a private Linux temporary copy of tracked sources:

```powershell
wsl.exe -d Debian -- bash -lc 'cd /tmp/bims-demo-regression-aBptpq && POSTGRES_BIN=/usr/lib/postgresql/18/bin /home/Adrian/bis-gis/.venv/bin/python scripts/test_backend_native.py -q'
wsl.exe -d Debian -- bash -lc 'cd /tmp/bims-demo-regression-aBptpq && BIMS_ISOLATED_CONCURRENCY=1 POSTGRES_BIN=/usr/lib/postgresql/18/bin /home/Adrian/bis-gis/.venv/bin/python scripts/test_backend_native.py --multi-device'
```

Passed: 460 tests in 14.78s; 5/5 native concurrency scenarios (independent
properties, first-capture race, correction history, identical replay, cross-property
UUID rejection). Each runner created and stopped its own cluster. The temporary
path is session-specific, not a permanent startup dependency. Initial setup retries
failed on absent PostgreSQL 15 tools, Windows mount permissions, stdin CRLF and
incomplete fixture copying; all were resolved before acceptance. An initial
concurrency attempt correctly refused execution without its safety opt-in.

Changed files: this evidence document, IMPLEMENTATION_STATUS.md,
REQUIREMENTS_TRACEABILITY.md, DECISIONS.md, RUNNING.md,
infra/Caddyfile.demo.example and scripts/check_pwa_browser.mjs.
