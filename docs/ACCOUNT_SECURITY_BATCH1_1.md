# Batch 1.1: security review corrections and regression acceptance

## Repository, requirements and explicit owner approvals

Repository: `C:\Users\ASUS\bims-https\approved-sync-20261214`.
Branch: `feature/account-security-finalization`.
HEAD/base: `988fc4c92a5213d4600ff9a64a6522009b81cb33`, unchanged PR #37 merge.
Starting status: 25 modified tracked files, 10 untracked Batch 1 files, none staged.
Preserve those changes; no reset/stash/commit/push/merge/deploy is authorized.

The request is to review actual Batch 1 security code, reproduce and resolve the
resident focus regression, prevent recovery overriding deactivation, confirm
credential policy, execute skipped Redis MFA tests, complete same-checkpoint
regressions and separately authorized synthetic real-browser acceptance. Existing
administrator isolation, MFA, CSRF, audit, rate limiting and GIS guards must remain.

Adrian explicitly authorized corrections/isolated regressions, disposable Redis
acceptance and synthetic browser acceptance through separate answers. Further
explicit owner-approved decisions:

- Temporary validity: 24-hour default, configurable 60 seconds through seven days.
- One-minute in-memory disclosure, cleared on dismissal, navigation, background
  and disconnection; direct private handoff to the verified account holder.
- Active managed accounts can recover. Eligible initial activation has persistent
  pending state. Deactivation clears eligibility and both recovery paths refuse
  deactivated accounts. Existing inactive accounts default to review-required.
  The additive migration is approved; no reactivation interface is approved.

No operational database/Redis, production credentials, delivery integration,
lost-authenticator recovery, separate administrator creation, workspace redesign,
full authorization migration or unrelated dependency work is authorized.

## Confirmed root cause and smallest resident correction

The resident error paragraph was inserted by a DOM commit but focused by a passive
React `useEffect` afterward. A MutationObserver (and sometimes an asynchronous
alert lookup) can observe the error before that effect runs, while focus is still
on the initial Register resident heading. No remount, lost draft or navigation is
required to reproduce it. This is a commit/effect ordering gap, not evidence that
Reports/field failures share that cause.

A new controlled test defers save rejection, waits for the actual synthetic POST,
captures focus when the alert appears and asserts the captured element is the
alert. Before correction it fails with heading versus error. Its first harness
attempt rejected before the asynchronous POST began; that fixture was corrected.

The source correction imports `useLayoutEffect` and moves only error focusing to
that hook. Focus now occurs in the commit exposing the alert, before observation/
paint. Keep native dialog lifecycle and initial heading focus, draft/photo/family/
household preservation, accessible messages, mutation/navigation guards and every
existing assertion/timeout. No resident redesign or wholesale formatting.

Post-fix resident file: 12 passed, 3.12s. Resident/Reports/MobileFieldWorkspace
repeatability: three consecutive runs, 30 passed each, 19.29s/27.76s/27.77s.
Reports/field sources/assertions were not changed; this is repeatability evidence,
not a diagnosis of their earlier intermittent failures.

## Security findings, state policy, schema and API

Actual source review confirms Django hashing/validators, PostgreSQL administration
advisory and row locks, fresh principal checks, session hash/revision binding,
encrypted enrolled administrator MFA and replay steps, CSRF, Redis fail-closed
admission, credential-free audit, API no-store and client mandatory/offline gates.
The prior Batch 1 report is historical evidence, not a substitute for this review.

Confirmed discrepancy: Batch 1 issuance unconditionally set `is_active=True`.
An inactive flag/unusable password cannot distinguish new provisioning from an
administrative disable. Activation-token recovery had the same ambiguity; fixing
temporary issuance alone would leave the second recovery path available.

Owner-approved transitions implemented:

| State/action | Result |
|---|---|
| New provision | Inactive, unusable password, pending eligibility true |
| Active managed temporary recovery | Active, forced change, pending false, new hash/expiry/revision |
| Eligible pending temporary issuance | Active, forced change, pending false; initial-activation audit purpose |
| Active token recovery | Inactive/unusable, pending true for authorized in-progress recovery |
| Pending token reissue | Pending; new token/revision invalidates previous credential |
| Valid token completion | Active, validated password, pending false, new revision |
| Administrative deactivation | Inactive, pending false, new revision; previous tokens/sessions invalid |
| Either recovery after deactivation | 403; separate reviewed activation required |
| Role-change disable | Inactive, pending false, review required |
| Existing inactive row after migration | Hash/status unchanged, pending false, review required |

The field is named `initial_activation_pending` and also preserves eligibility
during an already-authorized token recovery of an active account. Administrative
deactivation clears it regardless of credential state. Never derive eligibility
from password usability, login history or audit text. Mutations use the existing
transaction lock; either ordering of recovery/deactivation ends inactive. Clients
cannot write the marker. Last-administrator safeguards remain unchanged.

Migration `accounts/0006_initial_activation_pending.py` adds Boolean default false
to AccountAuthorization after 0005. No User password/activity/role/revision backfill
or destructive operation. New provisioning explicitly sets true. Historical 0004
active/inactive Users and authorization rows are tested through the current leaf;
hash/status survive and pending defaults false. Test-only migration DDL first
validates outstanding deferred FK checks; constraints are not disabled.

API contracts remain protected POST temporary-password issuance, authenticated
POST password-change, existing login/session/logout and administrator MFA. The
directory adds read-only `initial_activation_pending`. Both recovery endpoints
now deny ineligible inactive targets with 403. No reactivation endpoint. Existing
strict bounded input, validators/current password, expiry, CSRF, MFA, rate budgets
and no-store response behavior remain. Password/session flows are documented in
[Batch 1](ACCOUNT_SECURITY_BATCH1.md); none are replaced by a second auth system.

Account recovery UI shows activation-pending versus review-required inactive
status, disables ineligible issuance and states the approved private handoff.
Backend checks remain authoritative. Two added component tests cover these states.
The existing password gate, private query/offline reconciliation and MFA remain.

Compatibility requires the additive migration and matching server/frontend after
separate rollout approval. Previously inactive accounts/outstanding token recovery
cannot automatically be inferred as initial provisioning. No operational migration,
service restart, production credential or private environment change occurred.

## Isolated acceptance design and evidence boundaries

`run_security_acceptance.py` requires `BIMS_ISOLATED_SECURITY_ACCEPTANCE=1`, reuses
the established DisposableRedis fixture (random non-operational loopback port,
synthetic in-memory credentials, restricted ACLs, noeviction) and invokes the fresh
native PostgreSQL/PostGIS runner. Owned processes stop afterward. No operational
Redis URL is loaded. The three previously skipped MFA tests passed: 3, no skips,
3.30s, before final corrections; final full-suite evidence is recorded below.

The new `--account-security-browser` native branch verifies fresh cluster directory
identity, migrates that database and seeds only synthetic identities. A loopback
WSGI fixture serves real Django. Its separate bearer-protected test-control route
bootstraps fixture accounts, advances only the fixture TOTP clock, expires fixture
credentials, completes fixture activation and inspects leak evidence. It is never
registered in product URLs and is blocked by the browser-origin proxy. Actual MFA
replay/expiry logic remains intact; no protection is disabled.

The Node CDP harness serves the actual built frontend and proxies real Django API
requests on random loopback ports, using separate Edge/Chromium contexts. Hidden
owned processes, no screenshot/body dumps, transient credentials, fixed redacted
stage output and ignored synthetic artifacts. It checks the real one-minute
disclosure wait. Offline purge uses a synthetic vault-schema envelope, not a claim
of crypto unlock or physical-device acceptance. Private-query reconciliation is
observed through the actual QueryClient in the rendered React tree.

Preparation failures are retained honestly: initial browser runs corrected WSL
variable forwarding and static-root routing. Later runs passed issuance, mandatory
gates, validators/session rotation, MFA and expiry/activation, then failed a logout
probe assertion. These runs are not complete acceptance; investigation preserves
actual admission controls and reports denial status without secrets.

That logout discrepancy was confirmed as shared anonymous-IP admission (429),
not retained authenticated access. A later browser run also rejected activation
completion twice without retained validator codes. Boolean/code-only diagnostics
were added; the subsequent full real-browser run passed all stages and the exact
rejection was not reproduced. Do not claim those earlier rejections have a proven
root cause. They are retained as a repeatability/reviewer limitation; the final
frozen-checkpoint browser run is separately recorded below.

The first expanded accounts run had 283 passes and two fixture failures (wrong
audit timestamp field; pending deferred FK checks before migration DDL). Corrected
focused backend suite passed 47 tests in 31.91s. Disclosure/policy component passed
5 tests in 7.01s. Initial frontend build passed (Vite phase 11.43s).

Before the final acceptance-runner diagnostic edits, a complete backend run passed
1143 tests plus 326 subtests in 244.48s, with no skips, and a complete frontend run
passed 538 tests across 77 files in 237.13s. Those are preparation checkpoints;
the final whole-source checkpoint includes the last runner diagnostics and is
rerun below rather than relabeling overlapping results as final evidence.

Profiling.tsx has pre-existing full-file Prettier debt; both current and HEAD blob
fail. Its actual implementation diff remains the import/comment/hook replacement.
Do not rewrite unrelated lines to force formatting acceptance.

## Final commands, checkpoint and results

Final checkpoint: SHA-256
`3a83e9dc48b1eb865ced3d5887ab6e13084cc7325aa75cbc37d2762ed8d21ff2`,
424 versioned/new source/config/test/runner files (documentation excluded).
The ignored `.local/batch11-evidence/final-source.json` records per-file hashes.
Recheck the same manifest after final validation; do not change source between
acceptance runs. Preparation passes do not substitute for final complete suites,
and overlapping counts are never added as distinct coverage.

Final command evidence (preparation runs explicitly marked):

| Command | Actual result |
|---|---|
| Native venv `python -m ruff check backend scripts/account_security_browser.py scripts/run_security_acceptance.py` | Passed |
| Native venv `python -m ruff format --check backend scripts/account_security_browser.py scripts/run_security_acceptance.py` | Passed, 177 files |
| `BIMS_ISOLATED_SECURITY_ACCEPTANCE=1 bash scripts/run-native-acceptance.sh -q --tb=short` | Final checkpoint: 1143 passed, 326 subtests passed, no failures/skips; pytest 182.86s; total Ruff/snapshot/runtime 196.59s |
| `BIMS_ISOLATED_SECURITY_ACCEPTANCE=1 bash scripts/run-native-acceptance.sh accounts/test_mfa_concurrency.py -q --tb=short` | Preparation: 3 passed, 3.30s, no skips |
| `BIMS_ISOLATED_SECURITY_ACCEPTANCE=1 bash scripts/run-native-acceptance.sh accounts/test_credentials.py accounts/test_credential_concurrency.py accounts/test_admin_security.py -q --tb=short` | Preparation: 47 passed, 31.91s |
| `BIMS_ISOLATED_SECURITY_ACCEPTANCE=1 bash scripts/run-native-acceptance.sh --schema` | Final checkpoint passed, 18.21s total; no migration changes detected; Django check clean; OpenAPI validated; deploy check has existing W004/W008 only |
| `BIMS_ISOLATED_SECURITY_ACCEPTANCE=1 BIMS_SECURITY_BROWSER_ROOT=/mnt/c/Users/ASUS/bims-https/approved-sync-20261214 bash scripts/run-native-acceptance.sh --account-security-browser` | Final checkpoint passed, 158.54s total; all redacted stages passed, no skipped stage; owned browser/HTTP/Redis/database cleanup confirmed |
| `npm.cmd run typecheck` | Passed |
| `npm.cmd test -- --run --maxWorkers=1` | Final checkpoint: 538 passed across 77 files, no failures/skips; Vitest 290.96s; total typecheck+suite 312.92s |
| `npm.cmd run build` | Final checkpoint passed; 2321 modules, Vite phase 7.56s |
| Installed Prettier check on changed frontend files except pre-existing Profiling.tsx debt, plus browser script | Final checkpoint passed; build+format command total 45.59s |
| `npm.cmd run format:check` | Failed, 179 existing style-debt files; Profiling.tsx is one; no unrelated rewrites |
| `npx.cmd prettier --check src/features/profiling/Profiling.tsx` and HEAD blob through same stdin-filepath check | Both fail existing formatting debt; no unrelated formatting applied |
| `git diff --check` | Passed at recorded checkpoints |
| `git diff --exit-code HEAD -- frontend/package.json frontend/package-lock.json` | Passed; no manifest/lock changes |

Final native snapshots: backend `acceptance-dgqEPE`, schema `acceptance-59b5pl`,
browser `acceptance-p0YnkK`, under `/home/Adrian/bis-gis/`. All match the frozen
source scope above; the final per-file recheck reported no source changes. Final
frontend runs use this Windows worktree and the same unchanged application/test
source. Total command durations include source-copy/runtime startup; pytest and
Vitest durations are reported separately rather than added to overlapping runs.

Native command wrapper and final manual reproduction commands (PowerShell):

```powershell
Set-Location C:\Users\ASUS\bims-https\approved-sync-20261214
wsl.exe -d Debian -- bash -lc 'cd /mnt/c/Users/ASUS/bims-https/approved-sync-20261214 && BIMS_ISOLATED_SECURITY_ACCEPTANCE=1 bash scripts/run-native-acceptance.sh -q --tb=short'
wsl.exe -d Debian -- bash -lc 'cd /mnt/c/Users/ASUS/bims-https/approved-sync-20261214 && BIMS_ISOLATED_SECURITY_ACCEPTANCE=1 bash scripts/run-native-acceptance.sh --schema'
wsl.exe -d Debian -- bash -lc 'cd /mnt/c/Users/ASUS/bims-https/approved-sync-20261214 && BIMS_ISOLATED_SECURITY_ACCEPTANCE=1 BIMS_SECURITY_BROWSER_ROOT=/mnt/c/Users/ASUS/bims-https/approved-sync-20261214 bash scripts/run-native-acceptance.sh --account-security-browser'
Set-Location .\frontend
npm.cmd test -- --run --maxWorkers=1
npm.cmd run typecheck
npm.cmd run build
```

Repeatability command, run three times at original test timeouts:

```powershell
npm.cmd test -- --run --maxWorkers=1 src/features/profiling/residentForm.test.tsx src/pages/Reports.test.tsx src/features/field/MobileFieldWorkspace.test.tsx
```

The changed-file formatting command uses the installed Prettier 3.10.1 binary:

```powershell
.\node_modules\.bin\prettier.cmd --check src/App.tsx src/App.access.test.tsx src/api.ts src/api.credential.test.ts src/features/administration/AdministratorGate.tsx src/features/administration/AdministratorGate.test.tsx src/features/administration/AdministratorWorkspace.tsx src/features/administration/PasswordChange.tsx src/features/administration/PasswordChange.test.tsx src/features/administration/TemporaryCredentialDisclosure.test.tsx src/features/profiling/residentForm.test.tsx ../scripts/check_account_security_browser.mjs
```

Windows has no Python venv in this worktree; all backend commands use the existing
`/home/Adrian/bis-gis/.venv` through the disposable runner. Sandbox restrictions
required escalated WSL/esbuild execution, not a change to application security.
Native source snapshots, stdout summaries and Git diff checks establish the
checkpoints; runtime artifacts remain ignored and contain synthetic test data only.

## Exact source locations and changed-file inventory

Line references refer to this final working source, relative to the repository:

| Path:line | Function/change | Reason/evidence |
|---|---|---|
| `frontend/src/features/profiling/Profiling.tsx:224` | Resident error `useLayoutEffect` | Close reproduced commit/passive-effect focus gap; implementation diff is only 3 additions/1 removal |
| `frontend/src/features/profiling/residentForm.test.tsx:302` | Controlled deferred-save/MutationObserver test | Captures focus at exposure, fails pre-fix, passes post-fix; preserves existing assertions |
| `backend/accounts/models.py:65` | Persistent eligibility boolean | Distinguish authorized pending activation from deactivated/unreviewed inactive |
| `backend/accounts/migrations/0006_initial_activation_pending.py:6` | AddField migration | Default false, no history inference/backfill |
| `backend/accounts/admin_services.py:86` | `provision_account` | Set explicit pending eligibility for new account |
| `backend/accounts/admin_services.py:134` | `change_account_role` | Clear eligibility on role-change disable |
| `backend/accounts/admin_services.py:177` | `deactivate_account` | Clear eligibility under same lock before invalidating revision |
| `backend/accounts/credentials.py:51` | `issue_temporary_password` | Deny inactive/nonpending target; clear pending on success; audit initial versus active recovery purpose |
| `backend/accounts/activation.py:50` | `issue_activation` | Same inactive eligibility guard; preserve pending for authorized token flow |
| `backend/accounts/activation.py:97` | `complete_activation` | Require eligibility and valid token; clear eligibility on success |
| `backend/accounts/admin_api.py:84` | `AccountDirectorySerializer` | Read-only boolean field; no client write capability |
| `backend/accounts/test_credentials.py:330` | Historical migration regression | Preserve 0004 hashes/activity and default eligibility false through latest schema |
| `backend/accounts/test_credentials.py:370` | Initial provisioning test | Eligible transition and credential-free purpose audit |
| `backend/accounts/test_credentials.py:393` | Deactivation/token regression | Both recovery paths and prior activation credential denied |
| `backend/accounts/test_credentials.py:412` | Ambiguous inactive default | No inference from unusable password |
| `backend/accounts/test_credentials.py:421` | API pending-input denial | Strict request schema cannot forge eligibility |
| `backend/accounts/test_credential_concurrency.py:119` | Two recovery/deactivation races | Either ordering leaves inactive with pending false |
| `frontend/src/features/administration/AdministratorWorkspace.tsx` | Account eligibility type, status, button guard, delivery copy | Retain existing workspace; no new activation interface |
| `frontend/src/features/administration/TemporaryCredentialDisclosure.test.tsx:111` | Ineligible and pending component tests | Disabled review-required issuance; eligible pending issuance |
| `scripts/run_security_acceptance.py:12` | Opted-in disposable Redis wrapper | Run formerly skipped real admission/MFA tests without operational Redis |
| `scripts/run-native-acceptance.sh` | Explicit security wrapper selection | Reuse existing source snapshot/native isolation |
| `scripts/test_backend_native.py` | `--account-security-browser` branch | Existing fresh cluster/directory checks before synthetic browser fixture |
| `scripts/account_security_browser.py:17` | `run_acceptance` | Real Django WSGI and controlled synthetic fixtures, redacted results, owned cleanup |
| `scripts/check_account_security_browser.mjs` | CDP browser driver | Built frontend, isolated contexts, actual authentication/storage/MFA/expiry/logout checks |

New Batch 1.1 files: migration 0006, the three security acceptance scripts and this
report. Existing Batch 1 source/tests listed above were extended, not replaced.
Documentation updates: architecture, decisions, traceability, implementation
status, running instructions and a historical Batch 1 report pointer. Batch 1
files not named as Batch 1.1 modifications remain preserved and uncommitted.

## Deviations, risks and decisions for review

One root-directory `npx prettier` invocation fetched Prettier 3.10.3 into npm's
transient cache because no local root package was found. This incidental tooling
cache install deviated from the no-unrelated-install instruction. No repository
dependency/lockfile changed; final formatting checks use existing frontend
Prettier 3.10.1. No other dependency install/upgrade was performed. No cache cleanup
outside the workspace was attempted.

The browser logout-probe discrepancy was an actual 429 from the shared anonymous
IP budget across four contexts, not authenticated access after logout. The
harness validates no-store/positive bounded Retry-After, waits the server's stated
interval and uses existing retry UI after App's post-logout identity read. It
does not raise limits, disable middleware, accept a 429 as proof of logout or
weaken a security assertion. A final 403 is still required.

Owner policy questions are resolved as recorded above. Technical review of code,
eligibility semantics, migration compatibility and acceptance evidence remains
necessary; any commit/push/merge/deploy still needs Adrian's explicit authorization.
Existing format debt/deploy warnings, physical devices, actual trusted ingress,
production backup/recovery and broader domain workflows remain outside acceptance.
Recommended next batch: **Batch 1.2 acceptance-fixture repeatability review and
controlled reactivation design**, dependent on technical-lead acceptance of this
source and explicit owner authorization. Review the two earlier unreproduced
activation fixture rejections and design operator approval/capability/audit steps
for review-required inactive accounts before adding any reactivation service/UI.
Do not begin administrator creation/redesign, lost-MFA recovery or full operational
migration from this report. This is a recommendation, not permission to implement.

## Manual verification, scope and remaining acceptance

Real-browser coverage map (executed against real Django and built frontend in
both the successful preparation run and final repeated frozen-checkpoint run):

| Requested check | Observable evidence |
|---|---|
| 1. Authorized issuance | Verified issuer uses the existing recovery UI; unauthenticated issuance is denied |
| 2. One-time disclosure/cleanup | Credential appears in component display, dismiss removes it, actual 61-second wait confirms timeout; unit tests additionally cover navigation/background |
| 3. Mandatory change | Temporary login renders current/new/confirmation form before workspace |
| 4. Direct bypass | Resident/health/overview/admin/readiness API requests deny; direct field URL still renders password gate |
| 5. Invalid input | UI confirmation mismatch and server numeric-password validation preserve restriction |
| 6. Successful change | Form disappears, session restriction false, managed operational isolation still holds |
| 7. Peer invalidation | Separate browser context's previously valid session is denied; current cookie rotates |
| 8. Administrator MFA first | Password-change API denies before enrolled MFA; UI shows MFA first |
| 9. Fresh MFA afterward | Password completion returns to challenge, old overview access/replayed code deny, fresh step restores access |
| 10. Expiry | Controlled fixture expiration denies existing restricted password change and a new temporary login; logout still allowed |
| 11. Reissue | Prior disclosed temporary credential no longer authenticates |
| 12. Activation mutual invalidation | Real issuance APIs invalidate each other; fixture-only invocation of the actual completion service rejects old token and accepts current token |
| 13. Offline exclusion | CDP network disconnect causes online-required gate and no offline workspace for known restricted account |
| 14. Reconciliation | Actual QueryClient sentinel is removed by session revalidation; synthetic owner envelope is removed from IndexedDB |
| 15. Leakage | Generated passwords/tokens absent from browser URL, local/session storage, IndexedDB values, Cache API bodies/URLs and fixture audit/application-log evidence |
| 16. Secure logout | Existing UI logout plus API logout; after real Retry-After admission, session denial and sign-in rendering are required |

Additional approved-policy coverage: after administrative deactivation, both real
recovery API actions return 403. Backend tests cover both concurrent orderings,
stored MFA/enrollment preservation, bounded request input, authorization/CSRF,
audit rollback, migration compatibility and the normal Django validator hook.
The fixture invokes activation completion directly because this batch adds no
separate activation UI/product route. This is disclosed service integration, not
a claimed browser-click activation workflow. No human UAT is claimed.

Run only the explicit opted-in disposable runner with the reviewed source-root
path and inspect redacted labels. Review both credential recovery endpoints,
pending/deactivated policy, and concurrent deactivation. Independently exercise
synthetic issuer, operational and enrolled administrator logins; invalid/valid
password change, peer invalidation, MFA/rechallenge/replay, expiry, reissue/token
mutual invalidation, cleanup, offline/query reconciliation and logout. Inspect
browser storage/caches/URLs and fixture audit/application logs for leakage without
copying credentials into evidence. No production endpoint or fixture-control route
may be substituted. Exact commands and source references are recorded above.

An offline device cannot receive revocation until reconnecting. This does not
certify instantaneous offline revocation, physical Android/iOS, trusted ingress,
production logging/cache infrastructure, backup/recovery or deployment. No scope
expansion beyond approved corrections and isolated acceptance is intended.

## HANDOVER TO CHATGPT TECHNICAL LEAD — BATCH 1.1

Batch 1.1 implementation and requested isolated acceptance are complete and ready
for independent technical review. Verified on final source fingerprint
`3a83e9dc48b1eb865ced3d5887ab6e13084cc7325aa75cbc37d2762ed8d21ff2`:

- Full backend: **1143 passed, 326 subtests passed, zero failures/skips**. This
  includes credential/concurrency cases and all three previously skipped Redis
  MFA tests. Pytest 182.86s; complete backend/static command 196.59s.
- Full frontend: **538 passed, 77 files, zero failures/skips**, at original test
  timeouts with one worker. Vitest 290.96s; typecheck+suite command 312.92s.
- Real-browser acceptance: all stages passed, **158.54s** including real disclosure
  wait and honoring actual anonymous Retry-After; all owned services stopped.
- Migration consistency, Django checks and OpenAPI passed, **18.21s**; deploy
  check has only inherited W004/W008. Ruff lint/format passed. Build and targeted
  installed-Prettier checks passed, **45.59s** combined. Whitespace/source-fingerprint
  checks passed; no source changes after checkpoint.

Confirmed root cause: resident error focus was passive and could lag DOM exposure;
the controlled test fails before and passes after the narrow layout-effect fix.
Confirmed security correction: inactive state previously allowed recovery to
override deactivation; persistent approved eligibility now protects both recovery
paths and both race orderings. No auth/MFA/CSRF/audit/GIS/rate control was weakened.

Owner policy approvals are complete and listed above. No further implementation
decision was invented. Please review the marker's in-progress token meaning,
default-false compatibility, source map, API contracts and evidence before deciding
technical acceptance. Retain these explicit limits rather than claiming a clean
repository-wide format check or production readiness:

- 179 pre-existing full-tree formatting findings, including the otherwise narrowly
  edited Profiling.tsx; baseline HEAD also fails that check.
- Incidental transient-cache Prettier 3.10.3 fetch deviated from the instruction;
  no project dependency/lock changed, final checks used installed 3.10.1.
- Two earlier activation-fixture completion rejections had no proven root cause;
  subsequent diagnostic and final frozen runs passed. Preserve this repeatability
  risk for the recommended Batch 1.2 review, not as a concealed resolved defect.
- No human UAT/physical-device/trusted-ingress/production/recovery acceptance.
  Offline revocation cannot arrive before reconnection. No frontend lint or
  test:e2e package script exists; the explicit real-browser harness was executed.

Final Git: same repository/branch/base recorded above, **30 modified tracked files
and 15 new untracked files, nothing staged**, all source/tests/runner/docs increments
preserved. No commit, push, merge, deploy, operational DB/Redis connection, production
credential change, reset or original worktree cleanup. The no-source-change
fingerprint check and `git diff --check` passed after documentation completion.

Recommended next batch and prerequisites are recorded above: independent review,
then separately authorized acceptance-fixture repeatability and controlled
reactivation design. Administrator creation/redesign, lost-MFA recovery and full
operational authorization migration remain deferred. Any publication or rollout
requires Adrian's explicit approval; none is requested or performed here.

Offline/GIS tracker remains **31/40 (77.5%)**, previous 77.5%, change **0 percentage
points**. This batch provides scoped security/QA evidence, not a whole-BIMS or
production completion score.
