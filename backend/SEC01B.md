# SEC-01B — native Redis integration and local acceptance

Date: 2026-12-13 (Asia/Manila). Local infrastructure changes and one Django
restart were explicitly approved in the SEC-01B conversation. Production
deployment, Caddy changes, operational record writes and Git mutations were not.

## Outcome and scope

The native Redis dependency blocker is resolved. Redis is active and enabled;
Django uses its authenticated Redis adapter with DEBUG disabled. CSRF returns
200 directly on 8001 and through the existing Vite proxy on 5174, with Secure
cookies and `Cache-Control: private, no-store`. No application rate-limit value,
authentication, CSRF, permission or offline policy was changed.

Full native backend regression: **616 passed in 55.04 seconds**, including ten
new actual Redis tests. The prior reported SEC-01 run was 606. The final ACL
restriction was subsequently verified by the focused ten-test run (see below).
Tests used fresh synthetic PostgreSQL/PostGIS clusters and disposable Redis
processes, never the operational database or a shared Redis flush/outage.

Weighted completion remains **77.5% (31/40), previous 77.5%, change 0 percentage
points**, using the current SEC-01 baseline. Historical status entries contain
different scores and still require tracker reconciliation. Local Redis acceptance
earns no production, physical mobile, official GIS or offline operational credit.

## Inspected environment and installed dependencies

- Existing Debian WSL: Debian 13.5 / trixie, WSL 3.0.5.0, PID 1 systemd;
  system state running. Existing Python virtualenv verified at
  `/home/Adrian/bis-gis/.venv`, Python 3.13.5.
- Debian `redis-server` and `redis-tools`: `5:8.0.2-3+deb13u3`, Redis 8.0.2.
  Installed with `apt-get update` and `apt-get install -y redis-server redis-tools`.
  Additional Debian packages: libatomic1 14.2.0-19, libjemalloc2 5.3.0-3,
  liblzf1 3.6-4+b3. No existing packages were upgraded.
- Python `redis==6.4.0`, installed using that virtualenv's
  `python -m pip install -r backend/requirements-security.txt`; `pip check` passed.
- PostgreSQL remained on loopback 55432 and was not restarted, migrated or
  reconfigured. Django's existing native launcher verified pinned cluster identity
  and migration state without applying migrations.
- Before installation, neither Redis executable nor redis-py existed; 6379 was
  free. Existing Django listener was PID 237141, loopback 8001, this checkout.
  One coordinated restart replaced it with PID 239150 after ensuring the port
  was free. No duplicate backend was started.

## Local Redis architecture

Dedicated Debian `redis-server.service`, systemd enabled, bound only to
`127.0.0.1` and `::1` on 6379. Protected mode remains enabled. No Redis LAN or
public listener was created. Redis's default ACL user is disabled.

The named application ACL is restricted to `~bims:{sec01}:v1:*` and the actual
counter commands `EVAL GET SET PTTL PEXPIRE INCR`, plus `CLIENT SETINFO` for
redis-py connection metadata. Authentication is required. Database zero is used;
`SELECT` is denied. CONFIG, ACL, FLUSHDB, FLUSHALL, DEL, other namespaces and Lua
attempts to bypass key/command restrictions are denied. The application cannot
administer Redis. A separate operator ACL credential is root-only and is never
placed in the application environment. ACL passwords are stored as SHA-256
hashes in a root:redis 0640 ACL file. Authentication behavior and Lua restrictions
follow [Redis ACL semantics](https://redis.io/docs/latest/operate/oss_and_stack/management/security/acl/).

`maxmemory 128mb` (134217728 bytes), `maxmemory-policy noeviction`. Inspection
showed about 7.6 GiB WSL memory and 5.4 GiB available; 128 MiB is a conservative
local counter allocation, not a production capacity estimate. It is not a hard
limit on total Redis process RSS, persistence buffers or disk use. Synthetic OOM
acceptance returned HTTP 503 without evicting existing counters. See
[Redis eviction behavior](https://redis.io/docs/latest/develop/reference/eviction/).

AOF is enabled with `appendfsync everysec`; scheduled RDB snapshots are disabled.
Live AOF write/rewrite status was `ok`, eviction count zero. Graceful restart of
the disposable instance preserved unexpired counters and their deadlines;
expired counters did not return after downtime. Django restart alone does not
reset Redis counters. A crash/power loss can lose roughly the latest second of
writes, and disk failure, lost AOF, secret rotation or reinstall can reset effective
budgets. Crash/failover durability was not tested. AOF files can retain historical
hashed key operations until rewrite; expiry bounds live counters, not immediate
disk erasure. Monitor AOF growth and free disk space. This is local development
durability, not high availability or an approved retention policy. See
[Redis persistence tradeoffs](https://redis.io/docs/latest/operate/oss_and_stack/management/persistence/).

## Files changed or created in this increment

Repository source/documentation:

- `backend/common/test_rate_limits_redis.py` — ten native actual Redis tests.
- `backend/SEC01B.md` — this report and operational instructions.
- Append-only SEC-01B entries in `docs/DECISIONS.md`,
  `docs/REQUIREMENTS_TRACEABILITY.md`, `docs/IMPLEMENTATION_STATUS.md`.

Native infrastructure/private files (outside Git):

- `/etc/redis/redis.conf` — appended reviewed local overrides; distribution
  configuration backed up as `redis.conf.sec01b-backup-20261213T015200Z`.
- `/etc/redis/bims-users.acl` — restricted authenticated users.
- `/root/bims-redis-operator.secret` — root-only 0600 operator credential.
- `/home/Adrian/bis-gis/native-dev.env` — appended only Redis backend and secret
  connection URL, preserving existing content and 0600 permissions.
- Native environment backup:
  `/home/Adrian/bis-gis/native-dev.env.sec01b-backup-20261213T015200Z`, 0600,
  owned by the original native user.
- `/home/Adrian/bis-gis/sec01b-django.log` — private 0600 replacement process log.
- Package-managed Redis files, systemd enablement links and Redis-managed
  persistence/log files; redis-py installed in the existing virtualenv.

Ignored, credential-free one-time orchestration helpers were created under
`.local/`: `sec01b-configure.py`, `sec01b-runtime.py`, `sec01b-audit.py`,
`sec01b-tighten.py`. They describe this approval-scoped session, are not a
general deployment tool and must not be blindly rerun. Private file contents
and credentials were never printed. Synthetic acceptance workspaces remain
under `/home/Adrian/bis-gis/sec01-*`; their disposable services were stopped.

No frontend, artifacts, Caddy, PostgreSQL, domain model, migration or runtime
application Python file was changed by SEC-01B. Pre-existing working source and
concurrent edits remain unstaged. No stage/commit/push/merge/reset/stash/switch.

## Actual acceptance

The new fixture starts only random-port loopback Redis with random synthetic
credentials and production-shaped minimal ACLs. Every test gets its own process
and directory. It never connects to port 6379, flushes a shared database, or stops
the live Redis service. Existing regression fixtures still explicitly use their
test-only local limiter; the new tests explicitly override it with real Redis.

Verified against Redis 8.0.2 and redis-py 6.4.0:

1. Actual adapter Lua execution, saturation at five admissions, decreasing TTL,
   rejection without extending expiry, expiration and re-admission.
2. Forty attempts across four independent processes: exactly five admissions.
3. Independent account/IP budgets, including IP consumption for a blocked
   account, and independent authenticated-user budgets.
4. Actual HTTP 429 and integer Retry-After; missing TTL repaired without resetting
   the saturated counter.
5. Unauthenticated access and forbidden command/key/Lua/database-selection denial.
6. Actual Redis outage: HTTP 503, no Retry-After, private/no-store, no local
   fallback; same application client recovered after the disposable Redis restart.
7. Graceful AOF restart preserved live counters and elapsed expiry.
8. Noeviction memory exhaustion: HTTP 503, retained existing counter, zero
   evictions; recovery after disposable memory capacity was restored.
9. Synthetic HTTPS login with CSRF enforcement and Referer; authorized session,
   overview/dashboard, residents, housing units, locations and GIS config reads.
   Ordinary unprivileged resident reads denied; generic superuser health access
   denied; explicitly assigned health worker admitted only to health workspace.
10. Real-Redis GIS 429/outage rejection, actual expiry then idempotent replay,
    correction history and stale revision HTTP 409; rejected writes append no
    revision. Encrypted frontend queues were not changed or newly browser-tested.

Executed from repository root (PowerShell):

```powershell
# Full backend, fresh synthetic PostgreSQL/PostGIS and per-test disposable Redis.
wsl.exe -d Debian -- bash -lc 'cd /mnt/c/Users/ASUS/Barangay-Information-System && bash backend/sec01_acceptance.sh -q --tb=short'
# Focused final ACL acceptance.
wsl.exe -d Debian -- bash -lc 'cd /mnt/c/Users/ASUS/Barangay-Information-System && bash backend/sec01_acceptance.sh common/test_rate_limits_redis.py -q --tb=short'
# Source checks (only the new file was formatted).
wsl.exe -d Debian -- bash -lc '/home/Adrian/bis-gis/.venv/bin/python -m ruff check /mnt/c/Users/ASUS/Barangay-Information-System/backend/common/test_rate_limits_redis.py --output-format concise'
wsl.exe -d Debian -- bash -lc '/home/Adrian/bis-gis/.venv/bin/python -m ruff check /mnt/c/Users/ASUS/Barangay-Information-System/backend --output-format concise'
git diff --check
```

Full run: **616 passed in 55.04s**, no failures/skips. Post-format focused run:
**10 passed in 8.83s**. Final SELECT-denial run: **10 passed in 9.44s**, zero skips.
The full suite includes existing system-check/OpenAPI validation tests,
authentication, CSRF, permissions, health isolation, GIS and idempotency/revision
safeguards. No schema change was introduced.

Native launcher checks and `manage.py check --deploy` passed with the existing
`security.W004` (HSTS) and `security.W008` (HTTPS redirect) warnings. Redis
configuration errors E902/E903 are resolved. New-file Ruff passes. Whole-backend
Ruff retains ten existing findings in `gis/multi_device_acceptance.py`,
`gis/validation_api.py`, `gis/test_validation_api.py` (I001/F401/F811); unrelated
files were not fixed. Python `pip check` passed.

Initial focused run: eight passes and one failed test because synthetic HTTPS
login omitted its Referer. The test was corrected, with no security relaxation.
Two new-file E501 lint findings were fixed by formatting. A live audit display
conversion failed once and succeeded after correcting only the helper display.
Initial WSL/LAN sandbox access was denied; approved broader execution was used.

During final ACL minimization, the one-time helper initially called redis-py's
ACL updater without `enabled=True`; its default disabled the application ACL
user in memory and a subsequent adapter probe failed closed. The helper was
corrected to explicitly preserve the enabled state. Live authentication and ACL
denials then passed; Django recovered without a second restart. The on-disk ACL
retained `on` throughout. No fallback or broader command permission was introduced.
An attempted inline source-inspection command also failed shell parsing without
executing. These transient local failures are not counted as acceptance passes.

## Live integration and remaining blockers

Native launcher identity/migration-state checks, ordinary checks, deploy checks,
and a synthetic adapter connectivity probe passed. One approved Django restart
completed; no PostgreSQL/PostGIS interruption. HTTP probes printed only status,
cache policy and Secure-cookie presence, never response bodies/tokens/cookies.
CSRF was **200** on both localhost:8001 and localhost:5174.

Current Caddy configuration routes API directly to 127.0.0.1:8001 and overwrites
X-Forwarded-Proto with https. Vite routes `/api` to its configured backend and
has an explicit backend-unavailable 503 handler. Caddy currently listens on
192.168.254.111:8444; Windows reports current Wi-Fi IPv4 192.168.254.107.
Certificate-validating HTTPS probes using the existing public Caddy root CA
received ECONNRESET for root, CSRF, session and GIS config. No certificate bypass,
Caddy edit, network rebinding or duplicate gateway startup was attempted.

Trusted rate-limit proxy networks remain empty: no whole subnet or forwarding
header trust was introduced. End-to-end ingress sanitization was not accepted
because HTTPS could not be reached. Proxied users therefore conservatively share
the socket peer's IP budget. Resolving the Caddy binding requires separate approval
and subsequent forwarding/HTTPS validation before changing trusted proxies.

Authentication and authorized retrieval passed against synthetic test data and
real isolated Redis/PostGIS. No live login or operational resident retrieval/write
was attempted; final authenticated browser acceptance remains with the user.
Physical Android/iOS, disconnected capture/sync, authoritative GIS scope/boundary,
privacy/device-loss acceptance, production ingress, capacity, monitoring, backup,
Redis crash/failover and operational ownership remain open. Local Redis success
does not establish production readiness.

## Service operation and Django restart

PowerShell, for the existing approved local environment:

```powershell
wsl.exe -d Debian -- systemctl is-active redis-server
wsl.exe -d Debian -- systemctl is-enabled redis-server
wsl.exe -d Debian -- sudo systemctl start redis-server
wsl.exe -d Debian -- sudo systemctl stop redis-server
wsl.exe -d Debian -- sudo systemctl status redis-server --no-pager
```

Stopping Redis deliberately makes protected APIs return 503. The service starts
when this systemd-enabled Debian WSL distribution boots; this does not by itself
start WSL or Django when Windows logs in. No Windows scheduled task was created.
Do not use the application credential for administration or pass secrets in CLI
arguments. Unauthenticated `redis-cli PING` is expected to fail.

For future Django restart, inspect `ss -ltnp 'sport = :8001'` inside Debian, verify
the owning process belongs to this checkout, and stop only that Django process
with SIGTERM (or Ctrl+C in its owning terminal). Wait for the port to be free.
Do not terminate PostgreSQL, Redis or unknown Python processes. Then use:

```powershell
wsl.exe -d Debian -- bash -lc 'cd /mnt/c/Users/ASUS/Barangay-Information-System && BIMS_NATIVE_ENV_FILE=/home/Adrian/bis-gis/native-dev.env bash scripts/start-gis-dev.sh --check'
wsl.exe -d Debian -- bash -lc 'cd /mnt/c/Users/ASUS/Barangay-Information-System && BIMS_NATIVE_ENV_FILE=/home/Adrian/bis-gis/native-dev.env bash scripts/start-gis-dev.sh'
```

Run in a clean shell without stale exported BIMS settings: the existing loader
uses `setdefault`. Do not source or print the private file. Never run the second
command while an existing listener owns 8001. The launcher checks existing
migration state; it does not apply migrations. The approved restart in this session
used the equivalent Python launcher, a private log and preserved existing process
environment, updating only the reviewed native configuration.

## Rollback instructions (not executed)

Rollback removes working Redis protection and returns DEBUG-disabled APIs to
fail-closed 503. It must never enable DEBUG or local fallback. Prefer keeping
Redis available while investigating issues. Coordinate Django shutdown first.

Restore the private environment backup only after comparing current variable
names and preserving any later operator changes; do not blindly replace a file
modified after this handoff. In Debian, after that review:

```bash
install -m 600 /home/Adrian/bis-gis/native-dev.env.sec01b-backup-20261213T015200Z /home/Adrian/bis-gis/native-dev.env
```

Run as Adrian to preserve owner, then restart only Django as above. The restored
configuration lacks the Redis URL, so SEC-01 correctly reports its dependency
blocker. To retire Redis after confirming it has no other consumers, stop/disable
only `redis-server.service`. Preserve AOF, ACL and credential files privately for
review; do not flush, purge packages or delete persistence as routine rollback.
The distribution config backup predates authentication: **never start Redis using
that backup alone**, because it would restore unauthenticated local access.
Restore it only with the service stopped and a separately reviewed secure config.
Removing redis-py is unnecessary; if required later, review consumers before
uninstalling. No database rollback, migrations or operational data changes apply.
