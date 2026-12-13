# SEC-01 — API rate limits and login protection

Scope: IAM-007, IAM-002/003 and NFR-SEC-001. Backend security only, authorized by
the attached SEC-01 request on 2026-12-13. Shared decision, traceability and
implementation-status documents are deliberately untouched because another
session is editing them. This backend-local record captures implementation
choices and handoff evidence. No new domain, boundary, retention or legal policy.

Weighted project completion remains **77.5% (31/40), previous 77.5%, change 0
percentage points**. SEC-01 source/local acceptance does not establish production,
physical-device or offline operational acceptance. No commit, push, stash,
reset, merge, branch switch or live configuration change is authorized here.

## Architecture inspected

- Ordinary Django: CSRF token, login and logout (`accounts/views.py`). These
  endpoints are not protected by DRF throttling. The former login counter used
  Django's default process-local cache, IP only, 10 attempts/300 seconds with
  separate add/increment operations, and no Retry-After.
- DRF: session, readiness, schema, overview, health workspace/assessments, audit,
  residents/forms, households/families/occupancies/memberships/housing units,
  map configuration/tiles/household location, and enabled housing-location/GIS
  APIs. Existing server permissions and session CSRF remain authoritative.
- Photograph uploads are multipart `photo` fields on resident create/update;
  photo retrieval is a distinct GET. There is no separate upload route.
- Reports currently use overview aggregates and GIS summary/breakdown reads;
  CSV export is generated in the frontend. No invented report/export API.
- Offline commands use the ordinary `housing-locations/` POST endpoint, an
  operation UUID, expected revision and existing transactional service. There
  is no trusted offline-client header, special batch endpoint or quota bypass.
- No shared cache configuration or Redis dependency existed. Existing Caddy
  examples proxy to loopback and overwrite X-Forwarded-Proto. They are not
  modified. Ingress and backend access must stay private.

## Policy and validated configuration

All windows default to 60 seconds from the first counted attempt. Windows do
not slide on rejection. A window can admit its full budget on either side of
expiry; these are fixed-window limits, not a rolling-window promise.

| Scope / environment variable suffix | Default / window | Identity and application |
|---|---:|---|
| `LOGIN_ACCOUNT` | 5 | NFKC-normalized, case-folded submitted account, across IPs |
| `LOGIN_IP` | 60 | Independent resolved IP, across accounts |
| `ANONYMOUS` | 30 | Resolved IP, API requests except POST login |
| `AUTHENTICATED` | 300 | Session user ID, all API requests |
| `WRITE` | 60 | User ID, POST/PUT/PATCH/DELETE except auth routes |
| `REPORT` | 10 | User ID, GET/HEAD overview, housing-location property-summary and registry-breakdown |
| `PHOTO` | 10 | User ID, resident mutations with a multipart photo file |
| `GIS` | 60 | User ID, housing-location mutations and household-location mutations |

Each suffix above is prefixed by `BIMS_RATE_LIMIT_`. Limits must be ASCII
integers in 1..100000. They are cumulative: a GIS POST consumes general user,
write and GIS budgets; a photo upload also consumes its photo budget. Ordinary
record and photo retrieval does not consume operation budgets. Report paths
are explicit, not inferred from query strings. New expensive endpoints must be
added to the classification and tested.

POST login has its own independent IP budget rather than the anonymous 30
budget, allowing multiple office staff behind one gateway. Authenticated callers
also consume their general user budget. Login budgets count validly shaped
credential submissions before authentication, including successes and failures;
there is no account lookup before admission or reset on successful login.
Malformed payloads and CSRF rejections do not invoke password authentication
or consume account/IP login budgets. Anonymous CSRF preparation retains its
30/IP window; shared-office capacity needs operational measurement.

The 60/IP starting policy permits twelve accounts their full five attempts in
a minute while bounding account spraying. It is not an office sizing guarantee.
Consolidating case variants is intentionally conservative even though current
Django usernames are case-sensitive; it can group separate case-variant names.

| Other environment variable | Default / validation |
|---|---|
| `BIMS_RATE_LIMIT_BACKEND` | `local` when DEBUG, otherwise `redis`; local rejected at startup outside DEBUG |
| `BIMS_RATE_LIMIT_REDIS_URL` | Empty; Redis mode fails closed without it; `redis://` or `rediss://`, no query options/fragments |
| `BIMS_RATE_LIMIT_TRUSTED_PROXIES` | Empty; comma-separated strict IP networks such as `127.0.0.1/32` |
| `BIMS_RATE_LIMIT_WINDOW_SECONDS` | 60; integer 1..3600 |
| `BIMS_RATE_LIMIT_LOCAL_MAX_KEYS` | 10000; integer 1..1000000 |

No environment file was created or changed. Redis connection settings use a
one-second connect/read timeout, 32 connections per process and no client
retries of ambiguous counter mutations. Never print a credential-bearing URL.

## Admission, concurrency and failures

The Django middleware runs after session authentication and checks admission in
`process_view`, before operational views or transactions. It covers ordinary
Django and DRF routes. Existing session authentication is the only runtime auth
scheme. A future token/JWT scheme must move user admission after that scheme's
authentication; middleware cannot identify a future DRF-only token user.

DRF's photo admission runs after DRF authentication, CSRF and permissions and
before serializer image processing or private file/database persistence. The
multipart parser may already create a temporary upload; ingress body limits
and connection controls remain necessary. No ordinary non-atomic DRF throttle
is used as the distributed security boundary.

Redis uses one bounded Lua EVAL per scope group. Each script increments and
assigns expiry atomically; denied attempts never renew expiry. Counters saturate
at the configured limit; all scopes are checked, so an exhausted account still
consumes independent IP attempts. Missing TTLs are repaired without dropping
the existing counter. Retry-After is the ceiling of the longest blocking TTL,
at least one second. Middleware and photo admission happen in separate steps;
an upstream budget remains consumed if a later budget or permission rejects.

Local DEBUG mode serializes counter operations under one process lock and uses
one expiring LocMemCache entry with per-key monotonic expiry. It prunes expired
keys and fails closed at its bounded key capacity rather than evicting live
limits. It is neither cross-process nor restart-persistent protection. Tests
explicitly isolate counters and select this mode per synthetic test, including
native tests with secure-cookie settings. They do not disable throttling.

Keys use scope-separated HMAC-SHA256 of account/IP/user identities with the
application secret. No raw username, IP, password or command body appears in
counter keys or limiter logs. All workers must share the secret and backend;
secret rotation resets effective counter identities. Redis TTLs bound identity
storage; no operational record or resident model is changed.

An exhausted budget produces generic HTTP 429 with whole-second Retry-After.
Backend failure produces generic HTTP 503, without an invented recovery time,
before operational persistence. There is no silent memory fallback. Responses
remain private/no-store. Unknown, inactive and wrong-password accounts retain
the same HTTP 401/body. CSRF, permission and health isolation behavior is retained.
OpenAPI documents 429/503 and Retry-After for documented DRF operations;
ordinary Django auth routes remain outside the existing DRF schema.

## Trusted ingress and production prerequisites

The socket peer is authoritative by default; untrusted X-Forwarded-For,
Forwarded and X-Real-IP are ignored as identity sources. If the peer belongs
to an explicitly configured trusted network, it must supply exactly one valid
IP in X-Forwarded-For. Missing, invalid or comma-separated values return 400.
This supports exactly one sanitizing ingress, not arbitrary proxy chains.
The ingress MUST overwrite X-Forwarded-For from its actual client socket and
strip client-supplied forwarding metadata. Never trust an office-client subnet
as a proxy subnet. Existing TLS forwarding remains governed by
DJANGO_TRUST_PROXY_SSL_HEADER and the private ingress's protocol overwrite;
SEC-01 does not authorize public backend exposure or modify that deployment.

Before production:

1. Install `backend/requirements-security.txt` in the application's virtualenv;
   the main dependency lock is unchanged. Redis is an explicit optional extra.
2. Provide a private shared Redis primary, authenticated ACLs, TLS where required,
   dedicated capacity and `noeviction`. Evicting counters weakens limits; OOM or
   service failures must deny requests. Redis restarts/failovers can lose counters
   and need operational acceptance. Multi-primary/active-active and Redis
   Cluster clients are not supported by this adapter.
3. Set a secret Redis URL and common settings on every worker. Allow the client's
   connection handshake and EVAL/GET/SET/PTTL/PEXPIRE/INCR commands; restrict key
   access to the SEC-01 namespace. Never log URLs, payloads or raw limiter IDs.
4. Configure only the actual ingress peer networks and verify its XFF overwrite,
   TLS forwarding, shared-office behavior and inability to connect directly to
   the backend. Without trusted proxy configuration proxied users share the
   gateway's conservative IP budget.
5. Run actual Redis multi-worker concurrency, TTL, ACL, noeviction, restart and
   outage acceptance and tune policy from approved staff/device measurements.

`manage.py check --deploy` rejects local protection (`security.E901`), missing
Redis URL (`security.E902`) or missing client (`security.E903`). These checks
inspect configuration only and do not assert Redis reachability or durability.
No Redis service, paid service or live deployment was provisioned or modified.
Application limits are not complete DDoS protection; ingress connection/body
limits, network access controls and monitoring remain necessary.

## Offline compatibility and frontend follow-up

Read-only inspection: `locationCommand.ts`, `locationRetry.ts`,
`locationBatchSync.ts`, `offlineVault.ts`, `OfflineRecords.tsx`,
`features/field/FieldWorkspace.tsx` and their existing
contracts. Manual uploads are sequential. Each command also requires readiness,
authorization and CSRF requests; these consume the general budget, so 60 GIS
mutations is a ceiling, not a guaranteed 60 successful syncs plus arbitrary reads.

429 is not one of the retry helper's 502/503/504 retries. It stops the batch
before command confirmation/removal, keeping the failed and remaining encrypted
commands. Successful earlier commands remain confirmed. UUIDs, expected
revisions, property ordering, explicit authorization, PIN, expiry, foreground
guards and conflict behavior are unchanged. A later explicit manual retry uses
the same UUID. No automatic background retry or offline header exemption.

No frontend change is required for data safety before enabling these limits.
For better usability, a separate frontend increment should carry the integer
Retry-After from Axios 429 responses into the interrupted-sync UI, show a
specific retry-later message/countdown and keep manual retry disabled until
that delay expires. It must preserve encrypted operations, UUID/order,
foreground/lock/session guards and explicit staff upload authorization. Add
429-on-upload and 429-on-readiness/session/CSRF tests asserting no command is
removed and no immediate/background retry occurs. This was not implemented or
claimed as physical-device acceptance in SEC-01.

## Validation evidence

Synthetic tests
use fresh random-port loopback PostgreSQL/PostGIS clusters, never operational
databases. The SEC-01 acceptance wrapper snapshots backend, existing helper
scripts and the public boundary fixture required by existing backend tests;
it excludes frontend application source, shared docs and untracked artifacts.

Final native regression: **606 passed in 33.39 seconds**. This includes existing
authentication/CSRF, health/role/permission, registry, GIS revision/idempotency and
database guard suites plus SEC-01 tests. The final full run includes the Django
`check` and `spectacular --validate` management commands inside dedicated tests.
The deploy-command test asserts the local-mode deployment blocker, rather than
suppressing it. An earlier focused security/authentication run passed 83 tests;
the final full run includes later malformed-username checks too.

SEC-01 coverage includes limits below/above budget, expiration and decreasing
Retry-After, per-user and independent account/IP limits, shared office users,
case normalization, spoofed headers, trusted proxy addresses, 40 concurrent local
admissions and 20 concurrent HTTP login attempts, no fallback on cache failure,
generic credential failures, invalid settings, write/report/photo/GIS budgets,
upload rejection before private file persistence, and no database writes on
rejected GIS commands. Replay keeps the original operation ID, creates no
duplicate, preserves supersession history and still rejects a stale revision.
Redis adapter invocation/failure behavior is mocked; real Redis Lua execution,
multi-worker admission and Redis failure/restart behavior are **not verified**.

Executed PowerShell commands (repository root):

```powershell
# Final full native regression; fresh synthetic PostGIS cluster.
wsl.exe -d Debian -- bash -lc 'cd /mnt/c/Users/ASUS/Barangay-Information-System && bash backend/sec01_acceptance.sh -q --tb=short'

# Earlier focused run: 83 passed.
wsl.exe -d Debian -- bash -lc 'cd /mnt/c/Users/ASUS/Barangay-Information-System && bash backend/sec01_acceptance.sh common/test_rate_limits.py common/test_rate_limit_operations.py accounts -q --tb=short'

# Isolated schema pipeline: migrations/state and ordinary check passed;
# check --deploy failed as required on missing Redis URL/client.
wsl.exe -d Debian -- bash -lc 'cd /mnt/c/Users/ASUS/Barangay-Information-System && bash backend/sec01_acceptance.sh --schema'

# Whole backend lint: 10 existing findings, listed below.
.\.tools\python-embed\python.exe scripts/embedded_runner.py -m ruff check backend --output-format concise

# Every modified/new SEC-01 Python file: passed.
.\.tools\python-embed\python.exe scripts/embedded_runner.py -m ruff check backend/common/rate_limit_settings.py backend/common/rate_limits.py backend/common/rate_limit_middleware.py backend/common/rate_limit_throttles.py backend/common/rate_limit_schema.py backend/common/security_checks.py backend/common/test_rate_limits.py backend/common/test_rate_limit_operations.py backend/accounts/apps.py backend/accounts/views.py backend/accounts/tests.py backend/conftest.py backend/config/settings.py

git diff --check -- backend
git diff --check
```

The native schema pipeline stopped at `check --deploy`: `security.E902` (missing
Redis URL) and `security.E903` (missing redis-py), with existing `security.W004`
(HSTS) and `security.W008` (HTTPS redirect) warnings. Its subsequent OpenAPI
step did not run; **OpenAPI validation passed separately in the final regression**.
No model/migration changes were detected; fresh isolated migrations succeeded.

Whole-backend Ruff findings are pre-existing and left intact:
`gis/multi_device_acceptance.py` (I001), `gis/validation_api.py` (I001), and
`gis/test_validation_api.py` (I001, two F401 and five F811). Changed-file Ruff and
Git whitespace validation passed. Git also reports the existing LF-to-CRLF
conversion notice for `accounts/tests.py`; it is not a whitespace error.

Earlier unsuccessful attempts are not concealed: Windows isolated PostgreSQL
initdb failed on restricted-token/directory creation; un-escalated WSL access
was denied; an initial shell-quoted Redis availability probe failed to parse.
Native execution then worked through the existing approved WSL environment.
The first backend-only full snapshot lacked a required helper; the next run
had 601 passes, one missing-public-fixture failure and one teardown error from
a transaction-test flush correctly rejected by protected GIS TRUNCATE guards.
The wrapper now includes those existing test inputs and the concurrent login
test uses read-only worker queries without a flush. No guard or assertion was
weakened. A subsequent full run passed 602 tests; final source passed 606.

The native environment has neither redis-server nor redis-py. No package or
infrastructure installation was performed. Frontend suites/browser tests were
not run during concurrent frontend development; offline client findings are
source-level compatibility analysis plus native backend command-contract tests,
not new 429 browser/device acceptance.

## Exact change inventory and diff summary

Modified tracked files (3):

- `backend/accounts/views.py`: independent atomic login budgets and rejection
  responses; reject malformed Unicode/NUL usernames before database lookup.
- `backend/accounts/tests.py`: update the existing login test from the old ten
  attempts to the approved five-account-attempt policy; no assertion removed.
- `backend/config/settings.py`: validated policy, common middleware, photo
  throttle and OpenAPI response hook.

Created files (13, left untracked for review as requested):

- `backend/accounts/apps.py`: register offline deployment checks.
- `backend/common/rate_limit_settings.py`: environment validation/defaults.
- `backend/common/rate_limits.py`: HMAC keys, atomic Redis/local adapters,
  bounded expiry, generic 429/503 responses.
- `backend/common/rate_limit_middleware.py`: common API admission, IP trust and
  explicit operation policy.
- `backend/common/rate_limit_throttles.py`: photo upload admission.
- `backend/common/rate_limit_schema.py`: documented 429/503 responses.
- `backend/common/security_checks.py`: production configuration blockers.
- `backend/common/test_rate_limits.py`: settings, concurrency, IP/login,
  failures, scope classification, checks and schema tests.
- `backend/common/test_rate_limit_operations.py`: actual session requests,
  writes/photos/GIS persistence and replay tests.
- `backend/conftest.py`: explicit per-test synthetic counter isolation.
- `backend/requirements-security.txt`: optional pinned Redis client dependency.
- `backend/sec01_acceptance.sh`: repeatable limited-source native test snapshot.
- `backend/SEC01.md`: backend-local policy, decisions and validation handoff.

Tracked backend diff: 3 files, **31 insertions and 12 deletions**; the 13 new
files above are additional and therefore absent from ordinary `git diff --stat`.
No frontend, shared documentation, infra or existing helper script was modified
by SEC-01. Existing user edits and the untracked artifacts directory remain
outside this increment. Nothing is staged, committed or pushed.

Production blockers remain Redis provisioning/client installation, actual Redis
atomicity/expiry/outage/restart and multi-worker acceptance, ingress trust/header
verification, existing HTTPS hardening, operational policy sizing and physical
device/offline acceptance. **SEC-01 implementation and supported local tests are
complete; production deployment is not approved or verified.**
