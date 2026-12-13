# DEP05 Railway demonstration implementation and operator report

2026-12-13; presentation target 2026-12-14. Source prepared only. No cloud
resource, operational database, local environment, branch, commit or push changed.
Completion stays **77.5% (31/40), previous 77.5%, delta 0 percentage points** in
the original offline/GIS upgrade scope; this is not cloud or production acceptance.

## Inspection and scope

Branch `release/presentation`, HEAD `174304f6004c123368421f62dc72002da5396c1d`
matched the request. Initial worktree contained only untracked `artifacts/`,
preserved. Read AGENTS, SRS, architecture, decisions, traceability, review/development
workflow, deployment preflight and synthetic seed documentation. Inspected settings,
URLs, readiness, security checks, rate middleware/settings/adapter, dependency lock,
safe environment example, Vite/package lock, PWA build plugin/API/service worker,
Caddy templates, migration inventory and disposable acceptance runners. No private
environment file was read. The authenticated readiness endpoint cannot serve an
unauthenticated Railway health checker. Existing same-origin API and public-shell
service worker contracts are preserved. Migration graph consistency passed on a
fresh native PostGIS database. No migration files changed.

## Architecture and files

One image builds frontend with `npm ci` and the existing PWA build plugin. A
Python Debian runtime includes GDAL/GEOS/PROJ, the reviewed requirements lock,
restricted Redis adapter and pinned Gunicorn. Caddy binary is copied from its
versioned official image. Base image tags and apt package versions are not digest
locked; image construction and registry availability remain unverified.

Railway TLS -> HTTP Caddy `$PORT` -> loopback Gunicorn `127.0.0.1:8000`.
Caddy serves only `/srv/frontend`; private media has no file-server route.
`/api` and all descendants always reach Django, including API 404 responses.
Missing asset files return 404, while direct SPA routes fall back to index.html.
The JSON API has no enabled Django admin/static UI, so `/static` is denied;
collectstatic is not needed for this runtime. PWA code and manifest use no-cache
revalidation and explicit MIME types. Existing encrypted offline/PIN/expiry and
manual sync behavior remains unchanged; no private API cache is added.

Created files:

- `Dockerfile`, `.dockerignore`, `railway.json`.
- `backend/requirements-production.txt`, `backend/config/railway_settings.py`.
- `infra/railway/Caddyfile`, `entrypoint.sh`, `supervise.py`.
- `backend/common/deployment_health.py`, `backend/common/test_railway.py`,
  `scripts/check_railway_caddy.py`.
- This report, `docs/DEP05_RAILWAY.md`.

Updated `.gitattributes` to enforce Linux deployment script LF.
Updated documents: DECISIONS, ARCHITECTURE, REQUIREMENTS_TRACEABILITY,
IMPLEMENTATION_STATUS and RUNNING. Ignored `.local/dep05_*` helpers/logs remain
local validation artifacts. Existing user artifacts are untouched.

## Security and trust decisions

Local settings remain unchanged; the image selects `config.railway_settings`.
It rejects DEBUG, disabled GIS, missing HTTPS proxy opt-in, absent/malformed/wildcard hosts,
weak deployment secrets, missing/shared-counter misconfiguration, non-bims Redis
users or empty passwords, configured client
proxy networks and a different media path. Secure session/CSRF cookies and normal
CSRF middleware remain enabled. Same-origin HTTPS needs no CSRF_TRUSTED_ORIGINS
exception. HTTPS redirects and one-hour HSTS are enabled. Include-subdomains and
preload remain disabled deliberately; Django emits W005/W021. Startup blocks
system-check errors, not these two warnings. No warning is globally silenced.

Caddy discards Forwarded/X-Real-IP/X-Forwarded-Host and overwrites scheme and XFF.
Django does not trust XFF: anonymous/login-IP limits therefore share the loopback
identity. This conservative demo limitation can cause office-wide 429s; account
and authenticated-user limits still work. Do not set broad Railway/private CIDRs
or trust client-supplied headers to fix it. Live edge source addresses, TLS-only
entry and overwrite behavior must be verified before designing client-IP trust.
A spoofed scheme cannot reach Django through Caddy. Gunicorn's own forwarded-IP
trust is empty; Django trusts the sanitized scheme from its private Caddy hop.
No additional direct Gunicorn port/public TCP service is permitted.

The container starts briefly as root only to set ownership/mode on the dedicated
mounted directory, then execs gosu UID/GID 10001 for checks and both servers.
It rejects a symlink at the media root and never recursively changes existing
files. Existing incompatible ownership causes a failure requiring reviewed repair.
RAILWAY_VOLUME_MOUNT_PATH must equal PRIVATE_MEDIA_ROOT; missing mount metadata
fails startup rather than silently writing ephemeral photos. This marker is an
operator/platform assertion, not independent attestation of volume durability.

Startup checks migrations without applying them. The supervisor terminates process
groups when either child exits, escalates to SIGKILL after 25 seconds and returns
failure; SIGTERM permits graceful Gunicorn shutdown. No shell backgrounds servers.
Health checks use a separate loopback server: a successful bounded Django worker
HTTP response with exact fixed body, database SELECT 1 and restricted Redis GET of `bims:{sec01}:v1:health`. No counter mutation, PING/admin
ACL requirement or rate-limit exemption is added to application APIs. Only generic
status JSON is public. The public probe uses no staff session; its internal HTTP
request traverses Django middleware with a validated configured Host and no cookies.
The worker-only path accepts loopback GET and is denied by Caddy. Normal APIs retain
their authentication, CSRF and rate-limiting protections without exemptions. Health confirms Redis reads,
not EVAL/expiry ACLs or eviction/AOF configuration. Verify these separately using
the already restricted account without changing infrastructure. No query/access
log containing resident URLs is enabled by the supervisor.

## Railway service configuration (operator steps, not executed)

1. In project `alluring-embrace`, environment `production`, prepare one application
   service `bims-demo` from the reviewed repository root. Do not alter database or
   Redis services, their volumes or networking. Do not enable paid upgrades.
2. Use root Dockerfile and root `railway.json`; one replica, restart ON_FAILURE
   with three retries, health path `/healthz`, timeout 120 seconds. Keep image
   ENTRYPOINT; do not set a runserver/npm/Vite start-command override. Leave
   automatic deployments disabled until source/publishing review is complete.
3. Attach a dedicated private application media volume at `/data/private-media`.
   This is separate from existing PostgreSQL/Redis volumes. Confirm existing plan
   allowance; stop if attachment would purchase/upgrade resources. Mount must be
   present at runtime; the image checks Railway's injected mount-path marker.
4. Configure variables below, generate an application HTTPS domain and target
   Caddy port 8080. Expose only that HTTP port behind Railway TLS. No DB/Redis TCP
   proxy, direct Gunicorn domain or media static mapping. Preserve private services.
5. Review backup/recovery and explicit migration steps before first rollout. No
   migration pre-deploy command is included by default; pending migrations fail
   normal startup. After separately approving execution, Railway's pre-deploy field
   can run `python manage.py migrate --noinput`. It has private networking but no
   volume, which is sufficient for migrations. Do not put seeds/admin creation there.

Railway docs checked 2026-12-13: [healthchecks](https://docs.railway.com/deployments/healthchecks),
[variables](https://docs.railway.com/variables/reference),
[volumes](https://docs.railway.com/volumes),
[pre-deploy commands](https://docs.railway.com/deployments/pre-deploy-command).
Healthchecks use `healthcheck.railway.app`; that public request reaches the separate
probe. The internal worker request uses a configured allowed host, so the Railway
probe hostname need not be added to Django allowed hosts. Railway checks deployment readiness,
not continuous post-deployment monitoring. A mounted volume entails redeploy downtime.

## Exact variable mapping

Reference syntax below is supported by Railway, but existing service display names
and exported variable keys were not inspected through an authenticated cloud session.
Examples assume database service **Postgres** and cache service **Redis**. Confirm
those exact names and keys in the project; substitute the actual service name in
each expression. Do not copy a public DATABASE_URL or Redis administrator URL.

| Variable | Value / reference |
| --- | --- |
| DJANGO_SETTINGS_MODULE | `config.railway_settings` (image default) |
| DJANGO_SECRET_KEY | New independent random secret, at least 50 characters and 12 distinct characters; no whitespace/known placeholder markers; private runtime variable |
| DJANGO_DEBUG | `false` |
| DJANGO_ENABLE_GIS | `true` |
| DJANGO_ALLOWED_HOSTS | `${{RAILWAY_PUBLIC_DOMAIN}}` after domain generation, or exact chosen hostname; no scheme, port or wildcard |
| DJANGO_TRUST_PROXY_SSL_HEADER | `true`, only under the verified edge/Caddy topology |
| POSTGRES_DB | `${{Postgres.PGDATABASE}}` |
| POSTGRES_USER | `${{Postgres.PGUSER}}` (confirm intended application role) |
| POSTGRES_PASSWORD | `${{Postgres.PGPASSWORD}}` |
| POSTGRES_HOST | `${{Postgres.RAILWAY_PRIVATE_DOMAIN}}` |
| POSTGRES_PORT | `5432` (confirm existing private listener) |
| BIMS_RATE_LIMIT_BACKEND | `redis` |
| BIMS_RATE_LIMIT_REDIS_URL | `redis://bims:${{Redis.BIMS_REDIS_PASSWORD}}@redis.railway.internal:6379/0` subject to encoding caveat below |
| BIMS_RATE_LIMIT_TRUSTED_PROXIES | Empty, required by this deployment profile |
| PRIVATE_MEDIA_ROOT | `/data/private-media` |
| PORT | `8080` (Caddy uses the actual supplied value) |
| RAILWAY_VOLUME_MOUNT_PATH | Platform-injected `/data/private-media`; do not manually fake it |

Redis password interpolation is safe only if the stored password is URL-safe.
Otherwise percent-encode the password component offline and set the complete
restricted-user URL privately; reference interpolation does not URL-encode it.
Never print the resulting URL. The actual password and service variable visibility
must be confirmed by the operator; no existing Redis password is changed here.
No build ARG or environment file supplies credentials to the image. Keep GIS
provider keys absent unless a separately reviewed public browser key is required.

## Migrations, administrator and synthetic data

All commands below execute **inside the selected application image/container**,
working directory `/app/backend`, with its reviewed cloud runtime environment.
PowerShell operators can open the selected Railway SSH session, then issue these
literal commands. `railway run` is not a substitute: it runs locally and may not
reach private DNS. Never use the local operational environment for these steps.

First verify the selected project/environment/service and database identity
independently, confirm synthetic-only contents and take a coordinated reviewed
backup of database and media. Ensure migration permissions/PostGIS extension are
sufficient; do not grant privileges or modify provisioned infrastructure blindly.
Review:

```text
python manage.py check --deploy
python manage.py showmigrations --plan
python manage.py migrate --plan
```

Only after execution approval, use the pre-deploy field described above or an
explicit one-off application-container command:

```text
python manage.py migrate --noinput
python manage.py migrate --check
```

For a first deployment that cannot boot before schema installation, use the
reviewed pre-deploy command; it runs before ordinary startup/migration checks.
No application endpoint is opened by the migration command. Remove/retain that
field only under the operator's migration policy. Never migrate during image build.

After startup, create an administrator interactively, never through variables,
image layers, ordinary startup or automatic deployment hooks:

```text
python manage.py createsuperuser
```

Use a fresh password entered at the prompt. No Django admin webpage is enabled;
this account signs into the existing staff UI. Sensitive GIS capabilities still
need explicit reviewed grants; health/case access is not inferred from generic
administration. Verify staff roles with existing approved role procedures.

**Cloud bulk seed is blocked by the existing safety contract.** `seed_demo`
accepts only pinned loopback disposable identities, not Railway. Do not weaken
its gates, falsify the identity file, import an operational dump or run it against
cloud even as a dry-run. Current safe demonstration procedure: after approved
migrations/account setup, sign in and manually create clearly labeled synthetic
residents/households/housing units using existing protected UI workflows. Keep
health/contact/photos absent unless using explicitly fictional authorized examples;
locations/boundaries must not be invented. For automated bulk data, obtain separate
review for a cloud-isolation design. Existing local isolated seed procedure remains
in SYNTHETIC_DEMO_DATA.md and was not executed on any operational database.

## Cloud acceptance and rollback

Before presentation, record actual evidence for:

- Image build succeeds; native GIS load check runs inside final Debian image.
- Missing variables, unavailable Redis, missing volume or pending migrations fail
  safely. Approved migrations finish before ordinary traffic.
- Public HTTPS works; HTTP redirects at Railway edge; forged proxy headers cannot
  alter secure scheme/host/client identity. Only Caddy is public. Verify two clients
  and document current shared IP budget behavior before relying on demo capacity.
- `/healthz` returns 200 only with DB/Redis/Gunicorn available; injected failures
  return generic 503. Existing `/api/v1/readiness/` remains authenticated/rate-limited.
- Sign-in/out, denied unauthenticated reads, CSRF rejection, secure cookie flags,
  normal resident/household edits/history, explicit sensitive permissions and GIS.
- `/api/v1/absent/` remains an API error; refresh SPA routes; SW and manifest MIME,
  install/update/cache policy on HTTPS; no cached API/photo response. iOS/Android
  install, PIN/expiry/lock, manual sync and conflict acceptance remain outstanding.
- Synthetic authorized photo survives restart/redeploy on dedicated private volume;
  unauthenticated or unauthorized photo access fails; private paths return 404.
- Kill either process and observe sibling shutdown/nonzero restart; SIGTERM exits
  within Railway's configured graceful-stop window (allow at least 30 seconds).
- Coordinated database/media restore rehearsal and named recovery owner.

Rollback stops new writes and returns to the previous reviewed image/variables,
keeping the same private media volume. Code rollback does not undo migrations.
GIS migration 0004 is intentionally irreversible: do not reverse it. If schema is
incompatible, stop rollout and use the independently reviewed coordinated backup
recovery plan; never delete/reset the existing database or volumes. No backup
retention period or operational restore was invented/executed. Local installation
requires no rollback because no local services/configuration were changed.

## Validation evidence and remaining limits

See the validation table appended below. No cloud operation, authenticated live
workflow, Docker image, final-image GIS, live EVAL ACL acceptance, managed-device
acceptance or full-app recovery is claimed. Docker is unavailable on PATH.
Initial implementation DNS/connectivity failure is historical. The user independently
verified `git ls-remote --heads fork release/presentation` exited 0 with no matching
branch; the release branch has not been published to that fork. No network setting,
commit or push was changed/performed during this correction increment.

## DEP05 validation results (2026-12-13)

| Command / context | Actual result |
| --- | --- |
| `npm.cmd run build` in frontend | Passed TypeScript and Vite production build |
| `npm.cmd test -- --run` in frontend | 496 tests, 73 files passed |
| `.\scripts\python.cmd scripts/test_backend_isolated.py` | Sandbox initdb failed; outside sandbox collection stopped on four unavailable Windows GDAL imports; no regression result claimed |
| Native `.local/dep05_native.py` wrapper calling `scripts/test_backend_native.py` | 834 passed in 79.95s, including initial three deployment tests; fresh disposable loopback PostgreSQL/PostGIS cluster stopped |
| Same native wrapper `common/test_railway.py` | Expanded 11 tests passed in 1.15s; separate disposable cluster stopped |
| Same native wrapper `--schema` | Migrations/check consistency, Django system checks and validated OpenAPI passed; base-profile deployment check emitted existing W004/W008 |
| Native `.local/dep05_settings.py` with synthetic Railway env, no connections | Railway deployment checks passed with intentional W005/W021 for disabled HSTS subdomains/preload |
| `caddy validate --config infra/railway/Caddyfile --adapter caddyfile`, PORT=8080 | Valid; informational warning that explicit XFF override duplicates default sanitization |
| `wsl -d Debian -- sh -n /mnt/c/Users/ASUS/Barangay-Information-System/infra/railway/entrypoint.sh` | Passed syntax check |
| Native Python GeoDjango GDAL/GEOS import | Passed: GDAL 3.13.3, GEOS 3.15.1; local native versions, not final Debian image versions |
| `.\scripts\python.cmd .local/dep05_smoke.py` | Passed Caddy route/MIME/private-path/header checks after fixing initial missing-asset SPA fallback failure; promoted to scripts/check_railway_caddy.py |

Initial sandbox Caddy/WSL/esbuild execution was denied; approved execution outside
sandbox supplied the reported successful results. Earlier Ruff/format findings
were corrected. A first Railway check used warning-as-error and failed on the two
intentional HSTS warnings; runtime now uses fail-level ERROR and documents both.
No security warning is silenced or CSRF/cookie control disabled. Full backend count
834 includes the first three deployment tests; the expanded eleven were separately
executed rather than retroactively claiming a full 842-test run. Disposable native
clusters were created under unique /tmp directories by the ignored wrapper, using
existing native virtualenv/tools and synthetic env only; no private operational
environment was sourced. Final verification is recorded below.

Final verification:

- `.\scripts\python.cmd -m ruff check backend/config/railway_settings.py backend/common/test_railway.py infra/railway/supervise.py scripts/check_railway_caddy.py`: passed.
- Same files with `ruff format --check`: four files already formatted.
- `.\scripts\python.cmd scripts/check_railway_caddy.py`: passed final eight smoke categories using built frontend and synthetic loopback upstream.
- Final native `.local/dep05_native.py common/test_railway.py`: 11 passed in 1.09s after supervisor process-group race cleanup.
- `git diff --check`: passed; Git reports normal LF/CRLF conversion notices.
- Inspected new deployment source for secrets; `rg -l --pcre2` scan for PEM private-key, GitHub-token and AWS access-key signatures found none. This is a limited signature scan, not a comprehensive secret-scanner certification. Build context uses a default-deny allowlist for backend Python/migration SQL/requirements and frontend public source; private/local data paths are excluded. No environment files were read or copied.
- Dockerfile instructions reviewed against existing layout/lock; executable Dockerfile build, apt/image/dependency resolution and final-image smoke tests could not run because Docker is unavailable. Gunicorn 27.0.1 was pinned after checking [PyPI](https://pypi.org/project/gunicorn/); installation/runtime in the chosen image is unverified.
- No frontend lint script exists; no frontend lint success is claimed. No browser/device/cloud acceptance was executed.

One diagnostic `rg backend/*/migrations/*.py` failed because Windows does not
expand that path glob. The corrected `rg -g '*.py' ... backend` command is used
for migration-source inspection; this does not affect the executed disposable
migration/OpenAPI acceptance result.

## Independent review corrections and release source assessment

2026-12-13. Architecture, local installation, artifacts and original weighted
completion remain unchanged: **77.5%, previous 77.5%, delta 0**. This section
supersedes the original TCP-only health and leader-only cleanup descriptions.

Corrections relative to the reviewed DEP05 source:

| Files | Correction |
| --- | --- |
| `.gitattributes`, `Dockerfile` | Retain global shell LF policy, add explicit deployment-shell rule and final-image pre-chmod CR-byte assertion. Entrypoint actual bytes were already LF and remain unchanged. |
| `backend/common/deployment_health.py` (new), `backend/config/railway_settings.py`, `infra/railway/supervise.py`, `infra/railway/Caddyfile` | Actual worker HTTP response through Django; loopback-only worker GET path, blocked at Caddy; no normal API auth/CSRF/rate exemption. |
| `infra/railway/supervise.py` | Track owned process-group IDs independently of leader liveness. Signal every recorded group, reap leaders, wait up to 25 seconds for groups, SIGKILL survivors and bound final leader waits to one second each. Reject PID/group 0, 1 or own group; tolerate disappeared groups. |
| `backend/config/railway_settings.py` | Explicit environment hosts only; DNS/IPv4/bracketed IPv6 validation; reject schemes, ports, wildcards, empty entries, invalid labels/addresses and IPv6 zone IDs. Require bims plus nonempty decoded Redis password and valid percent escapes. Require secret length >=50, >=12 distinct characters, no whitespace or known insecure/placeholder markers. Errors contain setting names, never values. |
| `.dockerignore` | Re-exclude contents after allowing named code directories. Broad directory exceptions no longer admit arbitrary backend/infra files through parent matches. Keep current Python source, dependency files, three SQL migration companions, PWA build plugin, complete public frontend source/assets and only the three deployment runtime files. |
| `backend/common/test_railway.py`, `scripts/check_railway_caddy.py` | Expanded settings, worker, cleanup, LF/context regressions and external private-probe denial smoke checks. |
| `docs/DECISIONS.md`, `docs/IMPLEMENTATION_STATUS.md`, `docs/REQUIREMENTS_TRACEABILITY.md`, this report | Authorization, unchanged completion, source evidence, ingress assumptions, actual checks and limits. |

Health implementation details: the internal HTTPConnection uses loopback and a
1.5-second socket timeout, no cookies/Authorization, one explicit validated Host,
sanitary HTTPS scheme and a bounded body read. Only HTTP 200 with the exact fixed
worker marker qualifies. The worker middleware is enabled only in Railway settings,
appended to the existing stack; normal API requests fall through unchanged. It
validates Host and loopback socket peer, ignoring client-IP forwarding claims.
Caddy denies the worker path and its descendants. The public `/healthz` result
remains generic ready/unavailable JSON, without infrastructure details.
Database probing retains a five-second connect timeout and now applies a 1500ms
transaction-local statement timeout to SELECT 1; Redis retains existing one-second
connect/socket limits. No dependency check changes operational records. Health
confirms responding Django middleware, database reads and Redis reads, not every
business workflow, Redis EVAL ACL or durability. Socket/statement timeout settings
are not a guarantee of total wall-clock duration during every possible OS/network
failure; final-image and injected-failure acceptance remain required.

The context regression inventories current backend Python source/migrations, SQL
companions, frontend source/public assets and PWA shell references (index.html
comes from frontend/index.html, not frontend/public). Editor/backup artifacts are
excluded deliberately. It also checks fabricated private/unreviewed paths remain
excluded. The test evaluator supports only the current simple ordered Docker glob
subset and parent matching; unsupported syntax fails. This static source check is
not an executed BuildKit context transfer or image build. Future backend directory
or non-Python resource additions must update the explicit allowlist and tests.

### HTTPS ingress assumptions and required live verification

The [Railway networking specification](https://docs.railway.com/networking/public-networking/specs-and-limits)
documents forwarded protocol metadata; [edge networking](https://docs.railway.com/networking/edge-networking)
describes TLS edge/internal routing. Neither our local smoke tests nor a client
header proves the actual service's public TLS-only configuration.

Caddy still overwrites X-Forwarded-Proto with https under the required edge TLS
assumption. Consequently Django's SECURE_SSL_REDIRECT cannot protect plaintext
traffic if some other ingress forwards it to this listener. Before cloud acceptance,
verify ordinary public HTTP and HTTP carrying forged, duplicate or comma-separated
scheme headers redirect/reject at the edge without reaching normal application
traffic. Verify HTTPS cookies/CSRF/redirects, explicit Host handling, edge header
overwrite, and that no public TCP/direct Gunicorn route bypasses Caddy. Inventory
private-network callers: services on the private network may reach Caddy directly;
they must be trusted under this topology. A forwarding header alone does not
identify a trusted peer. If these assumptions fail, stop rollout for reviewed
configuration/design correction rather than enabling broad proxy trust.

BIMS_RATE_LIMIT_TRUSTED_PROXIES remains empty and enforced as empty. No broad
Railway/private CIDR, wildcard trust or spoofable client-IP identity is enabled.
Shared anonymous/login-IP budgets remain an acknowledged demo limitation. No live
Railway verification or infrastructure modification was performed in this increment.

### Actual correction validation

From repository root unless indicated:

| Command | Actual result |
| --- | --- |
| `wsl -d Debian -- /home/Adrian/bis-gis/.venv/bin/python /mnt/c/Users/ASUS/Barangay-Information-System/.local/dep05_native.py common/test_railway.py common/test_readiness.py common/test_rate_limits.py common/test_rate_limit_operations.py common/test_rate_limits_redis.py` | **140 passed in 20.55s**: 79 deployment tests and 61 existing readiness/rate-limit tests. Fresh disposable synthetic PostgreSQL cluster stopped; no operational DB used. |
| `wsl -d Debian -- /home/Adrian/bis-gis/.venv/bin/python /mnt/c/Users/ASUS/Barangay-Information-System/.local/dep05_settings.py` | Railway deployment checks passed with intentional W005/W021 only; generated test-only random secret, no infrastructure connections. |
| `.\scripts\python.cmd scripts/check_railway_caddy.py` | Passed SPA, missing assets, private media/probe paths, PWA MIME, API JSON and header overwrite checks using temporary loopback listeners/synthetic upstream. |
| `$env:PORT='8080'; caddy validate --config infra/railway/Caddyfile --adapter caddyfile` | Valid; existing informational redundant-XFF override warning only. `caddy fmt --overwrite` applied. |
| `wsl -d Debian -- sh -n /mnt/c/Users/ASUS/Barangay-Information-System/infra/railway/entrypoint.sh` | Passed. |
| `.\scripts\python.cmd -m ruff check backend/config/railway_settings.py backend/common/deployment_health.py backend/common/test_railway.py infra/railway/supervise.py scripts/check_railway_caddy.py` | Passed. |
| Same five Python files with `ruff format --check` | Passed. |
| `.\scripts\python.cmd .local/dep05_git_lf.py` | Entrypoint 665 bytes, no CR/BOM; shebang ends LF. Raw LF hash, Git-normalized LF hash and simulated CRLF normalized through the actual path all agree. No index/staging writes. |
| `git check-attr text eol -- infra/railway/entrypoint.sh` and `git ls-files --eol --others --exclude-standard -- infra/railway/entrypoint.sh` | text set, eol lf, working tree lf; file is still untracked, so no staged-blob result is claimed. |
| `git diff --check` | Passed. |

The real POSIX regression creates only its own new session/process group: a leader
exits while its descendant ignores SIGTERM; cleanup kills the surviving descendant
within the short test deadline. It never signals existing services. Another test
runs a temporary loopback WSGI Django server and verifies an actual HTTP worker
response with security middleware enabled; production Gunicorn remains an image
acceptance gate. Test-only database/Redis dependencies are mocked for that HTTP
probe test, while the disposable suite also covers existing rate-limit/readiness
contracts.

Earlier correction attempts found test-harness issues: /proc can disappear between
existence/read; a local editor workspace is not a runtime resource; Vite generates
index.html from the frontend root. Corrected fixtures/inventory handling passed
on the final run. Initial Ruff import/format/line-length findings were corrected.
Earlier full 834-backend/496-frontend results are historical DEP05 evidence, not
rerun or extended into a claim of full-suite acceptance for these corrections.

**Source is ready for release commit approval**, with Docker build/final-image GIS,
Gunicorn/container failure tests, live ingress, private-volume persistence, cloud
workflows and mobile/PWA acceptance still open. Docker was neither installed nor
run. User-confirmed GitHub fork connectivity supersedes the earlier connection
failure; the empty successful branch lookup means release/presentation is not yet
published there. No commit, staging, push, branch change, purchase, cloud operation,
operational migration or seed was performed. Existing local services and artifacts/
are preserved. Approval to commit is separate from approval to publish or deploy.
