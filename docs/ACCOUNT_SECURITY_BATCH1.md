# Account security finalization, Batch 1

2026-12-19: [Batch 1.1 review corrections and acceptance](ACCOUNT_SECURITY_BATCH1_1.md)
supersede this historical checkpoint's pending policy and recovery/reactivation
behavior. Preserve the results below as evidence of the original Batch 1 work.

## Repository and inspected architecture

Worktree: `C:\Users\ASUS\bims-https\approved-sync-20261214`.
Branch: `feature/account-security-finalization`; base: `988fc4c` (PR #37).
The initial working tree was clean. No commit, push, merge, deployment, operational
database connection, production credential change or dependency update was made.

Inspected the repository agreement, SRS, architecture, decision register,
traceability, review guide and running instructions. Reused the custom Django
User, AccountAuthorization revision binding, administration advisory lock,
activation services, protected administrator API, encrypted MFA enrollment and
replay guard, CSRF/session authentication, Redis admission, audit service, React
session query, administrator MFA gate and encrypted offline owner reconciliation.
No second authentication system or operational authorization migration was added.

## Implemented behavior

- `issue_temporary_password(request, account_id)` requires a different, currently
  MFA-verified System Administrator with ACCOUNT_RECOVER. The service rechecks
  authorization inside the existing PostgreSQL advisory transaction lock and
  locks the target user/authorization. Legacy privileged/group/direct-permission
  targets remain behind migration review. It activates the eligible managed
  account as an explicit provisioning/recovery action without adding capabilities.
- Generate 32 random bytes through `secrets.token_urlsafe(32)`, hash with Django,
  persist issuance/expiry and mandatory-change state, increment authorization
  revision, and audit issuance without credentials. Reissue replaces the prior
  hash and invalidates prior sessions and activation credentials.
- `POST /api/v1/administration/accounts/{id}/temporary-password/` discloses the
  credential only in its protected `private, no-store` response. There is no
  retrieval endpoint. A second POST issues a different credential. The existing
  Account recovery screen keeps disclosure in component memory, outside query
  caches/storage, clearing on dismiss, navigation, background, offline or one
  minute. Failed/aborted delivery requires reissue; there is no plaintext recovery.
- `BIMS_TEMPORARY_PASSWORD_SECONDS` is validated as 60..604800, proposed default
  86400 (24 hours). Actual operational policy remains an operator decision.
- Login rejects expired temporary credentials. Middleware after authorization
  session validation and before workspace isolation blocks restricted accounts on
  every server path except exact method/path pairs for session, CSRF, logout,
  password change and administrator MFA status/verification. Expired sessions
  retain only session/CSRF/logout so the user can leave safely. Fresh capability
  loading also rejects restricted accounts. Existing managed isolation remains.
- `POST /api/v1/auth/password-change/` accepts `current_password`, `new_password`
  and `confirmation`, with bounded strict input and Django password validators.
  It rejects mismatch, reuse, bad current credentials, stale sessions and expiry.
  Authentication, CSRF, authenticated/write limits and dedicated account/IP
  password-change budgets apply; Redis failure denies the operation.
- The service serializes with issuance/activation/role/session mutations, locks
  and rereads fresh state, changes the hash and clears restriction/timestamps only
  on success, records last successful change and audit, increments managed
  authorization revision, rotates the current session and updates its auth hash.
  Other sessions fail authentication/revision checks on their next request.
- Administrator recovery requires a confirmed decryptable existing target MFA
  credential. Its password-change request requires its own current MFA session.
  Enrollment, encrypted secret and replay step survive the change. Rebinding
  clears prior verification and creates a fresh MFA challenge before administrator
  workspace access. Missing/lost MFA remains operator review; no HTTP enrollment
  bypass was introduced. Last-administrator role/deactivation protection remains.
- Activation tokens remain supported. Issuing activation clears superseded
  temporary state and disables the password; completing activation records the
  last password-change timestamp. Either issuance invalidates the other method.
- React checks the restriction before operational, health or offline workspaces;
  administrators must pass the existing MFA gate first. The accessible password
  form uses existing Ash and Pencil MFA styles, clears secrets after success,
  failure, logout or disconnect, and supports secure logout. Identity refresh
  purges private queries and the encrypted offline copy for restricted identities.
  Known restricted clients cannot open offline routes. Revocation before an
  offline device next connects remains impossible under the existing policy.

## Additive migration and compatibility

`accounts/0005_credential_state.py` adds four User fields:
`password_change_required` (false by default), `temporary_password_issued_at`,
`temporary_password_expires_at` and `password_changed_at` (all timestamps nullable).
A database check requires paired issuance/expiry, increasing expiry, and a
restriction for temporary credentials. No password/status/revision/role backfill,
operational data migration or destructive migration is included. A migration
regression creates active and inactive historical 0004 accounts and confirms
their exact password hashes/status survive 0005 with no forced password change.
Migration consistency and application were checked only in disposable databases.

Production rollout still needs separately authorized migration planning, backups,
HTTPS/private ingress and settings acceptance. Deploy backend schema and matching
frontend together; older clients cannot complete the new restriction flow, though
the backend still denies workspace bypass. Do not use this report as rollout
authorization. Existing legacy accounts retain their permissions and status.

## Files created and modified

Created:

- `backend/accounts/credentials.py`, `credential_views.py`.
- `backend/accounts/migrations/0005_credential_state.py`.
- `backend/accounts/test_credentials.py`, `test_credential_concurrency.py`.
- `frontend/src/features/administration/PasswordChange.tsx`,
  `PasswordChange.test.tsx`, `TemporaryCredentialDisclosure.test.tsx`.
- `frontend/src/api.credential.test.ts` and this report.

Modified:

- `backend/.env.example`, `backend/config/settings.py`, `urls.py`.
- `backend/accounts/models.py`, `views.py`, `serializers.py`, `activation.py`,
  `admin_api.py`, `admin_isolation.py`, `access.py`, `principal_loader.py`.
- `backend/accounts/tests.py`, `test_admin_http.py`,
  `backend/common/rate_limit_settings.py`.
- `frontend/src/App.tsx`, `App.access.test.tsx`, `api.ts`.
- `frontend/src/features/administration/AdministratorGate.tsx`,
  `AdministratorGate.test.tsx`, `AdministratorWorkspace.tsx`.
- `docs/DECISIONS.md`, `REQUIREMENTS_TRACEABILITY.md`, `ARCHITECTURE.md`,
  `IMPLEMENTATION_STATUS.md`, `RUNNING.md`.

## Executed validation

All database checks use `scripts/run-native-acceptance.sh`, which snapshots this
checkout and creates a fresh loopback PostgreSQL/PostGIS cluster with synthetic
records. Concurrency fixtures assert a `test_` database and reject operational
ports. They retain accountability records and never disable protected GIS/audit
guards or flush the operational database. Clusters are stopped afterward.

Commands below run from this worktree, using the existing Debian virtualenv
`/home/Adrian/bis-gis/.venv`. Windows `scripts/python.cmd` could not run because
this checkout has no Windows virtualenv/embedded interpreter; no installation was
performed. WSL and esbuild required sandbox escalation; authorized reruns worked.

| Command | Actual result |
|---|---|
| Native `python -m ruff check backend` | Passed |
| Native `python -m ruff format --check backend` | Passed, 175 files |
| `bash scripts/run-native-acceptance.sh -q --tb=short` | 1132 passed, 3 skipped, 326 subtests passed, 125.31s |
| `bash scripts/run-native-acceptance.sh accounts/test_credentials.py accounts/test_credential_concurrency.py accounts/tests.py accounts/test_admin_http.py -q --tb=short` | 43 passed |
| `bash scripts/run-native-acceptance.sh accounts -q --tb=short` | 274 passed, 3 skipped, 311 subtests passed |
| `BIMS_RATE_LIMIT_REDIS_URL=redis://synthetic.invalid:6379/0 bash scripts/run-native-acceptance.sh --schema` | Migration consistency, Django check and OpenAPI passed; deploy check retains W004/W008 |
| `npm.cmd run typecheck` | Passed |
| `npm.cmd run build` | Passed |
| Targeted password form/App/MFA tests | 42 passed before final added MFA cases |
| Final `bash scripts/run-native-acceptance.sh accounts/test_credentials.py accounts/test_credential_concurrency.py -q --tb=short` | 28 passed, including final validator-hook regression, 32.71s |
| `npm.cmd test -- --run` | First full run: 530 passed, 3 existing-file failures; see below |
| `npm.cmd test -- --run --maxWorkers=2 src/pages/Reports.test.tsx src/features/field/MobileFieldWorkspace.test.tsx src/features/profiling/residentForm.test.tsx src/features/administration/AdministratorGate.test.tsx` | 54 passed across 4 files, unchanged assertions/timeouts |
| `npm.cmd test -- --run --maxWorkers=2` | Final full frontend: 534 passed, 1 failed, 77 files, 150.31s; resident-form focus failure below |
| `npm.cmd run format:check` | Failed on 179 untouched pre-existing files; changed files checked separately |
| `npx.cmd prettier --check` with all 10 changed/new frontend files listed in this report | Passed |
| `git diff --check` | Passed |

The schema command's synthetic invalid Redis URL satisfies offline configuration
validation only; those checks never contact Redis. It is not evidence of live
Redis acceptance. Existing rate limit and MFA suites are included in regression;
the three tests in `accounts/test_mfa_concurrency.py` skipped because the isolated
Redis acceptance runtime URL was absent. No live Redis settings were read or used.
The new PostgreSQL credential race tests ran and passed without skipped cases.

Initial credential run: 37 passed, two test-fixture failures and protected GIS
TRUNCATE teardown errors. Fixed the example password, initialized anonymous CSRF
and used the repository's committed synthetic fixture pattern for races rather
than weakening guards. Corrected follow-up focused run passed 43 tests.

The first full frontend run used default concurrency alongside native validation:
Reports waited for its initial summary, MobileFieldWorkspace exceeded 5000ms, and
residentForm failed to reach the saved detail route. These application files and
assertions were not changed by this batch. Follow-up results are recorded below;
do not treat an isolated pass as proof that an intermittent failure is resolved.

Final full backend passed 1132 tests with 326 passing subtests; 3 Redis-dependent
MFA tests skipped. Final review removed a duplicate validator notification because
the installed Django User.save already calls password_changed. A dedicated
validator-hook regression and all final credential/concurrency tests passed (28).
No schema or deployment behavior changed after the isolated schema checks.

The reduced-concurrency full frontend run passed 534 of 535 tests. Its sole failure
was `residentForm.test.tsx`: "failed save announces and focuses the error while
preserving fields, household, family and photo". The error existed but focus was
on the Register resident heading rather than the alert. This same file passed in
the 54-test focused rerun; its exact focus failure was not reproduced there.
Root cause remains unresolved. The failed full-suite result is a review/release
regression blocker, not a passing suite. Reports/field tests and all new security
tests passed in the final full run. No unrelated resident UI or test assertion,
timeout, security control or dependency was changed to force acceptance.

The standard package has no frontend lint or test:e2e script. Browser harnesses
against a live application and physical devices were not executed in this batch.
Existing source-format debt, deploy warnings and skipped Redis acceptance remain
explicit limits; no production acceptance is claimed.

## Manual verification in an isolated synthetic review environment

1. Use a disposable database with this migration and the matching built frontend.
   Keep `BIMS_ADMINISTRATION_ENABLED=true` and MFA encryption configured through
   the existing reviewed setup. Do not point the
   test runner or these steps at production.
2. Sign in as a synthetic enrolled System Administrator and verify MFA. Create a
   fictional operational account through Staff accounts, then choose Account
   recovery and Issue temporary password. Deliver privately; confirm the response
   is no-store and leaving/dismissing the screen removes the disclosure.
3. Sign in with that temporary password in a second browser. Confirm password
   change appears even at `/field/map` or an operational URL. Direct resident,
   health, schema, readiness and administrator workspace API requests must deny.
   The session response may expose identity/restriction only. Disconnect: confirm
   no offline workspace appears and prepared-copy reconciliation has purged data.
4. Try mismatch, an incorrect current password, numeric/common/short new passwords
   and reuse. Confirm restriction remains. Submit a valid new password, confirm
   form secrets disappear and peer sessions require sign-in again. Managed
   operational accounts still show workspace access pending authorization migration.
5. With two existing synthetic enrolled System Administrators, have one issue a
   temporary password for the other. Confirm the target must verify its enrolled
   MFA before changing the password and again after session rebind; replayed codes
   remain denied. A target without confirmed MFA must require operator review.
6. For expiry review, use a short configured lifetime in the disposable environment,
   wait beyond expiry and verify both new login and an already restricted session
   cannot change passwords or open workspace APIs. Reissue from a verified issuer.
7. Confirm old credentials and prior activation tokens fail after reissue. Confirm
   no credential appears in URLs, query caches, localStorage, sessionStorage,
   IndexedDB, directory responses, audit events or server request logs. Securely
   sign out when finished; never paste even synthetic one-time secrets in reports.

## Deferred and untested acceptance

Separate System Administrator creation interface, complete administrator redesign,
full operational authorization migration and lost-authenticator recovery remain
outside Batch 1. No browser against a live application, physical-device, actual
offline-device revocation, production ingress/caching or rollout acceptance is
claimed. Existing deployment/GIS/mobile policy gates remain open.

The original offline/GIS implementation tracker stays **31/40 (77.5%)**, previous
77.5%, change **0 percentage points**. This batch adds security evidence without
rescoring that tracker or implying whole-BIMS/production completion.

## Reviewer evidence supplement (2026-12-18)

This supplement applies the owner's engineering handover protocol retroactively
to Batch 1. Its preparation changed documentation only; tests were not rerun for
this documentation update. Results above are executed Batch 1 evidence, not new
runs during this supplement. Line references below identify the current working
source and will move after subsequent edits.

### Requirement understanding and existing findings

The received Batch 1 request authorizes secure per-account temporary provisioning
for operational and System Administrator accounts, persistent forced first-login
password change, configurable expiry, validated password replacement, revocation
of other sessions, existing MFA preservation, offline exclusion and synthetic
automated verification. It explicitly excludes publishing/deployment, destructive
database operations, a complete administrator redesign, separate administrator
creation UI, unrelated dependency upgrades and full operational role migration.

Verified existing implementation: `admin_services.py:16` serializes account
mutations with a PostgreSQL advisory transaction lock; `_target` at line 43 rejects
self/legacy privileged or unmanaged targets. `provision_account` at line 86 creates
an inactive managed operational account with an unusable password and refuses
System Administrator provisioning. `activation.py:50` already offers a separate
15-minute operational activation/recovery token flow; administrator activation is
denied there. `session_security.py:59` binds revision sessions; lines 108 and 141
validate/bind administrator MFA. `admin_isolation.py` deliberately prevents managed
accounts from reaching legacy operational APIs. This batch composes these controls
and does not interpret a managed role as operational-workspace authorization.

### Exact source review map

All paths in this table are relative to this repository root.

| File and current line | Function/class or change | Reviewer focus |
|---|---|---|
| `backend/accounts/credentials.py:29` | `temporary_password_expired` | Fail closed when required temporary expiry is absent or elapsed |
| `backend/accounts/credentials.py:39` | `_require_issuer` | Current issuer MFA, unrestricted identity, fresh ACCOUNT_RECOVER capability |
| `backend/accounts/credentials.py:51` | `issue_temporary_password` | Existing administration lock, locked target, target MFA review, hashing, explicit activation, timestamps, revision, credential-free audit |
| `backend/accounts/credentials.py:105` | `change_password` | Locked fresh hash/revision, current credential, validators, transaction, session rotation, MFA challenge reset |
| `backend/accounts/credentials.py:169` | `CredentialRestrictionMiddleware` | Exact six method/path allowlist; expiry removes change/MFA access |
| `backend/accounts/credential_views.py:17` | `PasswordChangeSerializer` | Only three bounded write-only string fields; preserve intentional whitespace |
| `backend/accounts/credential_views.py:30` | `PasswordChangeView.post` | Session authentication/CSRF, account/IP budgets, confirmation, validation responses, debug-local redaction |
| `backend/accounts/admin_api.py:34` | `AdministratorPermission.has_permission` | Additional restricted-account denial |
| `backend/accounts/admin_api.py:126` | `execute_service` | Parameter renamed to `http_request` so the reused wrapper can pass `request` into the credential service; lock/MFA check retained |
| `backend/accounts/admin_api.py:201` | `AdministratorAccountViewSet.temporary_password` | Protected POST action, strict empty body, one-time no-store response, explicit response schema |
| `backend/accounts/models.py:10` | `User` | Four credential-state fields and temporal consistency constraint |
| `backend/accounts/migrations/0005_credential_state.py:4` | `Migration` | Depends only on accounts 0004; additive field/constraint operations |
| `backend/accounts/views.py:28` | `sign_in` | Existing rate-limited/CSRF login rejects expired temporary credentials; redact credential locals |
| `backend/accounts/activation.py:50` | `issue_activation` | Clear superseded temporary state while invalidating prior credentials |
| `backend/accounts/activation.py:94` | `complete_activation` | Retain activation validation and record successful password-change time |
| `backend/accounts/principal_loader.py:30` | `load_principal` | Fresh database restriction also denies capability loading outside middleware |
| `backend/config/settings.py:50` | Middleware registration | Restriction follows revision validation, precedes managed isolation |
| `backend/config/settings.py:75` | Temporary lifetime configuration | Validated bounds and proposed default; `.env.example` documents only safe configuration |
| `backend/config/urls.py:32` | `session` | Additional boolean credential restriction; `StaffSessionSerializer` matches it |
| `backend/config/urls.py:82` | Password-change route | Versioned authenticated API registration |
| `backend/common/rate_limit_settings.py:8` | `load_rate_limits` | Add password-change account/IP budgets using existing Redis/local-test adapter |
| `backend/accounts/access.py`, `admin_isolation.py` | Existing isolation allowlists | Add only password-change route; no operational permission expansion |
| `frontend/src/api.ts:70` | `StaffSession`, `getSession` | Optional boolean for client compatibility; reconcile restricted identity to no offline owner |
| `frontend/src/App.tsx:97` | `App` session query/gates | Clear private queries on restriction, deny known restricted offline fallback, render mandatory form before operational workspaces |
| `frontend/src/features/administration/AdministratorGate.tsx:236` | Authorized branch | After server-confirmed MFA, render PasswordChange when required instead of administrator workspace |
| `frontend/src/features/administration/PasswordChange.tsx:10` | `PasswordChange` | Current/new/confirmation fields, CSRF POST, request abort, error presentation, reset, session refresh and logout |
| `frontend/src/features/administration/AdministratorWorkspace.tsx:79` | `credential` state/effects | Memory-only disclosure with one-minute/background/offline cleanup |
| `frontend/src/features/administration/AdministratorWorkspace.tsx:148` | `mutate` | Existing mutation helper optionally consumes disclosure without storing it in query cache |
| `frontend/src/features/administration/AdministratorWorkspace.tsx:283` | Disclosure panel | Clear one-time display and dismissal |
| `frontend/src/features/administration/AdministratorWorkspace.tsx:486` | Recovery issuance action | Explicit existing-credential/session invalidation confirmation; no self/legacy protected target action |

### Architectural and security rationale

Verified design choices implemented in source:

1. Credential state belongs on User, rather than a second authentication table,
   so enforcement can cover legacy and managed identities without assigning new
   roles or requiring an AccountAuthorization row for a password change.
2. A random credential exists only in the issuing service/response and transient
   component state. Persisting only Django's password hash avoids a retrievable
   plaintext store. An interrupted disclosure cannot be recovered; reissue is the
   deliberate replacement path.
3. The existing global advisory lock keeps issuance/change/activation serialized
   with existing account/session/role administration; row locks and fresh hash/
   revision checks prevent an older change from clearing a newer reset. This is
   one central PostgreSQL deployment, not a multi-database locking protocol.
4. Django's normal password hash binding invalidates old legacy sessions; managed
   revision increments additionally reuse existing authorization invalidation.
   Rows for old sessions are not proactively deleted. Revocation is enforced when
   an old session next requests authentication, consistent with existing design.
5. Administrator password recovery requires both a verified different issuer and
   the target's existing enrolled MFA. A lost authenticator is not resolved by a
   password reset. After change, a new MFA challenge prevents stale verification
   from carrying into the administrator workspace.
6. Exact server allowlisting and fresh principal denial are authoritative. React
   guards and cache cleanup reduce client exposure; they do not grant permission.
7. Activating an eligible managed target on issuance follows existing reviewed
   provisioning/recovery semantics, but is an explicit implementation choice:
   it also reactivates an inactive eligible target. Owner/reviewer should assess
   whether deactivated-account recovery requires a separate future approval step.

Preserved controls include CSRF, session-only authentication, Redis fail-closed
admission, authorization revisions, MFA encryption/replay protection, last-active-
administrator role/deactivation safeguards, administrator isolation, sensitive
health access policy and audit records. Modified controls are the new credential
gate, restricted-principal denial and the two narrow existing-isolation exceptions
for password change. `common/middleware.py:9` still supplies API no-store and
Cookie variation. No controls were disabled for tests.

### API contracts and observed authentication behavior

| Operation | Request and success response | Denial/error behavior |
|---|---|---|
| `POST /api/v1/administration/accounts/{id}/temporary-password/` | Empty JSON object; 200 object with integer `account_id`, string `temporary_password`, integer `expires_in_seconds`; response is private/no-store | 403 for unauthenticated/unverified/unprivileged/restricted/self or missing target administrator MFA; 400 for invalid target/legacy review/unknown fields; existing admission can return 429/503 |
| `POST /api/v1/auth/password-change/` | JSON object with string `current_password`, `new_password`, `confirmation`; 200 with a `detail` message after committed change | 400 for malformed/unknown input, mismatch or invalid passwords; 403 for unauthenticated/CSRF/stale/expired/administrator MFA denial; 429 for exhausted budget; 503 for unavailable limiter |
| `GET /api/v1/session/` | Existing identity/role/revision fields plus boolean `password_change_required`; no passwords/tokens/timestamps returned | Existing authentication/revision checks remain; middleware can return 401 for a stale managed revision, while normal unauthenticated DRF access returns 403 |
| `POST /api/v1/auth/login/` | Existing username/password contract and revision-session binding unchanged | Expired temporary credentials return the existing generic invalid-credentials 401 rather than workspace access |
| Restricted direct workspace request | No workspace response | 403 with `code: password_change_required`; exact allowed operations only |

All password input fields are capped at 1024 characters, no stripping of intentional
password whitespace occurs, and the new password is checked against the current
hash to reject reuse. Permanent validation uses configured Django validators.
The final service relies on Django User.save for the validator password-change
notification; `test_credentials.py:318` verifies that hook is invoked once.

There is no independent password-change client route in React Router. App renders
the mandatory screen as the authentication gate for every requested workspace URL.
AdministratorGate first requires its existing server-verified MFA state. Success
refreshes the shared session query; managed operational users still see workspace
access pending, and administrators receive a fresh MFA challenge. No automatic
operational role migration is inferred from password completion.

### Test traceability, exact commands and evidence boundaries

Important new backend test entry points:

- `test_credentials.py:90`: randomness, hashing, state/revision, non-cacheable
  one-time disclosure and absence from audit/directory output.
- Lines 137 and 148: direct API bypass and expired login/restricted-session denial.
- Lines 161, 169 and 181: validators/current password/confirmation/CSRF/reuse,
  successful clearing, current-session rotation and peer invalidation.
- Lines 201, 220 and 228: unauthorized issuance, missing target enrollment,
  administrator MFA before change and preservation/rechallenge afterward.
- Lines 252, 264 and 273: activation mutual invalidation, database constraint and
  stale request after reset.
- Lines 285, 303, 318 and 330: rate-limit exhaustion/unavailability, audit rollback,
  single validator notification and historical migration compatibility.
- `test_credential_concurrency.py:76`, `:91`, `:107`: simultaneous changes,
  reset versus change, and concurrent reissues using real committed synthetic
  transactions and separate connections.

Frontend evidence is in `App.access.test.tsx`, `api.credential.test.ts`,
`PasswordChange.test.tsx`, `TemporaryCredentialDisclosure.test.tsx` and
`AdministratorGate.test.tsx`. Existing session/schema expectations were updated in
`backend/accounts/tests.py` and `test_admin_http.py`.

The exact initial focused frontend command was:

```powershell
Set-Location C:\Users\ASUS\bims-https\approved-sync-20261214\frontend
npm.cmd test -- --run src/features/administration/PasswordChange.test.tsx src/App.access.test.tsx src/features/administration/AdministratorGate.test.tsx
```

It passed 42 tests at that source checkpoint. Later MFA cases and disclosure/
offline-owner tests are covered by the final full frontend run, which still has
the separately reported resident-form failure. The final changed-file formatting
command was:

```powershell
npx.cmd prettier --check src/App.tsx src/App.access.test.tsx src/api.ts src/api.credential.test.ts src/features/administration/AdministratorGate.tsx src/features/administration/AdministratorGate.test.tsx src/features/administration/AdministratorWorkspace.tsx src/features/administration/PasswordChange.tsx src/features/administration/PasswordChange.test.tsx src/features/administration/TemporaryCredentialDisclosure.test.tsx
```

Backend commands in the earlier results table ran through this wrapper, with the
listed arguments substituted as separate arguments:

```powershell
Set-Location C:\Users\ASUS\bims-https\approved-sync-20261214
wsl.exe -d Debian -- bash -lc 'cd /mnt/c/Users/ASUS/bims-https/approved-sync-20261214 && bash scripts/run-native-acceptance.sh -q --tb=short'
```

Full backend evidence was captured from isolated snapshot
`/home/Adrian/bis-gis/acceptance-5ikY9N`. The subsequent final validator-hook
correction and its new test were covered by the final 28-test run in
`/home/Adrian/bis-gis/acceptance-BUar1j`. **The entire backend suite was not rerun
after that final correction.** The complete frontend run was against the final
frontend source. All figures are test counts at their stated checkpoints; do not
add the overlapping suites together as distinct coverage.

Unexecuted/failed evidence remains explicit: no live application/device/production
acceptance; three isolated-Redis-dependent MFA tests skipped without the runtime;
full frontend regression still failed one focus assertion; whole-tree Prettier
still failed on 179 untouched files. No assertion or timeout was relaxed. The
resident-form test and related Profiling/ProfileDialog source were confirmed
unchanged against HEAD by `git diff --exit-code HEAD --` for those paths. This
establishes unchanged source, not the root cause or pre-existing reproducibility
of the intermittent failure.

### Scope, open decisions and recommended next batch

Verified scope: no separate administrator creation interface, comprehensive
redesign, operational authorization migration, credential delivery integration,
production data access, commit, push, merge or deployment. The small Account
recovery action/disclosure is implementation needed for the requested provisioning
flow, not a workspace redesign. No known deviation from the authorized source
scope; implementation choices below require review rather than being presented
as owner-approved operational policy.

Recommendations and decisions for Adrian/technical lead:

1. Review the security service, exact middleware allowlist, session invalidation
   and target MFA preservation before accepting Batch 1 source.
2. Confirm or revise the proposed 24-hour temporary lifetime, engineering bounds
   of one minute to seven days, private handoff channel and one-minute display.
   No private delivery channel or operational policy was invented or configured.
3. Decide whether reactivating inactive managed targets through credential
   issuance is acceptable or needs a separately authorized activation decision.
4. Authorize a focused regression batch for the unchanged resident dialog's focus
   race, preserving all existing mutation/navigation assertions. The first full
   run's Reports/field failures also merit retained repeatability evidence.
5. Supply/authorize only an isolated Redis acceptance runtime to execute the three
   skipped tests; do not substitute operational Redis or disable admission.
6. After review, authorize synthetic live-browser acceptance for operational and
   enrolled administrator flows, session peers, CSRF, cache inspection and offline
   route exclusion. Physical devices and ingress acceptance remain separate.

Recommended next implementation batch: **Batch 1 review corrections and regression
acceptance**, dependent on technical-lead review of this uncommitted source and
owner authorization for any source changes beyond these notes. It should resolve
the frontend regression, settle recovery/reactivation semantics, run final complete
backend/frontend checks including isolated Redis, and retain browser evidence.
Defer separate administrator creation/redesign and operational role migration
until that checkpoint is reviewed. This recommendation does not authorize the next
batch, infrastructure changes or publishing.

Manual reviewer procedure is the seven-step isolated synthetic checklist above.
It has not been executed against a live application by this batch. An offline
device that has not reconnected cannot learn of a server-side credential reset;
that policy limitation is not solved by the UI gate. Deployment compatibility
requires the additive migration plus matching server/frontend; no operational
rollout or rollback was attempted.

### Final Git state and completion scope

Reverified during this handover update:

- Repository: `C:\Users\ASUS\bims-https\approved-sync-20261214`.
- Branch: `feature/account-security-finalization`.
- HEAD/base: `988fc4c92a5213d4600ff9a64a6522009b81cb33`; unchanged from start.
- `git status --short`: **25 modified tracked files and 10 untracked new files**,
  all belonging to the source/tests/docs inventory above. No staged entries.
- `git diff --check`: passed before this documentation supplement; repeated at
  completion of the documentation-only update.
- No commit, push, merge, deployment, dependency install or operational database
  migration was performed. Initial tree was clean; local/editor artifacts remain.
- Original offline/GIS tracker: **77.5% (31/40)**, previous 77.5%, delta **0 points**.
  Batch 1 is source implemented with passing security-focused evidence and an
  unresolved full-frontend regression, skipped Redis and live acceptance limits.

## HANDOVER TO CHATGPT TECHNICAL LEAD

Please review this uncommitted Batch 1 source at the base/branch above using the
source map, API contracts, decisions, test checkpoints and manual checklist.
Verified: additive migration compatibility, temporary credential security paths,
backend restriction, session rotation/revocation, preserved administrator MFA,
frontend mandatory gates/disclosure, production build and documented checks.
Not verified: a clean final full frontend suite, the three skipped isolated Redis
MFA cases, a complete backend rerun after the last validator-hook correction,
live-browser/device/ingress acceptance or production rollout.

The concrete current regression blocker is the resident failed-save focus
assertion; its cause is unresolved despite a passing focused run. Please also
review explicit activation on issuance and the proposed expiry/display policy
before preparing next instructions. Keep administrator creation, lost-MFA
recovery and operational authorization migration deferred. Adrian's explicit
authorization is still required for any commit, push, merge or deployment.
