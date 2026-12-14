# BASE-04 development recovery and integration acceptance

BASE-04.1 follow-up: [lifecycle reliability](BASE04_LIFECYCLE_RELIABILITY.md)
supersedes the original immediate-lock-failure behavior. Status remains serialized
and now waits with a bounded timeout. No working service restart was required.

Verified 2026-12-13 (Asia/Manila), Windows checkout, branch
`feature/categorized-navigation`. **Local environment recovered; full BASE-04
acceptance remains open for operator-authenticated and physical-device checks.**
No business feature, migration, operational record change, Git mutation, trust
installation, firewall change or production configuration change was performed.

## Confirmed causes

The saved `/home/Adrian/bis-gis/native-dev.env` already contained
`localhost,127.0.0.1,192.168.148.240,192.168.254.107`, mode 0600. The existing
Django PID **239150** retained
`localhost,127.0.0.1,192.168.148.240,192.168.254.111` in its process environment.
Its command selected this checkout's `scripts/native_backend.py` through the
existing `/home/Adrian/bis-gis/.venv/bin/python`; its working directory was this
checkout's backend. The same running CSRF endpoint returned **200** with the
localhost Host and **400** with `Host: 192.168.254.107:8444`. This establishes the
stale allowed-host configuration as the cause, rather than Redis, CSRF or TLS.
The still-running PID owned loopback 8001 and explains the duplicate-start port
conflict. Closing foreground terminals had not stopped it.

Windows `ipconfig` and the startup workflow confirmed Wi-Fi IPv4
**192.168.254.107**. The actual saved Caddyfile already used that site and bind
address on 8444, static `frontend/dist`, and API upstream `127.0.0.1:8001`.
Initially neither 5174 nor 8444 had a Windows listener. No Caddyfile or private
environment edit was needed; operator edits made before this task were retained.

## Changes and preservation

- Added `scripts/native_dev_service.py`: private Linux lifecycle lock, exact
  checkout/process checks, SIGTERM-only backend shutdown, free-port confirmation,
  private 0600 log, detached startup, saved configuration loading without inherited
  Django/PostgreSQL/BIMS overrides, pinned database and migration checks before
  starting/restarting. Unknown owners fail closed; there is no forced termination.
- Added `scripts/bims-dev.ps1`: serialized start/status/stop/restart-backend;
  detects current Wi-Fi IPv4; requires the reviewed static Caddy configuration;
  verifies the Redis prerequisite and backend LAN Host health; starts loopback
  Vite with port 5174/strictPort and the explicit 8001 target, and one Caddy on
  8444. Background Windows processes use hidden windows. Stop checks exact process
  command paths and leaves PostgreSQL/Redis running. Caddy has its admin API off;
  Windows Caddy/Vite shutdown uses Stop-Process, not an admin-API graceful drain.
- Updated this report, RUNNING, DEVELOPMENT_WORKFLOW, DECISIONS,
  REQUIREMENTS_TRACEABILITY and IMPLEMENTATION_STATUS.
- Rebuilt ignored `frontend/dist` from the current source. Preserved all existing
  Ash & Pencil, Residents, GIS, field, authentication and SEC-01 source changes,
  untracked `artifacts/`, editor/backup files and original branch. No commit,
  stage, push, merge, switch, reset, clean or stash.

**Configuration backups created: none**, because no existing configuration was
modified. Existing SEC-01B backups remain untouched. The scripts deliberately
refuse an IP/config mismatch instead of rewriting private configuration. Back up
before any future reviewed IP edit (examples below). A new origin can make an
existing encrypted offline copy inaccessible from that origin; never delete
browser storage or pending queues to work around it.

Ignored, credential-free session probes are `.local/base04-inspect.py`,
`base04-redis.py`, `base04-forwarding.py`, `base04-http.mjs`, `base04-schema.py`.
Logs/schema/workflow lock are in `.local/base04/`. The backend log and lock are
`/home/Adrian/bis-gis/base04-django.log` and `base04-django.lock`; neither contains
printed configuration secrets. These probes are session evidence, not the public
startup interface. Existing `.local/sec01b-*` helpers were not modified or rerun.

## Database and Redis

The existing PostgreSQL PID **19617**, port **55432**, database **bis_gis_test**,
role **bis_gis_admin**, data directory
`/home/Adrian/bis-gis/test-clusters/run-uUg2n48C/data` remained running throughout.
The native launcher independently matched the configured cluster identifier and
directory. PostgreSQL 18 / PostGIS **3.7.0**, GEOS **3.15.1**, PROJ **9.9.0** were
reported by the live database. System and unapplied-migration checks passed.
No migration was applied to this database and no replacement cluster was created.

Existing `redis-server.service` is active, PID **238591**, loopback IPv4/IPv6
6379. Authenticated application GET passed; unauthenticated PING was denied.
Read-only operator checks confirmed protected mode, 134217728-byte limit,
`noeviction`, AOF enabled/everysec, no scheduled RDB snapshots, AOF write/rewrite
status `ok`, zero evicted keys. Application ACL remains enabled, limited to
`~bims:{sec01}:v1:*` and EVAL/GET/SET/PTTL/PEXPIRE/INCR/CLIENT SETINFO; SELECT is
denied. No live flush, counter reset, outage, memory saturation or ACL edit.
Ordinary diagnostic API requests consume the existing anonymous budget normally.

Automatic approval review rejected reusing the old Redis audit because it would
attempt FLUSHDB against live Redis to test denial. That command was **not run**.
It was replaced with read-only inspection; destructive-denial/outage acceptance
remained entirely in disposable synthetic instances. No approval is needed for
the discarded audit and no task work remains blocked on it.

## Endpoint and security evidence

| Check | Verified result |
|---|---|
| Direct `http://127.0.0.1:8001/api/v1/auth/csrf/` | 200 after restart |
| Vite `http://127.0.0.1:5174/api/v1/auth/csrf/` | 200 |
| HTTPS `https://192.168.254.107:8444/api/v1/auth/csrf/` | 200, validating existing CA |
| Session, residents, GIS config APIs on all three paths | 403 without authentication, `private, no-store` |
| CSRF response cookies on all three paths | Secure, SameSite=Lax; not HttpOnly, as required for the existing CSRF client |
| Homepage and referenced built entry JS/CSS | 200, correct HTML/JS/CSS types |
| `/sw.js` | 200, application/javascript |
| `/manifest.webmanifest` | 200; JSON parses with name/start_url/icons; no Content-Type observed from this Windows Caddy installation |
| `/residents`, `/gis/properties`, `/field/map`, `/field/sync` | 200 SPA shells; this does not prove authorized protected data loads |
| Caddy validation | Passed; nonblocking existing formatting advisory |
| Django ordinary checks | Passed |
| Django deploy checks | No errors; existing W004 HSTS and W008 redirect warnings remain |

No response body, password, cookie value, CSRF token or credential was printed.
Live authenticated session-cookie issuance was not tested. Session-cookie Secure
configuration is required by the native launcher; synthetic authentication/session
and CSRF enforcement pass in isolated backend acceptance. Do not expect a Secure
session cookie to support LAN HTTP login: use the HTTPS origin for staff use.

Node HTTPS validation against the existing public Caddy root passed without
`rejectUnauthorized:false`. Windows curl's default revocation attempt failed with
`CRYPT_E_NO_REVOCATION_CHECK (0x80092012)`, HTTP 000. The per-invocation
`--ssl-no-revoke` diagnostic returned 200 and still verified the certificate.
No `-k`, global revocation change or certificate-store change. A probe with an
unapproved Host failed in TLS with alert 80 before an HTTP result; it is not
counted as a Django Host rejection. The initial direct Host comparison above is
the application evidence. Caddy reuses/manages its existing internal certificate
for .107; no new trust or certificate-generation claim is made.

Credential-free probe traffic was observed at Django's actual socket:

| Ingress | Sent by probe | Delivered to Django |
|---|---|---|
| Caddy HTTPS | XFF `198.51.100.77`, XFP `http` | XFF `192.168.254.107`, XFP `https`, forwarded Host `.107:8444` |
| Vite loopback HTTP | XFF `198.51.100.77`, XFP `https` | Both supplied values preserved |

Caddy sanitizes these tested headers. Vite is a development ingress and preserves
spoofed headers; it must remain loopback-only. Django's existing SSL proxy trust
is unchanged. **Rate-limit trusted proxies remain empty**: no request/header
trust, subnet trust or policy increase was enabled. Requests through these
proxies conservatively share the socket peer's rate budget. Production ingress
and any trusted-proxy change require separate explicit approval.

## Executed validation

Commands below start at repository root unless a frontend directory is stated:

```powershell
# Fresh synthetic clusters/Redis, never operational database migration or reset.
wsl.exe -d Debian --cd /mnt/c/Users/ASUS/Barangay-Information-System -- bash backend/sec01_acceptance.sh -q --tb=short
# From frontend: build includes tsc --noEmit.
npm.cmd run build
npm.cmd test -- --maxWorkers=1
# From root, synthetic APIs and isolated browser profiles only:
node scripts/check_pwa_browser.mjs --mobile-field
node scripts/check_resident_details_browser.mjs
wsl.exe -d Debian --cd /mnt/c/Users/ASUS/Barangay-Information-System -- /home/Adrian/bis-gis/.venv/bin/python -m ruff check scripts/native_dev_service.py
wsl.exe -d Debian --cd /mnt/c/Users/ASUS/Barangay-Information-System -- /home/Adrian/bis-gis/.venv/bin/python -m ruff check backend scripts/native_dev_service.py --output-format concise
npm.cmd run format:check --prefix frontend
git diff --check
```

- Backend: **616 passed in 58.40s**, including ten actual disposable-Redis tests,
  synthetic session/CSRF/permissions/health isolation, authenticated domain reads,
  Redis 429/503/expiry/concurrency/ACL/AOF and GIS revision/idempotency protections.
  Fresh test clusters were stopped; ignored evidence retained.
- Frontend: **466 passed, 72 files, 203.70s**. Initial sandbox run could not read
  esbuild's parent directory; the approved outside-sandbox rerun passed.
- Production build: passed, 2314 modules, Vite build **12.14s**; no frontend source
  changed. No lint or test:e2e package scripts are available.
- Edge synthetic mobile-field harness passed at 320/360/390/412/768/1024/1440px:
  capture/GPS/denial/manual pin/tabs/encrypted preparation/offline reopening,
  pending-command persistence and relocking. Resident details/forms harness passed
  at 320/390/768/1024/1440px, with keyboard/focus, retry, archive/restore and no
  overflow. Neither harness touched the operator's browser profile or live data.
- New lifecycle helper Ruff passed. Whole backend retains **10 existing GIS
  findings** (I001/F401/F811 in multi_device_acceptance, validation_api and
  test_validation_api). Frontend format:check retains **72 existing files**.
  They were not reformatted. Diff whitespace check passed with CRLF advisories.
  The new helper's initial format check requested formatting; only that new file
  was formatted, and its final lint/format checks passed.
- `backend/sec01_acceptance.sh --schema` failed at its deploy precheck because
  its standalone synthetic configuration lacks BIMS_RATE_LIMIT_REDIS_URL (E902).
  Its temporary cluster stopped. Read-only `spectacular --validate` then passed
  using the saved secure native configuration via `.local/base04-schema.py`,
  writing only ignored `.local/base04/schema.yml`. No safeguard was disabled.
- Startup was repeated without changing any service PID. A full guarded
  stop/start cycle then passed, leaving the services below running. During the
  first recovery shutdown, ss briefly displayed a closing listener without an
  owner; the helper failed safely after SIGTERM, before replacement. Bounded
  owner reinspection was added; the subsequent full lifecycle passed.
- Initial inspection helper used dictionary attribute syntax once, corrected
  without configuration changes. Initial WSL/network sandbox probes were denied;
  approved broader read-only/lifecycle execution was used. These failures are
  recorded rather than counted as passes.

## Current service snapshot and access

Final PIDs are updated below after the lifecycle acceptance; they are a snapshot,
not durable identifiers. Always re-run status before process operations.

| Service | Listener | Final PID |
|---|---|---|
| PostgreSQL | WSL 127.0.0.1:55432 | 19617, preserved |
| Redis | WSL 127.0.0.1 / ::1:6379 | 238591, preserved |
| Django | WSL 127.0.0.1:8001 | 240842 |
| Vite | Windows 127.0.0.1:5174 | 73840 |
| Caddy | Windows 192.168.254.107:8444 | 81292 |

Desktop and same-LAN mobile staff URL: **https://192.168.254.107:8444/**.
Residents: `/residents`; GIS: `/gis/properties`; mobile capture: `/field/map`;
manual synchronization: `/field/sync`. Use those paths on the same HTTPS origin.
Windows frontend development only: **http://127.0.0.1:5174/**; backend diagnostic
CSRF only: **http://127.0.0.1:8001/api/v1/auth/csrf/**. Localhost on a phone means
the phone itself. Existing device certificate trust and network reachability must
be verified; no firewall permission was opened by this task.

## Repeatable startup and shutdown

From a normal PowerShell session with the established local service permissions:

```powershell
Set-Location C:\Users\ASUS\Barangay-Information-System
.\scripts\bims-dev.ps1 -Action status
.\scripts\bims-dev.ps1 -Action start
# Explicitly reload a reviewed saved private environment change:
.\scripts\bims-dev.ps1 -Action restart-backend
# Stop only the verified development app/gateway processes, not DB/Redis:
.\scripts\bims-dev.ps1 -Action stop
```

`start` reuses running recognized services; it does not automatically reload an
old Django environment or rebuild dist. Build after frontend source changes:

```powershell
Push-Location .\frontend
npm.cmd run build
Pop-Location
```

The existing native database and Redis are prerequisites, intentionally not
reinitialized or silently reconfigured by this workflow. Inspect before starting
a stopped dependency. The verified existing cluster's status/start procedure is:

```powershell
wsl.exe -d Debian -- /usr/lib/postgresql/18/bin/pg_ctl -D /home/Adrian/bis-gis/test-clusters/run-uUg2n48C/data status
# Only if that exact reviewed cluster is stopped and 55432 is free:
wsl.exe -d Debian -- /usr/lib/postgresql/18/bin/pg_ctl -D /home/Adrian/bis-gis/test-clusters/run-uUg2n48C/data -l /home/Adrian/bis-gis/base04-postgres.log start
wsl.exe -d Debian -- systemctl is-active redis-server
# Only if the existing reviewed service is inactive:
wsl.exe -d Debian -- sudo systemctl start redis-server
```

Database/service start commands were unnecessary and **not executed** in BASE-04;
both dependencies stayed up. Confirm the same private pinned identity before
using these commands in a later session. Never use initdb, setup_local,
setup_existing, migrate, flush or replacement credentials for recovery.

If Wi-Fi IP changes, the workflow stops on a configuration mismatch. Before a
separately reviewed address edit, create private backups; do not print the env:

```powershell
$backupStamp = Get-Date -Format 'yyyyMMdd-HHmmss'
Copy-Item -LiteralPath "$env:USERPROFILE\bims-https\Caddyfile" -Destination "$env:USERPROFILE\bims-https\Caddyfile.base04-backup-$backupStamp"
wsl.exe -d Debian -- cp --preserve=mode,ownership /home/Adrian/bis-gis/native-dev.env "/home/Adrian/bis-gis/native-dev.env.base04-backup-$backupStamp"
```

For repeated environment backups use a unique destination, never overwrite an
earlier recovery point. Preserve valid allowed hosts, add only the actual approved
host, review the Caddy site and bind together, validate Caddy, then coordinate the
app restart. Never set wildcard hosts or clear offline records. This task did
not implement automatic private configuration or certificate trust edits.

## Remaining operator acceptance and recommendation

1. On Windows, open the HTTPS origin without bypassing a certificate warning.
   Sign in with an existing authorized synthetic test account; verify session
   refresh and sign-out. In DevTools, verify the session cookie is Secure,
   HttpOnly and SameSite=Lax, and protected API responses remain private/no-store.
2. With the account's existing permissions, open Residents, GIS properties,
   `/field/map` and `/field/sync`. Confirm actual protected reads and expected
   permission restrictions. Do not grant GIS/health capabilities merely to pass:
   explicit geographic permissions, scope and official boundary remain pending.
3. Inspect Application > Manifest and Service Workers on HTTPS: confirm manifest
   parsing despite the observed missing MIME header, worker activation, public
   shell precache and absence of protected API responses from Cache Storage.
4. On an authorized managed phone on the same LAN, verify existing CA trust,
   HTTPS access, installation, foreground GPS and responsive navigation. Do not
   install a certificate or modify firewall settings without the operator's
   approved procedure. Android/iOS acceptance remains pending.
5. Only in an explicitly synthetic acceptance environment, validate prepared
   seven-day encrypted offline access, lock/expiry, disconnected coordinate
   capture, retained queue, reconnect/manual upload and revision conflict handling.
   Never clear an existing queue or use operational residents for this check.

No live credentials were supplied and no account was created or modified.
HTTP route shells and synthetic browser tests do not close these acceptance
items. Remaining baseline limits include the manifest header/device parsing,
Vite forwarding trust boundary, existing lint/format findings, deploy warnings,
standalone schema-runner Redis prerequisite, production operations, authoritative
GIS, privacy/device-loss and real offline acceptance.

**Completion remains 77.5% (31/40), previous SEC-01B baseline 77.5%, delta 0
percentage points.** Historical 78.75% entries still require tracker reconciliation.
This infrastructure recovery earns no additional production/mobile/offline credit.
Recommended next task: close the authenticated desktop and physical-device
acceptance checklist on the restored HTTPS baseline before further roadmap work.
