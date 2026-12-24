# BIMS-B02-IMPLEMENT - staff identity implementation and acceptance

Date: 2026-12-21. Implementation and functional acceptance runs are complete;
final provenance/independent cleanup verification is blocked by the tool approval
service usage limit. The final verification addendum is authoritative over earlier
in-progress notes. This report supersedes the design's pending decision gates,
not the accepted Batch 1.2 security policy. Synthetic disposable infrastructure only.

## 1. Assignment and baseline

Approved scope is A-D: create an identity, deliberately assign its first operational
role, separately issue a temporary password, and require password change. Managed
operational isolation remains. E, administrator provisioning (Batch 3), workspace
redesign (Batch 4), deployment and operational migrations remain outside this task.

Canonical repository: `C:\Users\ASUS\bims-https\approved-sync-20261214`.
Branch: `feature/account-security-finalization`.
Base/current HEAD: `f0e51d496ece6274889d6a418639c75d1ee759dd`.
Origin: `https://github.com/Wykernz/Barangay-Information-System.git`.
Upstream: `origin/feature/account-security-finalization`; verified local tracking
ahead/behind 0/0. The initial live remote check matched this base; this task does not
claim a later fetch or publication. Initially three tracked design-support documents
were modified and STAFF_IDENTITY_BATCH2_DESIGN.md was untracked; index empty.

## 2. Representation and lifecycle

User remains canonical. AccountAuthorization existence defines managed status,
including role=NULL. Its `provisioning_origin` is `existing` by compatibility default
or `staff_identity` only in the new creation service. Supported subsequent writers
preserve it. This is application provenance, not a DBA-proof immutable history.
Unmanaged users are never backfilled. There is no assignable unassigned role.

| State | Persisted facts | Next permitted operation |
|---|---|---|
| Unassigned identity | staff origin, NULL role, inactive, unusable password, pending false, revision 1, no privileges/credential history/classification | First-role assignment |
| Awaiting initial password | Operational role, inactive/unusable, pending true, revision incremented | Separate temporary issuance |
| Mandatory change | Active, assigned, pending false, password_change_required true, issued/expiry dates | Restricted password-change flow; authorized reissue |
| Expired temporary password | Same credential flags with elapsed server expiry | Authorized reissue; existing expiry denial remains |
| Active assigned | Password changed; temporary requirement cleared | Managed session; operational isolation still applies |
| Deactivated / role changed | Role retained, inactive, pending false, classification retained | Existing reviewed reactivation |
| Inconsistent / historical inactive | Review required; no inferred initial eligibility | Existing explicit review |
| Existing recovery pending | Compatibility origin or prior established password; pending eligibility retained | Existing approved recovery protocol |
| Legacy unmanaged | No authorization | Existing legacy behavior |
| System administrator | Existing assigned administrator | Existing MFA/credential controls; no staff promotion path |

Deactivation of NULL-role identities is rejected before any mutation. No new
cancellation, restoration, delete or conversion workflow is exposed.

## 3. Database changes and reversal

0008 depends on 0007. It adds nonnullable provenance with compatibility default,
replaces the role check, makes role nullable, then installs role/origin and
unassigned-not-pending checks. Existing revision, classification, timestamp and
credential checks remain. Historical migrations 0001-0007 are unchanged.

Allowed combinations: existing origin requires one of four assigned roles; staff
origin permits NULL or one of the three operational roles, never system_admin.
NULL role cannot have initial_activation_pending=true. Checks explicitly handle
SQL NULL rather than relying on an UNKNOWN result to reject invalid rows.

The last forward operation is RunPython(noop, guard_reverse), so its reverse guard
runs first, before removing any check, column or nullability. Any staff-origin row,
even already assigned, or any NULL-role row blocks reversal. Do not alter/delete
records to make downgrade pass. A used workflow requires reviewed roll-forward.

The isolated worker retains historical 0004/0005 and 0006/0007 preservation assertions
and adds 0007/0008 checks. It owns a different native cluster from retained race
records. It compares full User rows, prior authorization columns, MFA bytes/counters,
grants, audit rows and an operational created_by reference. Clean reversal before new
use and guard rejection after staff-origin use are checked. No operational DDL ran.

## 4. Backend and API contracts

All URLs below are under `/api/v1/administration/accounts/`; the existing feature
flag, current administrator MFA, capabilities, CSRF and private/no-store responses
remain authoritative. execute_service revalidates MFA under the administration lock.

| Method/path | Strict request | Result |
|---|---|---|
| POST collection | username, display_name strings only | 201 directory row, NULL role, no credential |
| POST `{id}/initial-role/` | role from three operational values; expected_revision canonical decimal string | First transition only; inactive/pending, no password |
| POST `{id}/role/` | Same role/revision schema | Existing change semantics; same-role no-op when current; disabling/review/grant removal otherwise |
| POST `{id}/temporary-password/` | Empty object | Existing one-time private temporary disclosure, revision increment, mandatory change |
| POST `{id}/activation/` | Empty object | New staff before first completed password change denied; existing cohort compatibility retained |
| POST `{id}/deactivate/` | Empty object | Assigned lifecycle only; NULL role denied without mutation |

Actual input types are checked before coercion. Unknown fields, role/admin/credential/
origin injection, controls, invalid UTF-8, empty/overlong names and invalid usernames
are rejected. Username admission normalizes through Django and checks case-insensitive
availability under the common lock; exact database uniqueness remains unchanged.
Revision strings match positive canonical decimal digits and cannot exceed signed
bigint 9223372036854775807. JavaScript never converts them to Number.

Malformed input is 400. Authentication uses existing 401/403 behavior; CSRF and
administrator/capability denials remain 403. Verified stale/consumed first assignment
returns generic 409. Unavailable/protected/ineligible first targets are generic 403.
Denial audit failure returns fixed sanitized 503. A malformed request, invalid CSRF,
unverified actor or admission rejection does not create a first-role business audit.

Directory additions: authorization_revision string/NULL, lifecycle_status,
initial_role_assignment_eligible and initial_credential_eligible. The separate
temporary_password_eligible projection preserves ordinary recovery/reissue and
confirmed existing administrator recovery, rather than misusing initial eligibility.
Read-only provenance explains cohort state. Existing directory fields remain.

Search covers username and display-name components, max 150. Status and role filters
combine before count/pagination; `role=unassigned` is an absence filter only, never a
Role or assignment value. Ordering is username/pk and page size 25. Correlated EXISTS
and CASE annotations avoid full-directory materialization and per-row queries.
OpenAPI explicitly describes strict request objects, nullable role/revision and
400/401/403/409/503 responses where applicable.

## 5. Authentication, credentials and legacy boundaries

Shared Python lifecycle predicates require an actual assigned recognized role.
Equivalent database role/origin predicates protect revision/session/MFA queries.
Principal loading still rejects NULL roles. Managed isolation remains based on
authorization existence. No operational capability map or endpoint permission changed.

New-cohort activation-token issuance and completion reject before first password
change; both sides check provenance, assigned role and existing lifecycle eligibility.
Existing-origin tokens, token/temporary mutual invalidation, system-admin recovery,
mandatory change, expiry, session rotation and reviewed reactivation remain.

Legacy group-role and health-role writers acquire the administration advisory lock
before User row locks and reject every managed target, including NULL role. The
trusted legacy creation command shares normalized, locked username admission and is
explicitly described as legacy; it is not a combined managed provisioning shortcut.

## 6. Auditing and transaction boundaries

| Event | Bounded metadata |
|---|---|
| accounts.admin.identity_created | state=unassigned, revision=1 |
| accounts.admin.initial_role_assigned | previous_role=NULL, controlled role, previous_revision, revision |
| accounts.admin.role_change | previous_role, controlled role, previous_revision, revision |
| accounts.admin.initial_role_assignment_denied | category, target_attribution only |

New denial categories are target_unavailable, target_ineligible and stale_revision.
Attribution is target for a verified appropriate target, otherwise issuer. The
actor comes from the verified request; correlation uses existing trusted audit
context. Arbitrary input, names, reasons and credentials are not new metadata.

Creation/assignment success audit and state change commit atomically. Failure rolls
both back. InitialRoleDenied leaves execute_service's atomic wrapper first; only
the API writes the durable denial in a new atomic transaction. Audit outage logs a
fixed message and returns sanitized 503. Existing reactivation denial policy is
unchanged. No new audit schema or retention policy is introduced.

## 7. Frontend and accessibility

The current administration shell/palette is retained. Staff creation has username
and display label only. A separate target-labelled panel has an empty role selection,
explicit review checkbox, confirmation and cancellation; changing the select sends
no request. A 409 refreshes state and clears role/review before another attempt.
Creation respects current filters and focuses a visible new row action; its success
message explains that filters may hide the row. Search/status/role/page changes clear
disclosure context and unfinished role review. Status labels distinguish initial,
temporary, review, legacy and protected states; empty/loading/error states remain.

Account recovery separately issues credentials. Existing local-state-only disclosure
clears on dismissal, timeout, background, disconnect, navigation, context changes
and unmount. Credentials are not put in directory/query/browser storage.

Session responses require a validated explicit managed boolean and consistent role,
revision, health and credential properties. A managed NULL role routes to access
pending, never legacy/field/offline workspaces. Invalid responses and malformed cached
sessions purge private queries and fail closed. Superseded/aborted asynchronous
responses cannot restore an older offline owner. Only a healthy explicit legacy
session can use legacy routing. No offline implementation was modified.

## 8. Concurrency

Lock ordering remains administration advisory lock, actor/session revalidation,
target User lock, target authorization lock, then related credential/grant work.
New committed tests reuse the accepted private database fixture without modifying
it or flushing protected tables. Cases include two first assignments, normalized
duplicate creation, assignment versus issuance/deactivation/role change, role change
versus issuance, and actor revision revocation versus assignment. Exact final results
are pending the running full and standalone acceptance checks.

## 9. Acceptance matrix

The final addendum supplies executed evidence and the remaining verification gate. Earlier focused passes
are diagnostic evidence only until the final run completes.

| Case | Evidence location | Final status |
|---|---|---|
| B02-01 identity atomic creation | test_staff_identities; HTTP first-role tests | Pass (local) |
| B02-02 strict admission/injection/duplicates | identity/HTTP/concurrency tests | Pass (local) |
| B02-03 NULL role fault/session denial | identity and persistent authorization tests | Pass (local) |
| B02-04 legacy compatibility/fallback | legacy roles, managed/session API and App tests | Pass (local) |
| B02-05 first assignment authorization | initial-role HTTP/service tests | Pass (local) |
| B02-06 operational-role/admin protection | role injection/DB/admin regressions | Pass (local) |
| B02-07 separate credential eligibility | initial-role/credential/browser workflow | Pass (local) |
| B02-08 stale and competing assignment | initial-role and committed concurrency tests | Pass (local) |
| B02-09 restrictive race orderings | credential/reactivation/onboarding concurrency | Pass (local) |
| B02-10 existing role-change review | lifecycle/admin protection/credential tests | Pass (local) |
| B02-11 atomic success/durable denial | audit rollback/HTTP/concurrency tests | Pass (local) |
| B02-12 cohort token protocol | new-origin issue/completion denial + old cohort/browser | Pass (local) |
| B02-13 change/session/isolation/grants | existing backend and App regressions/browser | Pass (local) |
| B02-14 secret redaction/disclosure | exception reporter and real browser leak checks | Pass (local) |
| B02-15 separate accessible UI | StaffIdentityManagement and disclosure/reactivation | Pass (local) |
| B02-16 built real HTTP workflow/Redis | updated existing CDP/native browser harness | Pass (local) |
| B02-17 preservation/reverse safety | owned fresh-cluster migration worker | Pass (local) |
| B02-18 full tooling/provenance/cleanup | final execution/provenance below | Partial: final native provenance/cleanup blocked |

## 10. Executed validation and corrections

No baseline historical count is presented as new acceptance. Current runs:

- Focused backend first run: 186 passed, one audit-metadata assertion failed, one
  pre-existing MFA fixture time-boundary setup error, 80.34s. Metadata assertion now
  includes revisions; that credential fixture uses a consistent synthetic clock.
- Expanded focused run: 138 passed, two failed, 75.74s. Historical migration reversal
  correctly encountered retained new-origin records; assertions moved into the fresh
  worker. A partial historical project state omitted households; the worker now uses
  complete app state for operational-reference checks.
- Expanded follow-up: 164 passed, six failed, 125.86s. Five newly written fault tests
  expected 403 instead of actual existing 401, and an old creation test expected an
  assigned role. Assertions were corrected; application denial behavior was retained.
- Frontend focused runs exposed stale wire fixtures, a misplaced filter block and
  ambiguous global text selectors. Contracts/filter placement were corrected and
  tests now identify table cells and await directory refresh. Four new UI tests passed.
- Initial frontend startup was sandbox-blocked by esbuild ancestor access; elevated
  authorized rerun started normally. An early full run was interrupted while fixtures
  were being updated; it is not acceptance evidence.
- Later full frontend: 572 passed, one failed, 79 files, 199.68s. The remaining failure
  was the Deactivated option/cell text ambiguity; the assertion is now cell-scoped.
- Typecheck passed. Built frontend passed: Vite 2321 modules, build 9.13s. A final
  rebuild after final test-source edits is still required for complete provenance.
- Ordinary and administration-enabled isolated schema checks both passed, including
  makemigrations --check, migration-state check, Django check and validated OpenAPI.
  check --deploy returned existing W004 (HSTS) and W008 (SSL redirect) warnings in
  the disposable HTTP fixture; neither was suppressed or presented as deployment proof.
- First updated browser attempt stopped at the new identity form before creation:
  the runner clicked before React mounted the new section. It now awaits the actual
  control/panel; no product budget or access policy was changed.
- An earlier full backend run was deliberately interrupted to update direct serializer
  regression callers to the SQL projection. Only its identified disposable PostgreSQL
  and Redis processes were then stopped; ignored evidence retained. No passing full
  suite is claimed for that attempt.
- One PowerShell editing command initially used a duplicated frontend path and made
  no edit. One rg glob used Windows-invalid filename syntax. Both source-discovery/
  command mistakes were corrected. Ruff formatting/import findings were corrected.

Exact final commands, counts/durations and snapshots are recorded in section 18. No lint or Playwright npm script exists; do not claim
those commands passed. The approved existing real-browser CDP harness is used.

## 11. Browser acceptance

The runner now creates an identity through the actual UI, proves no role/credential
side effect, checks pre-assignment credential/login/deactivation denial, explicitly
assigns its first role, checks stale denial accounting and new-origin token denial.
The same created account then follows the existing real temporary-disclosure/login/
mandatory-change/old-session/expiry/isolation/leakage workflow. Existing real review,
fresh/replayed MFA, visibility/disconnect/timeout and legacy-token cases remain.
This describes implemented runner coverage, not a claim that the latest run passed.

## 12. Provenance and cleanup

Final source/build/runner fingerprints and snapshot equivalence remain pending.
Ignored `.local` evidence and browser profiles are not checkpoint files. No credential,
environment file, generated frontend artifact, private data or unrelated runtime
material is intended for the final inventory. Normal completed isolated attempts
reported PostgreSQL, Redis and browser HTTP fixture shutdown; interrupted ownership
was separately verified and stopped without deleting existing worktrees or branches.

## 13. Inventory and deviations

The final complete modified/new inventory and whitespace checks will be appended.
Beyond the proposed 50-path plan, a small `initial_role_audit.py` isolates fixed denial
signals/writing from the API, mirroring accepted reactivation structure. `accounts/tests.py`
and `test_mfa_http.py` require exact existing session-schema/creation-contract updates;
these concrete dependencies were reported before those edits. The final acceptance
document is an explicitly permitted additional documentation path. Unnecessary
planned files are left unchanged; this is not a requirement to touch all 50 paths.

## 14. Remaining risks and rollout limits

Acceptance is incomplete while final checks run. Nullable-role and explicit managed
wire contracts require coordinated backend/frontend rollout. Old combined create and
revision-free role-change callers deliberately receive validation failure; no hidden
compatibility shim exists. Application provenance is not immutable against privileged
SQL. CI username admission is an application/shared-lock policy, not a new global
case-insensitive database index or historic-identity merge.

Operational endpoint integration, explicit sensitive grants, actual deployment and
operational preflight remain separately authorized work. Physical devices, trusted
LAN HTTPS, offline revocation before reconnect, backup/restore and production behavior
are not established by these disposable tests. No production readiness is claimed.

## 15. Technical-lead communication

D1-D7 and five corrections are adopted from the explicit implementation instruction.
No unresolved owner choice is needed to continue this bounded implementation. The
historical migration-worker move preserves reverse safety and old assertions rather
than weakening the accepted fixture. Extra API flags distinguish initial issuance
from ordinary/admin recovery. Main/capability/GIS/offline/deployment sources are not
used to make managed staff appear operationally enabled.

## 16. Git and proposed checkpoint

Nothing staged, committed, pushed, merged or deployed. Branch/base/upstream remain
as above. No branch/worktree deletion, reset, clean or operational data mutation.
Observed local Main is 4f2a898252bc50ff9677837c0412ad2349f23776; no Git ref-writing
command was executed by this task. Final Git status/counts will be appended.

Proposed title only: `feat(accounts): separate staff identity creation and initial role assignment`.
Proposed body: describe managed nullable-role identities/provenance, explicit revision-
checked role operations, temporary-first protocol, legacy/session/audit boundaries,
executed final evidence and remaining operational/deployment limits. No checkpoint
is authorized until a separate instruction.

## 17. Progress and recommendation

Original offline/GIS completion remains **31/40 = 77.5%**, previous **77.5%**, delta
**0 percentage points**. This task does not award unrelated progress. Batch 2
implementation is under acceptance, not yet accepted or ready for checkpoint.
Batch 3 remains separately scoped and outstanding; all Sprint 2 work is not complete.

## 18. Final verification addendum - authoritative handover

**Status: implementation complete; final checkpoint preparation partially blocked.**
All required functional suites below completed successfully. The last attempted
native provenance verification was not executed: automatic approval review could
not complete because the tool service usage limit was reached. This was a review
service failure, not an unsafe-action determination. It was not bypassed. No
commit, push, merge, deployment or operational migration was attempted.

### Final executed results

| Check | Actual result | Evidence |
|---|---|---|
| Full backend, final read-only schema and direct role validation assertion | **1496 passed, 326 subtests passed; 207.97s; exit 0** | acceptance-xRS1Ff |
| Full frontend, final formatted source | **576 passed, 79 files; 260.81s; exit 0** | Canonical Windows worktree |
| Frontend build including tsc --noEmit | **2321 modules; 9.15s; exit 0** | Canonical frontend/dist, ignored |
| Explicit npm typecheck | **Passed; exit 0** | Final frontend source |
| Scoped Prettier check | **All matched files passed; exit 0** | All changed frontend inputs and browser JS |
| Ruff | **Passed; exit 0** | Backend plus changed Python acceptance runners |
| Ordinary schema/migration/Django/OpenAPI checks | **Passed; exit 0** | acceptance-1z1yY1 |
| Administration-enabled schema/migration/Django/OpenAPI checks | **Passed; exit 0** | acceptance-hulngm |
| Standalone committed concurrency | **21 passed; 19.24s; exit 0** | acceptance-VyIhtC |
| Built real-HTTP browser, final source/build | **Passed all stages; exit 0** | acceptance-57TA93 |
| Focused explicit read-only schema/API contracts | **54 passed; 23.83s; exit 0** | acceptance-sHcmPT, before final test-helper cleanup |

The final backend increase over accepted Batch 1.2 history is 122 cases
(1374 -> 1496), with the same 326 subtests. Frontend increase is 20
(556 -> 576), with one additional test file. Historical counts are comparison
baselines, not newly rerun baseline checkouts.

The final schema checks reported only the existing disposable-HTTP W004 HSTS and
W008 HTTPS-redirect deployment warnings. No warning was suppressed. They are not
production configuration acceptance. No npm lint or Playwright e2e script exists;
the approved CDP harness supplied the actual browser evidence instead.

### Exact final execution commands

All native commands used the existing Debian virtual environment through this
PowerShell-compatible invocation prefix, with the arguments shown below:

```powershell
wsl.exe -d Debian -- bash -lc 'cd /mnt/c/Users/ASUS/bims-https/approved-sync-20261214 && env BIMS_ISOLATED_SECURITY_ACCEPTANCE=1 bash scripts/run-native-acceptance.sh -q --tb=short'
wsl.exe -d Debian -- bash -lc 'cd /mnt/c/Users/ASUS/bims-https/approved-sync-20261214 && env BIMS_ISOLATED_SECURITY_ACCEPTANCE=1 bash scripts/run-native-acceptance.sh --schema'
wsl.exe -d Debian -- bash -lc 'cd /mnt/c/Users/ASUS/bims-https/approved-sync-20261214 && env BIMS_ISOLATED_SECURITY_ACCEPTANCE=1 BIMS_ADMINISTRATION_ENABLED=true bash scripts/run-native-acceptance.sh --schema'
wsl.exe -d Debian -- bash -lc 'cd /mnt/c/Users/ASUS/bims-https/approved-sync-20261214 && env BIMS_ISOLATED_SECURITY_ACCEPTANCE=1 bash scripts/run-native-acceptance.sh accounts/test_staff_identity_concurrency.py accounts/test_credential_concurrency.py accounts/test_mfa_concurrency.py accounts/test_reactivation_concurrency.py -q --tb=short'
wsl.exe -d Debian -- bash -lc 'cd /mnt/c/Users/ASUS/bims-https/approved-sync-20261214 && env BIMS_ISOLATED_SECURITY_ACCEPTANCE=1 BIMS_SECURITY_BROWSER_ROOT=/mnt/c/Users/ASUS/bims-https/approved-sync-20261214 bash scripts/run-native-acceptance.sh --account-security-browser'
wsl.exe -d Debian -- bash -lc 'cd /mnt/c/Users/ASUS/bims-https/approved-sync-20261214 && /home/Adrian/bis-gis/.venv/bin/python -m ruff check backend scripts/account_security_browser.py scripts/test_backend_native.py scripts/staff_identity_migration_acceptance.py'
```

Frontend commands ran in the canonical frontend directory:

```powershell
npm.cmd test -- --run --maxWorkers=1
npm.cmd run build
npm.cmd run typecheck
node node_modules/prettier/bin/prettier.cjs --check src/api.ts src/App.tsx src/App.access.test.tsx src/api.credential.test.ts src/api.lifecycle.test.ts src/features/administration/AdministratorWorkspace.tsx src/features/administration/StaffIdentityManagement.test.tsx src/features/administration/TemporaryCredentialDisclosure.test.tsx src/features/administration/AccountReactivation.test.tsx src/features/administration/administration.css src/features/field/LocationSync.test.tsx src/pwa/OfflinePreparation.test.tsx ../scripts/check_account_security_browser.mjs
```

### Browser and concurrency outcomes

The final browser passed actual role-free UI creation; pre-assignment credential,
login and deactivation denial; deliberate initial role confirmation; exactly one
assignment audit and no automatic issuance; consumed assignment 409; initial token
denial; deliberate existing-role change retaining review and removing initial
eligibility; separate temporary disclosure; mandatory change; session rotation and
peer/old-credential rejection; managed operational denial; expiry; existing token
compatibility; administrator MFA/enrollment preservation; private query/browser
storage/URL/cache/audit/log leak checks; and secure logout. Real MFA and anonymous
admission denials were honored using their actual Retry-After; budgets were unchanged.

The 21-case standalone run includes seven new onboarding race cases plus accepted
credential/MFA/reactivation cases. Two first assignments yield one success and one
durable 409 denial. Normalized duplicate creation reserves one identity. Assignment
versus issuance/deactivation/role change preserves restrictive order. Role change
versus issuance respects the target revision. Actor revocation yields either a
prior valid success or 401/403 denial, with no unauthorized business-denial audit.
Existing serialized temporary reissue retains last-valid credential semantics.

### Matrix completion and remaining gate

B02-01 through B02-17: **passed within synthetic local A-D scope**, using the final
full backend/frontend, migration-worker, standalone and real-browser evidence above.
B02-18: tooling and final repository/whitespace checks **passed**; final
fingerprint/snapshot equivalence and independent native cleanup verification remain
**blocked/unexecuted**.
The earlier table's Pending labels are superseded by this explicit disposition.

Do not rerun the complete suites solely because the approval service failed: first
verify unchanged source and build against the final snapshots when tool access is
restored. If they match, retain the executed evidence. If they differ, scope the
necessary revalidation honestly.

### Provenance facts and limits

Earlier intermediate manifests and snapshot comparisons passed and remain preserved
in ignored .local files. They do not establish the final backend fingerprint after
the explicit read-only field/schema-regression edits. The final v4 manifest/check
was blocked before execution; no final backend hash or final all-snapshot match is
claimed. The last recorded unchanged frontend inputs/build were:

```text
frontend inputs (236 files): 2a89293c2e93719e2a9c3e02fb1d3876edf6796f9cd54501933c491fa20a2d68
frontend runtime (157 files): 42b794e6e89da508e35639aa5524e3e9a0a939bb429b9cf38049426035dd3bee
frontend dist (52 files): 4f344010e0938d30b0644adf84918cfe51692d6a410d684f91adc13032f949f4
native runners (4 files): d44ba3a420a7b60458d96fd44d7aaceb70c4836876f34bf5fe262847ba546000
all browser/native runners (6 files): e69f2d477810d231481bdefbc787b034d3370b5acbb1b8235d3f950772dcdfb3
```

Those are recorded observations, not a substitute for the blocked final verification.
Every completed final runner reported its owned PostgreSQL/Redis shutdown, and the
browser reported HTTP fixture shutdown. The earlier interrupted owned processes
were separately stopped with path/ownership checks. A final independent scan for
remaining owned processes/PID files has not run; ignored artifacts remain retained.

Final repository-only checks remained available without the blocked native action.
They verified the feature branch and full base HEAD above, local upstream 0/0,
41 modified tracked + 11 untracked = 52 intentional paths, and zero staged.
Tracked git diff --check and the tracked/untracked trailing-whitespace scan passed.
Local Main still equals 4f2a898252bc50ff9677837c0412ad2349f23776. The native provenance
command itself was blocked; independent native cleanup verification was not run.
No Git ref-writing operation occurred. The complete inventory is below.

### Verified implementation references

| Source location | Implemented boundary |
|---|---|
| backend/accounts/staff_identities.py:87 | create_staff_identity |
| backend/accounts/staff_identities.py:129 | assign_initial_staff_role |
| backend/accounts/staff_identities.py:20 | Canonical revision validation |
| backend/accounts/admin_services.py:87 | Existing role change with expected revision |
| backend/accounts/admin_services.py:177 | NULL-role deactivation denial |
| backend/accounts/initial_role_audit.py:11 | Bounded denial signal |
| backend/accounts/initial_role_audit.py:29 | Separate atomic denial audit writer |
| backend/accounts/lifecycle.py:10 | Assigned-role predicate |
| backend/accounts/lifecycle.py:28 | Ordinary recovery eligibility |
| backend/accounts/lifecycle.py:39 | Authenticated lifecycle eligibility |
| backend/accounts/lifecycle.py:49 | Equivalent SQL lifecycle filters |
| backend/accounts/migrations/0008_staff_identity_onboarding.py:6 | Reverse guard |
| backend/accounts/admin_api.py:297 | Locked/current-MFA execute_service wrapper |
| backend/accounts/admin_api.py:454 | Bounded annotated directory query |
| backend/accounts/admin_api.py:743 | Role-free create action |
| backend/accounts/admin_api.py:804 | Separate initial-role action/post-rollback writer |
| backend/accounts/admin_api.py:836 | Existing role-change action |
| frontend/src/api.ts:87 | Strict complete session validation |
| frontend/src/api.ts:123 | Abort/supersession-safe session reconciliation |
| frontend/src/features/administration/AdministratorWorkspace.tsx:340 | Role-free creation submission |
| frontend/src/features/administration/AdministratorWorkspace.tsx:364 | Deliberate role confirmation submission |

### Additional corrections and disclosure

The later review added a trailing-newline revision rejection and regression, explicit
OpenAPI examples/filters, and explicit declared-field read_only flags plus schema
assertions. A test helper now asserts the real invalid-role ValidationError directly.
An accidental rerun of an ignored fixture updater briefly filled deliberately invalid
session cases; only those inserts were restored and exact prior-source manifest
equivalence was verified before further intentional edits. A scoped formatter warning
was fixed and the final full frontend suite/build/checks above reran successfully.

One early verbose pytest setup failure printed disposable synthetic MFA fixture
values in the tool transcript. They are not repeated in this report or checkpoint
inventory; that cluster stopped. Later runs used short tracebacks and a stable
credential-fixture clock. No production credential or production account was involved.
The Windows python.cmd wrapper was unavailable because its expected backend .venv
was absent; the established native Python was used instead, without installing or
upgrading dependencies.

### Handover disposition and proposed checkpoint message

Ready for technical-lead review of the implementation and executed functional
evidence. **Not yet ready to attest a fully verified final Git checkpoint** until
the blocked provenance and independent native cleanup checks run.
Do not stage or publish based on this handover alone; Git authorization is separate.

Proposed title (not committed):
`feat(accounts): separate staff identity creation and initial role assignment`

Proposed body (validation gate must be resolved before using it):

```text
Create managed unassigned identities with guarded provenance and nullable roles.
Separate revision-checked initial assignment from role changes and credential issuance.
Preserve mandatory change, reviewed reactivation, administrator MFA, legacy boundaries
and managed operational isolation; audit bounded first-role denials after rollback.

Validate with 1496 backend tests and 326 subtests, 576 frontend tests,
21 standalone concurrency cases, isolated migration/schema checks and real HTTP browser.
Complete and record final provenance/independent cleanup verification before checkpoint.

Operational rollout/migrations, endpoint integration and Batch 3/4 remain separate.
```

Main and production were untouched by this task. No commit/push/merge/deployment,
operational migration, deployed-account modification, branch/worktree deletion,
reset/clean or dependency upgrade occurred. Batch 3 remains outstanding and requires
its own authorization. Original offline/GIS remains **31/40 = 77.5%**, previous 77.5%,
delta **0 percentage points**; all Sprint 2 work is not declared complete.


## Complete intentional file inventory

Status is relative to the base HEAD; all paths remain unstaged.

| Path | Change | Purpose |
|---|---|---|
| `backend/accounts/activation.py` | Modified | Assigned-role and temporary-first cohort issue/completion guards. |
| `backend/accounts/admin_api.py` | Modified | Strict separate actions, revision contracts, denial boundary, SQL directory and explicit schema. |
| `backend/accounts/admin_services.py` | Modified | Remove combined provisioner; revision-check changes; reject NULL-role deactivation. |
| `backend/accounts/initial_role_audit.py` | New | Fixed denial categories and separate atomic durable writer. |
| `backend/accounts/lifecycle.py` | Modified | Assigned-role Python/SQL predicates and token cohort eligibility. |
| `backend/accounts/management/commands/assign_health_role.py` | Modified | Lock ordering and managed-target denial. |
| `backend/accounts/management/commands/create_staff_account.py` | Modified | Shared normalized locked username admission; legacy-only help. |
| `backend/accounts/migrations/0008_staff_identity_onboarding.py` | New | Additive origin/nullable-role checks; first reverse-operation guard. |
| `backend/accounts/models.py` | Modified | Nullable managed role and provenance/combination constraints. |
| `backend/accounts/roles.py` | Modified | Shared lock before User; deny every managed legacy-mutation target. |
| `backend/accounts/serializers.py` | Modified | Explicit managed session response schema. |
| `backend/accounts/staff_identities.py` | New | Atomic identity and first-assignment services; strict shared validation. |
| `backend/accounts/test_account_lifecycle.py` | Modified | Revision callers; historical assertions invoked in owned worker. |
| `backend/accounts/test_admin_http.py` | Modified | Exact managed session response contract. |
| `backend/accounts/test_admin_role_protection.py` | Modified | Explicit target revision with existing administrator assertions. |
| `backend/accounts/test_admin_security.py` | Modified | Explicit new-service setup and existing-cohort token compatibility. |
| `backend/accounts/test_credentials.py` | Modified | Separate setup/revisions, stable credential clock, isolated historical migration assertions. |
| `backend/accounts/test_exception_redaction.py` | Modified | New create/first/change request-path redaction coverage. |
| `backend/accounts/test_initial_role_assignment.py` | New | HTTP/service/schema/revision/audit/token/filter/rollback regressions. |
| `backend/accounts/test_mfa_http.py` | Modified | Verified role-free creation contract and unassigned state assertion. |
| `backend/accounts/test_persistent_authorization.py` | Modified | Managed NULL role distinguished from missing authorization. |
| `backend/accounts/test_reactivation_directory.py` | Modified | Existing assertions exercise bounded annotated real-directory projection. |
| `backend/accounts/test_staff_identities.py` | New | Admission/atomicity/schema/fault-session/legacy/query-count cases. |
| `backend/accounts/test_staff_identity_concurrency.py` | New | Committed onboarding, duplicate, followup and actor-revocation races. |
| `backend/accounts/test_staff_identity_migration.py` | New | Suite facade invokes a separately owned fresh migration worker. |
| `backend/accounts/test_staff_roles.py` | Modified | Legacy health writer managed-target guard regressions. |
| `backend/accounts/tests.py` | Modified | Exact session schema/legacy wire shape and required managed field. |
| `backend/config/urls.py` | Modified | Emit managed from authorization existence. |
| `docs/ARCHITECTURE.md` | Modified | Implemented representation, integration and audit boundaries. |
| `docs/DECISIONS.md` | Modified | Adopt explicit D1-D7/corrections and bounded implementation decisions. |
| `docs/IMPLEMENTATION_STATUS.md` | Modified | Actual scoped progress, acceptance evidence and limits. |
| `docs/REQUIREMENTS_TRACEABILITY.md` | Modified | B02 requirement/evidence mapping without unrelated completion credit. |
| `docs/RUNNING.md` | Modified | New administration flow and owned disposable acceptance instructions. |
| `docs/STAFF_IDENTITY_BATCH2_ACCEPTANCE.md` | New | Consolidated implementation, evidence, inventory, risks and handover. |
| `docs/STAFF_IDENTITY_BATCH2_DESIGN.md` | New | Preserve dated design and point to approved implementation/evidence. |
| `frontend/src/App.access.test.tsx` | Modified | Managed NULL/invalid/cache/session routing; healthy legacy contracts. |
| `frontend/src/App.tsx` | Modified | Explicit validated managed routing and private-query guards. |
| `frontend/src/api.credential.test.ts` | Modified | Restricted managed session reconciliation contract. |
| `frontend/src/api.lifecycle.test.ts` | Modified | Invalid/contradictory/revision/stale-owner response regressions. |
| `frontend/src/api.ts` | Modified | Required validated managed contract; strict revisions; stale request cancellation. |
| `frontend/src/features/administration/AccountReactivation.test.tsx` | Modified | Richer server eligibility fixtures and unambiguous status-cell assertion. |
| `frontend/src/features/administration/AdministratorWorkspace.tsx` | Modified | Separate create/confirm/issue forms, honest statuses, filters, conflict/focus/empty states. |
| `frontend/src/features/administration/StaffIdentityManagement.test.tsx` | New | Distinct operation, exact revision, cancel/conflict/filter/focus cases. |
| `frontend/src/features/administration/TemporaryCredentialDisclosure.test.tsx` | Modified | Server eligibility fixtures; existing disclosure cleanup assertions retained. |
| `frontend/src/features/administration/administration.css` | Modified | Approved ash/pencil/paper/border/graphite palette within current shell. |
| `frontend/src/features/field/LocationSync.test.tsx` | Modified | Healthy legacy session fixture fields only; no sync implementation change. |
| `frontend/src/pwa/OfflinePreparation.test.tsx` | Modified | Healthy legacy session fixture fields only; no preparation implementation change. |
| `scripts/account_security_browser.py` | Modified | Synthetic new/compatibility cohorts and private bounded audit/state control evidence. |
| `scripts/check_account_security_browser.mjs` | Modified | Actual create/first/change UI and unchanged-budget admission-aware real browser checks. |
| `scripts/run-native-acceptance.sh` | Modified | Opt-in isolated migration worker mode. |
| `scripts/staff_identity_migration_acceptance.py` | New | Fresh-cluster historical and new preservation/reverse-guard assertions. |
| `scripts/test_backend_native.py` | Modified | Dispatch owned migration worker after disposable database identity verification. |

Inventory: **41 modified tracked + 11 untracked = 52 intentional paths; zero staged**.
Four additions beyond the 50-path proposal: denial module, accounts/tests.py, test_mfa_http.py, and this report. Two planned files remain unchanged: backend/accounts/credentials.py (shared lifecycle helper integration is sufficient) and frontend/src/api.test.ts (it has no healthy response fixture to update).
No deleted path, environment file, generated build, private key, local evidence or unrelated source is included.

HANDOVER TO CHATGPT TECHNICAL LEAD

## Batch 2 final closeout - 2026-12-21

This addendum supersedes earlier pending provenance and cleanup
dispositions. Historical failed attempts and original acceptance
evidence remain preserved.

Technical-lead disposition: accepted within approved synthetic
local A-D scope. B02-01 through B02-18 are accepted within that
scope. Production readiness is not established.

Final executed functional acceptance:
- Backend: 1496 passed and 326 subtests.
- Frontend: 576 passed across 79 files.
- Standalone concurrency: 21 passed.
- Ordinary and administration-enabled schema checks passed.
- Isolated migration preservation and reverse-guard checks passed.
- Typecheck, build, Ruff and scoped Prettier passed.
- Built real-HTTP browser acceptance passed.

Final source verification:
- All 221 backend files matched all five final snapshots.
- Native runner files matched the four native acceptance snapshots.
- Browser runner files matched the final browser snapshot.
- Frontend inputs, runtime inputs and dist matched the recorded
  final accepted manifests.
- No full-suite rerun was required for documentation-only closeout.

Final SHA-256 group fingerprints:

- backend: 50ff2dec275f03be1d909df890937aa7e5a882c707ee01b27a2535c726619db6
- frontend: 2a89293c2e93719e2a9c3e02fb1d3876edf6796f9cd54501933c491fa20a2d68
- frontend_runtime: 42b794e6e89da508e35639aa5524e3e9a0a939bb429b9cf38049426035dd3bee
- dist: 4f344010e0938d30b0644adf84918cfe51692d6a410d684f91adc13032f949f4
- native_runner: d44ba3a420a7b60458d96fd44d7aaceb70c4836876f34bf5fe262847ba546000
- browser_runner: e69f2d477810d231481bdefbc787b034d3370b5acbb1b8235d3f950772dcdfb3

Independent cleanup verification:
- No PostgreSQL PID files remained in the five final snapshots.
- No disposable Redis directories remained populated there.
- No snapshot-associated native processes were found by the
  targeted /proc inspection.
- Windows CIM inspection found no matching acceptance browser
  or Node processes.
- These are targeted cleanup checks, not exhaustive system audits.

Final intentional inventory: 41 modified tracked files and
11 untracked files, totaling 52 paths before staging.
Tracked and untracked whitespace checks passed.

The project owner authorized documentation closeout, commit and
push to feature/account-security-finalization only.

Main merge, production deployment, operational migrations,
Batch 3 and Batch 4 remain separately authorized work.
Offline/GIS remains 31/40 (77.5 percent), unchanged.
