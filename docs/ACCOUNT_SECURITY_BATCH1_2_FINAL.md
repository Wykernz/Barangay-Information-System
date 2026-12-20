# BIMS-B01.2-FINAL - security acceptance and technical handover

**Current closeout:** the [BIMS-B01.2-CLOSE section](#bims-b012-close---approved-denial-auditing-and-checkpoint-preparation)
at the end supersedes the earlier denial-audit approval gate, source fingerprints,
test totals and Git inventory. The original accepted FINAL handover below is
retained as historical evidence; it is not a claim that closeout checks were
executed during that earlier run.

Date: 2026-12-20. Synthetic isolated acceptance complete. Results below distinguish
executed evidence from inherited owner-reported results. Ready for independent
technical review and an owner-authorized Git checkpoint; no publishing performed.

## Identity, scope and preserved work

Canonical repository: `C:\Users\ASUS\bims-https\approved-sync-20261214`.
Branch: `feature/account-security-finalization`.
HEAD: `8f5c1944a5e2b8a856530ffcced2f1f91f1e376b`.
Upstream: `origin/feature/account-security-finalization`.
Origin: `https://github.com/Wykernz/Barangay-Information-System.git`;
fork: `https://github.com/adrianjoseph840-ship-it/Barangay-Information-System.git`.
These are locally configured identities, not verification of current remote HEAD;
no fetch or publishing was required.

Assignment: review all accumulated Batch 1.2 account-lifecycle/reactivation work,
correct proven defects narrowly, verify production exception redaction, assess
the concurrency fixture, extend real-browser acceptance, inspect audit policy,
and run final isolated checks. Batch 2 and operational rollout remain excluded.

Initial status matched the handover exactly: 13 modified tracked files, 8
untracked implementation/test files, nothing staged. All were retained. No reset,
clean, stash, checkout, commit, push, merge or deploy was performed. Existing test
source received only scoped Ruff import/format corrections where required.
The original project and repository-sync sibling were not implementation targets.

Read AGENTS.md, SRS, architecture, decisions, requirement traceability, review/run
guidance and prior security handovers. Requirements are IAM-002/003/005/006/007,
NFR-SEC-001 and NFR-ACC-001. The attached final work order supersedes earlier
Batch 1.1 wording that did not authorize a reactivation interface.

## Review findings and corrections

**Confirmed: credential-bearing exception locals (high confidentiality impact
if production exception reports are accessible or delivered).** Django's default
filter with POST annotations still exposes unannotated caller copies of submitted
JSON/form values. Endpoint/service decorators do not cover every framework frame.
Production reports can contain serialized request/serializer data, generated
temporary credentials, MFA payloads or decrypted secrets held in those frames.
This is a reporting defect, not evidence of access to a production report.

Correction: configure `CredentialExceptionReporterFilter`. For `/api/v1/auth/`
and `/api/v1/administration/` only, with DEBUG=false, replace every traceback
local value and submitted form value. Keep stack locations and unrelated-path
diagnostics. The broader administration prefix deliberately protects failures
before endpoint decorators execute, including serializer parsing/validation.
No authentication, MFA, expiry, authorization or credential policy changes.

Controlled tests generate random canaries in memory. Fifty combinations cover
five actual credential paths, five credential/request field categories and JSON
versus multipart submission. Each proves the default reporter leaks and the new
filter removes the value from both text and HTML reports. Another test injects
an audit failure through the actual reactivation HTTP endpoint after credential
generation and checks captured Django reports/log records without printing values.
Configuration and unrelated-path behavior are covered separately.

Limits: this filter protects Django report locals/form data, not arbitrary
exception-message text, query strings, custom logger payloads, third-party APM,
operating-system memory or DEBUG=true pages. Current application error messages
are fixed credential-free messages; the rate-limit logger explicitly avoids raw
identifiers/backend exceptions. Do not place secrets in exception messages, URLs,
review reasons or custom logs. No production logging stack was contacted.

**Confirmed: acceptance harness timing and matching defects (test-only).**
The new browser scenario initially attempted navigation before App's authenticated
workspace finished mounting. Synthetic usernames also share a prefix. Add an
explicit workspace wait and match the username element exactly. These failures
do not establish an application eligibility defect. Preserve failed-run evidence.

**No additional confirmed application-policy defect found in accumulated code.**
Review covered lifecycle helpers, migration 0007 and constraints; principal,
login/session, MFA and password-change enforcement; administrator demotion
protection; service/API/directory eligibility; concurrency; review form and
temporary disclosure; all accumulated test files and CSS changes. This conclusion
is bounded by executed tests and source review, not an unrestricted security audit.

## Preserved security behavior and schema

Migration 0007 adds nullable `inactive_reason` and `inactive_since`, three check
constraints, and classifies existing inactive nonpending managed authorizations
as `review_required`. It does not alter User passwords/activity, authorization
roles/revisions or MFA ciphertext/replay state. Inactive historical records need
explicit review; pending accounts retain their separate initial activation path.
No operational migration was run. Reverse RunPython is a no-op; reversing the
field additions loses classification, so operational rollback needs review.

Only inactive, nonpending managed operational roles with consistent classification
and no legacy privilege/groups/direct permissions/administrator MFA qualify.
Self-management and system administrator reactivation remain excluded. Ordinary
temporary/token recovery cannot bypass an inactive classification. Inconsistent
active/pending/classified accounts fail closed for principal loading, login,
sessions, MFA and password changes. Legacy accounts retain their earlier behavior.

The endpoint requires strict reason/code/boolean confirmation input, CSRF,
current administrator session, account-recover capability, fresh unused TOTP and
the same Redis account/IP MFA budgets used by challenge verification. Consumption
of the admission budget survives rollback. MFA replay consumption, grant removal,
new password hash, revision/lifecycle transition and success audit are transactional
under the existing advisory lock. Audit failure rolls these database changes back.

Successful reactivation removes exceptional grants, preserves role/identity,
invalidates previous credentials/sessions, and issues a mandatory-change temporary
password. Responses are private/no-store. Existing one-minute memory-only display
and configured credential lifetime are retained; the React workspace is not
redesigned. No new dependency, runtime environment variable, API field or migration
was added by the final redaction correction itself. Accumulated API changes are
POST `accounts/{id}/reactivate/`, `inactive_reason`, and `reactivation_eligible`
under `/api/v1/administration/`; OpenAPI is validated from the actual source.

## Concurrency fixture decision

Retain the module-local private `_django_db_helper` override. The database marker
causes installed pytest-django to discover the alias and initialize the test DB.
The override bypasses TestCase's transaction wrapper/TransactionTestCase flushing,
allowing independently committed PostgreSQL transactions in worker connections.
It asserts PostgreSQL, autocommit, loopback host, nonoperational port and exact
`test_bims_test_base` identity. The runner owns a fresh random-port cluster copied
from current source; it never supplies an operational cluster to the test fixture.

Experiment: replace the database marker/private helper with an autouse fixture
using only public `django_db_setup`/`django_db_blocker`. Standalone execution failed
all six cases before mutation because alias discovery omitted unmarked tests:
connection remained `bims_test_base`, not `test_bims_test_base`. Installed fixture
source confirms alias discovery uses collected database markers/fixture names.
Restored the working override rather than relaxing identity or introducing flush.
Supported transactional_db adds teardown flushing and changes the retained-record
contract. A custom public session setup is possible but is a larger lifecycle
change requiring full-suite ordering/ownership review, not a justified style fix.

Maintenance risk: private pytest-django internals may change on upgrades. Run
this module standalone and with the entire suite before approving any plugin
upgrade. Keep the override local; never copy it to operational maintenance code.
Disposable synthetic targets are retained inactive until the owned cluster is
stopped; this is not an operational deletion mechanism.

## Audit policy review and approval boundary

Successful reactivation records `accounts.admin.reactivate` with review reason,
success outcome, old/new revision, prior classification, role, removed grant count
and confirmation; it also records `accounts.temporary_password_issued` with
`controlled_reactivation` purpose. MFA verification is inside the same transaction.
Passwords, codes and secrets are not included in these metadata fields.

Denied attempts currently do **not** emit a dedicated durable reactivation audit
record. Middleware attaches audit context but does not create denial events;
400/403/429/503 paths return without a success event. Redis counters and HTTP
warnings are not substitutes for a durable actor/target denial event.

Recommendation requiring technical lead and owner approval: define bounded,
credential-free denial event reason categories, actor/target visibility rules,
rate-limit aggregation and storage/retention treatment before implementation.
This could improve accountability for repeated misuse. No denial auditing was
introduced; no new retention policy is inferred. Review reasons are intentionally
stored audit text and must not contain credentials or resident details.

## Browser acceptance and provenance

The fixture uses real Django WSGI, disposable PostgreSQL/PostGIS and protected
random-port Redis, with Windows Edge and the actual Vite production build.
Only synthetic accounts are created. Fixture controls are separately authenticated,
loopback-only and absent from application URLs and the browser-origin proxy.
No credential, body, cookie value or raw browser exception is retained in output.

The added scenario establishes an old target session before administrative
deactivation, verifies directory eligibility and ineligible API denial, required
review input, invalid MFA, fresh-code success and replay denial on another eligible
target. It exercises the actual review form and private disclosure. Old password
and session deny; the new temporary password reaches mandatory change, direct
operational APIs deny until completion. Existing operational isolation remains.
Dismiss/navigation/background/disconnect/timeout clearing, actual QueryClient,
browser storage/cache/URL and audit/application-log leakage checks are required.
Real rate-limit Retry-After waits remain enforced; no test raises product limits.

The earlier browser stages continue to cover initial activation/reissue, password
validation, peer/session rotation, target-administrator MFA, expiry, token mutual
invalidation, offline/private-cache exclusion and logout. Token completion remains
a fixture invocation of the actual service, not a new browser activation UI.
Browser fixture timeout is extended to allow additional genuine minute-long waits.

Final execution results, source/build fingerprints and exact commands follow.
No human UAT, physical device, HTTPS ingress,
instantaneous offline revocation, production logging or deployment is certified.

## Source review map

Line references are one-based in the final working source; original accumulated
work and final acceptance corrections are distinguished here.

| File | Function/area and review implication |
|---|---|
| `backend/accounts/lifecycle.py:6` | Shared inactive/recovery/authenticated-state guards (accumulated) |
| `backend/accounts/models.py:67` | Nullable lifecycle fields and database checks (accumulated) |
| `backend/accounts/migrations/0007_account_lifecycle_state.py:4` | Historical classification plus field/constraint operations (accumulated) |
| `backend/accounts/admin_services.py:135` | Role-change administrator protection and lifecycle recording (accumulated) |
| `backend/accounts/admin_services.py:199` | Deactivation classification/pending invalidation (accumulated) |
| `backend/accounts/activation.py:54` | Ordinary recovery eligibility and completion classification checks (accumulated) |
| `backend/accounts/credentials.py:119` | Strict review validation, eligibility and atomic `reactivate_account` at 177 (accumulated) |
| `backend/accounts/admin_api.py:98` | Reactivation serializer, directory eligibility, service wrapper and action at 294 (accumulated) |
| `backend/accounts/views.py:75` | Login lifecycle guard (accumulated) |
| `backend/accounts/principal_loader.py:31` | Principal fail-closed eligibility (accumulated) |
| `backend/accounts/session_security.py:39` | MFA/session binding/query lifecycle filters (accumulated) |
| `backend/accounts/mfa.py:133` | Verification/enrollment lifecycle predicates (accumulated) |
| `backend/accounts/test_account_lifecycle.py:1` | Lifecycle constraints/migration/compatibility regressions; final import/format corrections |
| `backend/accounts/test_account_reactivation.py:1` | Input/eligibility/MFA/budgets/audit/rollback/grants/token/session regressions (accumulated) |
| `backend/accounts/test_admin_role_protection.py:22` | Six administrator demotion regressions; final format correction |
| `backend/accounts/test_credentials.py:331` | Migration preservation and added lifecycle/session/MFA/password regressions; final format corrections |
| `backend/accounts/test_reactivation_directory.py:1` | Directory eligibility/classification/security exclusions (accumulated) |
| `backend/accounts/test_reactivation_concurrency.py:32` | Retained helper override; final explicit loopback-host assertion |
| `backend/accounts/exception_filter.py:10` | New production credential-path reporter filter (final correction) |
| `backend/config/settings.py:75` | Configure new reporter filter (final correction) |
| `backend/accounts/test_exception_redaction.py:16` | New report capture/matrix and real HTTP injection regression at 76 |
| `frontend/src/features/administration/AdministratorWorkspace.tsx:90` | Accumulated review state, cleanup, mutation guards, submit handler, form and action eligibility |
| `frontend/src/features/administration/AccountReactivation.test.tsx:1` | Accumulated UI eligibility/input/cache/cleanup regressions |
| `frontend/src/features/administration/TemporaryCredentialDisclosure.test.tsx:127` | Accumulated delayed-response cancellation regressions |
| `frontend/src/features/administration/administration.css:233` | Accumulated review-form styles only; no redesign |
| `scripts/account_security_browser.py:17` | Extend isolated synthetic fixture, owned controls/log-secret checks and timeout |
| `scripts/check_account_security_browser.mjs:195` | Extend CDP driver/tab helpers and actual controlled-reactivation acceptance |

Documentation changed: this report, DECISIONS, ARCHITECTURE,
REQUIREMENTS_TRACEABILITY, IMPLEMENTATION_STATUS and RUNNING. No dependency,
lockfile, deployment configuration or operational-data file was changed.

## Validation results

Owner-reported starting baseline (not rerun evidence): 1295 backend tests plus
326 subtests, 556 frontend tests/78 files, standalone concurrency, typecheck,
build, migration and OpenAPI checks passed; disposable services stopped.

Executed preparatory checks:

- Redaction plus retained concurrency: 58 passed in 10.46s, then actual-HTTP
  injection coverage added: 59 passed in 12.86s. No skips/failures in these runs.
- Public-fixture experiment: 6 setup errors in 0.43s; restored private fixture.
- First full Ruff check: 6 import-order findings; corrected only affected tests.
  Formatting findings were confined to accumulated/new Batch 1.2 files; corrected
  only those files. Final Ruff lint passed; 185 files already formatted.
- Isolated schema: migration consistency, ordinary checks and OpenAPI passed;
  deploy check retained security.W004/W008. HSTS/redirect configuration unchanged.
- Initial frontend build passed (Vite 20.47s; 2321 transformed modules).
- Sandboxed frontend typecheck passed; Vitest startup failed because esbuild
  could not read configuration ancestry. Repeated using elevated tool execution.
- Initial WSL probe was sandbox-denied; an elevated probe used incorrect Ubuntu
  name. Distribution listing identified Debian. No runtime installation occurred.

All disposable attempts invoke owned cleanup even when assertions fail. The
following PowerShell commands were executed from the canonical repository
(npm/Prettier commands from its frontend directory):

```powershell
wsl.exe -d Debian -- bash -lc 'cd /mnt/c/Users/ASUS/bims-https/approved-sync-20261214 && BIMS_ISOLATED_SECURITY_ACCEPTANCE=1 bash scripts/run-native-acceptance.sh accounts/test_exception_redaction.py accounts/test_reactivation_concurrency.py -q --tb=short'
wsl.exe -d Debian -- bash -lc 'cd /mnt/c/Users/ASUS/bims-https/approved-sync-20261214 && BIMS_ISOLATED_SECURITY_ACCEPTANCE=1 bash scripts/run-native-acceptance.sh accounts/test_reactivation_concurrency.py -q --tb=short'
wsl.exe -d Debian -- bash -lc 'cd /mnt/c/Users/ASUS/bims-https/approved-sync-20261214 && time env BIMS_ISOLATED_SECURITY_ACCEPTANCE=1 bash scripts/run-native-acceptance.sh -q --tb=short && time env BIMS_ISOLATED_SECURITY_ACCEPTANCE=1 bash scripts/run-native-acceptance.sh --schema'
wsl.exe -d Debian -- bash -lc 'cd /mnt/c/Users/ASUS/bims-https/approved-sync-20261214 && time env BIMS_ADMINISTRATION_ENABLED=true BIMS_ISOLATED_SECURITY_ACCEPTANCE=1 bash scripts/run-native-acceptance.sh --schema'
wsl.exe -d Debian -- bash -lc 'cd /mnt/c/Users/ASUS/bims-https/approved-sync-20261214 && /home/Adrian/bis-gis/.venv/bin/python -m ruff check backend scripts/account_security_browser.py scripts/run_security_acceptance.py && /home/Adrian/bis-gis/.venv/bin/python -m ruff format --check backend scripts/account_security_browser.py scripts/run_security_acceptance.py'
wsl.exe -d Debian -- bash -lc 'cd /mnt/c/Users/ASUS/bims-https/approved-sync-20261214 && time env BIMS_ISOLATED_SECURITY_ACCEPTANCE=1 BIMS_SECURITY_BROWSER_ROOT=/mnt/c/Users/ASUS/bims-https/approved-sync-20261214 bash scripts/run-native-acceptance.sh --account-security-browser'
npm.cmd run typecheck
npm.cmd test -- --maxWorkers=1
npm.cmd run build
.\node_modules\.bin\prettier.cmd --check src/features/administration/AdministratorWorkspace.tsx src/features/administration/AccountReactivation.test.tsx src/features/administration/TemporaryCredentialDisclosure.test.tsx src/features/administration/administration.css ../scripts/check_account_security_browser.mjs
node.exe --check ../scripts/check_account_security_browser.mjs
git diff --check
```

The first complete backend execution omitted the `time env` prefix and passed
1348 tests plus 326 subtests in 283.98s. Full frontend execution used a PowerShell
Stopwatch wrapper around the displayed typecheck/test commands: **556 tests,
78 files, no failures/skips; Vitest 240.30s, combined 274.76s**. The final production
build used the same Stopwatch pattern: **20.20s total**, Vite **7.50s**, 2321
transformed modules. Installed targeted Prettier and Node syntax checks passed.
No frontend `lint` or `test:e2e` package script exists; neither is claimed passed.
The explicit integrated CDP harness supplies the requested browser acceptance.

Preparatory failure ledger (all on disposable infrastructure):

| Source snapshot | Result |
|---|---|
| `acceptance-EDH76U` | 58 targeted passed, 10.46s |
| `acceptance-gzcrS5` | Public-fixture experiment: 6 setup errors, 0.43s; exact DB identity prevented mutation |
| `acceptance-kyZLWB` | 59 targeted passed, 12.86s, including real HTTP report capture |
| `acceptance-g61XDB` | First complete backend: 1348 passed + 326 subtests, 283.98s |
| `acceptance-j7PgIo` | Schema/OpenAPI passed; subsequent Ruff formatting check identified one remaining accumulated test formatting issue, corrected |
| `acceptance-baMUIE` | Browser failed eligible-action wait before authenticated workspace/row-selection fixes |
| `acceptance-TnJfU9` | Browser failed eligible-action wait; incorrect exact-cell selector needed username `small` element |
| `acceptance-CfQSAY` | Browser reached form but no private credential after negative probes exhausted the shared MFA budget |
| `acceptance-fvnuIN` | Real Retry-After honored; later protocol timeout, initially coarse stage label |
| `acceptance-7iDWHW` | Timeout localized to post-reactivation recovery; reload had removed the harness confirmation-dialog handler |
| `acceptance-FVechJ` | Reactivation/change/dismiss/navigation passed; actual-background assertion failed because separate contexts have separate visible windows; 106.573s total |

The failing UI submission did not expose its HTTP status in the earlier harness;
the MFA-budget attribution is supported by counted requests and configured budget,
not a retained network trace. Added credential-free HTTP status/no-store checks.
The dialog diagnosis follows the reloaded document losing `window.confirm` and
the following real confirmation blocking Runtime.evaluate; final execution tests
the correction. No product permission, rate limit or disclosure rule was relaxed.
Preparatory browser/Ruff/schema command totals were not separately timed; do not
infer durations from final runs. The initial sandbox-denied CIM cleanup query
could not establish a process count; the elevated retry successfully reported
zero owned acceptance-browser processes before the final run.

Final timed repetition, provenance and cleanup evidence follow below.

Final backend snapshot `acceptance-LYka6Q`: **1348 passed, 326 subtests passed,
zero failures/skips**, pytest **240.15s**, complete wrapper **251.481s**.
Final schema snapshot `acceptance-5fMT3Z`: **passed in 18.519s** including migrations,
consistency checks, ordinary/deployment checks and OpenAPI validation; inherited
W004/W008 only. No unexecuted check is included in these pass counts.

Final browser snapshot `acceptance-b1bu7z`: **all stages passed, 257.097s**, exit 0.
Executed stages: controlled reactivation review/eligibility/invalid/fresh/replayed
MFA; real private disclosure lifecycle; old credential/session rejection;
mandatory password change; initial issuance/reissue; direct API/offline/private-copy
exclusion; password validation/session rotation; administrator MFA preservation;
expiry/token mutual invalidation; storage/query-cache/URL/audit/log leakage checks;
and secure logout. Shared MFA and anonymous admission budgets produced genuine
Retry-After intervals, which the driver honored without weakening assertions.

Dismissal uses the credential issued by actual reactivation. Navigation,
background, disconnect and one-minute expiry additionally exercise the same
disclosure component via ordinary recovery of the now-reactivated account. The
harness does not repeatedly deactivate/reactivate the account for each clearing
condition. Both the reactivation form and real API response/no-store header are
checked. MFA secrets remain backend-only and are included in fixture log/audit
leak inspection; generated/entered credentials are never printed.

Additional explicitly administration-enabled schema snapshot `acceptance-g0ZGjb`:
**passed in 11.861s**, with the same two deployment warnings. A read-only YAML
artifact assertion confirms POST `/api/v1/administration/accounts/{id}/reactivate/`
is actually present. The ordinary feature-disabled schema pass alone would not
establish coverage of that endpoint. Ruff final lint/format durations were
**0.374s / 0.273s**; targeted Prettier plus Node syntax validation **0.99s**.

Blank-browser diagnostic (no accounts or backend): **2.341s**, exit 0. The installed
protocol has no visibility override command. In the actual browser, another tab
in the same incognito context makes the issuer document hidden; a separate context
does not. The final harness opens/activates/closes an owned same-context blank tab,
asserts the real hidden state and credential removal, then restores foreground.
It does not redefine document.hidden or merely dispatch a simulated event.

Source/build evidence uses SHA-256 of sorted path-to-file-hash maps serialized as
canonical compact JSON. Frontend inputs cover src/build/public, package/lockfiles,
TypeScript/Vite configuration and index.html. Backend evidence covers all files
in the seven application/config packages plus conftest and pyproject (212 files).
Five runner files are fingerprinted separately. Before/after build inputs matched;
all 212 backend files match both the full-suite and final browser snapshots, and
all five runner files match the browser snapshot.

| Evidence | SHA-256 |
|---|---|
| Reviewed backend source | `3b773b663d17282ddd391661ab1e98b2066bc2b4e91b6abec3c9232d6c2a6404` |
| Reviewed frontend build inputs | `be0b24db97e243bee1565fe8d64fd4418b1168296ce5e88011f10b58f153bf41` |
| Actual frontend/dist served | `11a351f9ce2cddfb3e0bb129313c8140736deb37c6b17777456eae639f4c3e15` |
| Final acceptance runners | `19803d11f074a42fe014da6a622789cbe315c3914de32a8bf19632d45e15d4bc` |

Credential-free file maps and verification helpers are retained as ignored local
evidence in `.local/security-final-provenance.json`,
`.local/security_source_fingerprint.py`, `.local/security_verify_provenance.py`
and `.local/security_compare_snapshots.py`. The earlier runner checkpoint is
preserved separately; only the visibility harness changed between checkpoints.
These fingerprints prove the tested source/build relationship and absence of
later file changes, not reproducibility on another toolchain or deployment.

Final source/build/runner re-verification passed after browser completion
(5.966s). Snapshot identity checks passed for all 212 backend files in both final
native runs and all five browser-runner files. Cleanup verification found **zero
PostgreSQL postmaster PID files and zero Redis temporary directories across all
15 owned snapshots**; each runner also reported successful owned shutdown.
The browser fixture reported HTTP shutdown, and elevated read-only process
inspection found **zero owned acceptance/probe browser processes**. No service or
database outside these owned disposable runs was stopped, flushed or modified.

Remaining warnings: inherited Django security.W004/W008 and Git LF/CRLF notices.
The supplied baseline also reported a residentForm React key warning; that source
was untouched, and the final Vitest summary did not reproduce/print that warning.
No claim is made that unrelated whole-frontend formatting debt was corrected;
only the named changed files and driver were checked. Early preparatory command
durations that were not captured are explicitly unmeasured. All final requested
available checks passed; absent frontend lint/test:e2e scripts remain unavailable.

## Completion, limits and review readiness

Original offline/GIS completion tracker remains **31/40 (77.5%)**, previous
77.5%, change **0 percentage points**. Batch security evidence does not rescore
whole-BIMS completion, production workflows, mobile/offline or deployment acceptance.

No Batch 2 work, administrator creation/redesign, lost-MFA recovery, deployment
configuration change, unrelated dependency upgrade or repository-wide reformat.
Remaining architecture questions: long-term supported ownership of committed
concurrency fixtures and an approved denied-attempt audit policy. Neither blocks
independent authorized verification; the policy portion remains approval-gated.

Theoretical consistency concern, not a reproduced supported-workflow defect:
`_protect_last_admin` counts User.is_active administrators, whereas authentication
also requires consistent lifecycle fields. Manually corrupted active/classified
administrator records could therefore count as remaining administrators despite
being unable to authenticate. Normal reviewed lifecycle services preserve
consistency; database checks cannot enforce cross-table User activity. No manual
data repair or redefinition of last-administrator policy was attempted. Review
this with operational preflight/recovery policy before any real-data rollout.

**Batch 1.2 is ready for a reviewed Git checkpoint.** Technical-lead source and
migration review, followed by Adrian's explicit checkpoint/release authorization,
remain necessary. This is not deployment, real-data, mobile/offline or human
acceptance. There are no outstanding failed checks on the final checkpoint.

Recommended next steps: independently review the credential-path diagnostics
tradeoff and migration 0007 preservation/rollback; retain the standalone/full-suite
fixture gate for future pytest-django upgrades; decide whether to commission
denied-attempt audit policy design. Any denied-audit implementation, operational
data repair/migration, publication or Batch 2 requires its own authorization.
No objection to the existing modular monolith is established by this work.

Deviations: no product-scope expansion. Preparatory harness/fixture experiments
failed and are retained above rather than hidden; unmeasured early durations are
not invented. Tool sandbox restrictions required elevated WSL/npm/process reads,
not an infrastructure install or repository permission/policy change. The public
fixture replacement was abandoned after its safety assertion failed; the working
private helper remains. The browser driver received scoped navigation, exact-row,
dialog, rate-wait and real-visibility corrections to make assertions meaningful.

Final Git: same branch/HEAD/upstream; **21 modified tracked files, 11 untracked
files, nothing staged**. All 21 initial working-tree paths remain present. The
increment adds three new paths (filter, redaction tests and this report), updates
configuration/two existing acceptance scripts/five documents, and preserves all
accumulated implementation. Ignored local evidence/editor/build artifacts remain
preserved. No commit/push/merge/deploy, reset, clean, stash or operational mutation.
Git whitespace checks pass; tracked diff statistics and final status follow.

Final Git checks passed in 0.80s. Tracked diff against HEAD: **21 files changed,
1661 insertions, 71 deletions**, including accumulated work. These statistics
exclude the 11 untracked files; their full source remains present for review.
An additional trailing-whitespace scan passed for all 11 untracked files,
including this completed report; the final tracked `git diff --check` also passed.

```text
 M backend/accounts/activation.py
 M backend/accounts/admin_api.py
 M backend/accounts/admin_services.py
 M backend/accounts/credentials.py
 M backend/accounts/mfa.py
 M backend/accounts/models.py
 M backend/accounts/principal_loader.py
 M backend/accounts/session_security.py
 M backend/accounts/test_credentials.py
 M backend/accounts/views.py
 M backend/config/settings.py
 M docs/ARCHITECTURE.md
 M docs/DECISIONS.md
 M docs/IMPLEMENTATION_STATUS.md
 M docs/REQUIREMENTS_TRACEABILITY.md
 M docs/RUNNING.md
 M frontend/src/features/administration/AdministratorWorkspace.tsx
 M frontend/src/features/administration/TemporaryCredentialDisclosure.test.tsx
 M frontend/src/features/administration/administration.css
 M scripts/account_security_browser.py
 M scripts/check_account_security_browser.mjs
?? backend/accounts/exception_filter.py
?? backend/accounts/lifecycle.py
?? backend/accounts/migrations/0007_account_lifecycle_state.py
?? backend/accounts/test_account_lifecycle.py
?? backend/accounts/test_account_reactivation.py
?? backend/accounts/test_admin_role_protection.py
?? backend/accounts/test_exception_redaction.py
?? backend/accounts/test_reactivation_concurrency.py
?? backend/accounts/test_reactivation_directory.py
?? docs/ACCOUNT_SECURITY_BATCH1_2_FINAL.md
?? frontend/src/features/administration/AccountReactivation.test.tsx
```

## BIMS-B01.2-CLOSE - approved denial auditing and checkpoint preparation

Date: 2026-12-20. This section supersedes the historical denial-audit gate and
earlier final counts/fingerprints above. The owner-approved closeout explicitly
authorizes sanitized denial auditing; no further policy approval was requested.
All existing implementation is preserved. No Batch 2 or Git publication work.

### Identity and approved scope

Verified canonical repository `C:\Users\ASUS\bims-https\approved-sync-20261214`,
branch `feature/account-security-finalization`, HEAD
`8f5c1944a5e2b8a856530ffcced2f1f91f1e376b`, upstream
`origin/feature/account-security-finalization`. Starting state exactly matched:
21 modified tracked files, 11 untracked files, nothing staged. No reset, clean,
stash, discard, checkout, stage, commit, push, merge or deployment.

Approved behavior: audit meaningful authorized reactivation denials for invalid
or replayed MFA, ineligible targets and missing/protected/disallowed targets.
Preserve malformed-input, issuer authorization, CSRF, admission limits and
infrastructure-failure behavior. Do not emit per-request rate-denial events.
No retention policy, subsystem, dependency, database schema or migration changes.

### Implementation and transaction design

| Final file/reference | Change and reasoning |
|---|---|
| `backend/accounts/reactivation_audit.py:15` | New `ReactivationDenied` carries a bounded category and optional service-resolved User; external messages are fixed |
| `backend/accounts/reactivation_audit.py:31` | New `record_reactivation_denial` writes one existing AuditEvent inside its own atomic block after mutation rollback |
| `backend/accounts/credentials.py:178` | `reactivate_account` signals only expected target/MFA business denials after issuer and input revalidation; other errors propagate |
| `backend/accounts/admin_api.py:299` | `reactivate` alone catches that signal outside `execute_service`, persists the event, then returns the original 403 shape; audit failure logs a fixed message and returns private 503 |
| `backend/accounts/admin_api.py:413` | `target_id(..., allow_self=False)` preserves other actions; reactivation lets the service classify self-target denial under the same generic disallowed policy |
| `backend/accounts/test_reactivation_audit.py:61` | New focused denial attribution, rollback, failure, exclusion and exception-redaction regressions |
| `backend/accounts/test_reactivation_concurrency.py:145` | Add per-target denial accounting to existing race assertions; private fixture and all prior security assertions remain intact |
| `scripts/account_security_browser.py:175` | Protected fixture reads persisted denial records, checks exact metadata/issuer/correlation/verified targets, returns only counts and booleans; capture sanitized audit logger too |
| `scripts/check_account_security_browser.mjs:376` | Browser asserts denial counts around ineligible/malformed/invalid-MFA/success/replay requests and verifies real 429 responses add no durable event |

The existing `execute_service` atomic wrapper acquires the administration advisory
lock and revalidates administrator MFA; `reactivate_account` has its existing
nested atomic block and revalidates issuer capability, lifecycle and input.
`ReactivationDenied` exits **both** blocks before the API catches it. Rollback
therefore restores any MFA step, grant, password, lifecycle or revision changes.
Only then does `record_reactivation_denial` start a separate atomic write. It
commits before the denial response. There is one writer, in the API boundary;
direct service callers receive the expected-denial signal without an audit write.

No `on_commit` callback is registered inside the rolled-back transaction, and no
partial success is committed for audit durability. Successful MFA consumption,
grant removal, password issuance, lifecycle/revision changes and success audits
retain their original indivisible transaction. A success-audit error remains an
infrastructure failure and is never converted into a business denial.

Current settings do not enable `ATOMIC_REQUESTS`. A future request-wide outer
transaction would need explicit review because it could enclose the later audit
write. Current API and standalone committed-concurrency tests exercise the actual
configuration. TestCase-wrapped focused tests also validate nested savepoint
rollback, without claiming their outer test transaction is a production commit.

### Event schema, attribution and failure behavior

Action: `accounts.admin.reactivate_denied`. Metadata contains **exactly**:

```json
{"category": "mfa_rejected", "target_attribution": "target"}
```

| Category | Meaning | Attribution |
|---|---|---|
| `mfa_rejected` | Incorrect/expired/replayed operation code; no code or replay detail saved | Already resolved and locked target User |
| `target_ineligible` | Resolved account fails approved operational eligibility | Verified target User |
| `target_unavailable` | Missing, legacy protected, unmanaged or self/disallowed lookup | Actual authenticated issuer User; `target_attribution=issuer` |

AuditEvent requires nonnullable target fields. Anchoring unavailable cases to the
real verified issuer satisfies that schema without a migration, fabricated object
or invented target identity. It is explicitly labeled **issuer**, not represented
as the missing/protected target. No submitted ID or extra target identifier appears
in metadata. Verified target UUID encoding and target_type reuse `record_event`.
Actor comes from the authenticated request revalidated by the service; existing
trusted audit context supplies the correlation ID. A correlation ID is not a
session identifier. No identity/correlation value comes from the submitted body.

Missing and protected/disallowed requests return the same 403 JSON detail:
`Account is not eligible for reactivation.` MFA denial retains its existing generic
authenticator failure response. The self-target message now uses the approved
generic disallowed response for reactivation only. Other account actions retain
their original self-protection behavior.

If denial persistence raises, its atomic block rolls back even a partially
inserted event. The API logs only `Account reactivation denial audit unavailable.`
without exception text, traceback, request data, identifiers or credentials, and
returns private/no-store 503 `Security auditing unavailable.` This is an explicit
audit infrastructure failure, not silent success or a fabricated denial record.
An MFA service outage retains its prior 503 and now emits only a fixed sanitized
operational message. Counter failures retain their existing sanitized reporting.
Unexpected mutation/success-audit failures retain existing redacted Django 500
handling; the accepted exception filter is unchanged.

No denial metadata contains a password/hash, temporary password, TOTP, secret,
activation token, session/cookie, request body, review reason or exception text.
Malformed review reasons never reach this writer. Validated reasons are also
excluded from denials; successful audit reason policy is unchanged.

### Controls preserved and regression evidence

Preserved: server authorization/CSRF and issuer revalidation; existing advisory
locking; explicit historical review and operational eligibility; administrator
exclusion; fresh unused MFA and shared Redis account/IP budgets; exceptional-grant
removal; credential/session invalidation and mandatory change; private disclosure;
successful audit atomicity. No migration 0007, reporter-filter, credential-lifetime,
disclosure, workspace, operational authorization or last-administrator redesign.
The earlier theoretical last-administrator consistency concern is deferred to
Batch 3 and operational preflight, as instructed; no supported-path regression was
introduced or observed by this increment.

Focused tests cover:

- Exactly one fixed-schema denial for invalid and replayed MFA, trusted actor,
  verified target, request correlation and unchanged account/hash/grants/revision.
- Generic ineligible denial and identical missing/protected/self external responses;
  issuer anchoring omits arbitrary submitted identifiers.
- Injected intermediate account/revision/grant/MFA changes all roll back while the
  subsequent denial remains; audit insert-then-error rolls back the partial event
  and produces sanitized 503 without exposing the synthetic exception marker.
- Both success-audit failure points roll back all mutations/consumed MFA and never
  create denial events; successful reactivation creates no denial event.
- Actual expected-denial traceback HTML/text and metadata omit synthetic submitted
  code/reason canaries; accepted reporting regressions remain executed separately.
- Malformed payload/reason/identifier, anonymous/unverified/unauthorized/stale issuer,
  CSRF rejection, both rate budgets, counter outage and MFA outage emit no denial.
- Same-target concurrency yields one success and one target-ineligible denial;
  same-code/different-target concurrency yields one success and one MFA denial;
  deactivation races and shared-budget rejections retain their original safeguards.

### Executed versus reused validation

New focused command: **135 passed in 60.07s**, complete wrapper **139.254s**, exit 0,
snapshot `acceptance-OcPyox`. This includes 26 new denial-audit cases plus existing
reactivation and reporting regressions. The first scoped Ruff invocation stopped
on two E501 lines in the new test file before any tests ran; normal scoped Ruff
formatting resolved both. No test failure or weakened assertion was concealed.

Frontend verification newly executed against `.local/security-final-provenance.json`:
**passed in 43.312s**. The entire reviewed input map and actual dist map match the
accepted checkpoint, not only a selected bundle. Therefore **typecheck, 556 frontend
tests/78 files and production build were reused, not rerun in this closeout**.
Historical durations above remain historical. Browser acceptance is freshly run
against the final backend and the same fingerprint-verified built frontend.

| Unchanged evidence | SHA-256 |
|---|---|
| Frontend source/build inputs | `be0b24db97e243bee1565fe8d64fd4418b1168296ce5e88011f10b58f153bf41` |
| Actual served frontend/dist | `11a351f9ce2cddfb3e0bb129313c8140736deb37c6b17777456eae639f4c3e15` |
| Closeout backend | `f7872adbd6762a7339df78ce8ad9c88bdfe325b1e2d21a60f41384d71910090d` |
| Closeout acceptance runners | `b753db87b1aa14950dbe6bbbc79b20f9de40200d8520a622447b10fc1a1608fa` |

The old provenance file is preserved. Closeout file maps and verification helper
are ignored local evidence at `.local/security-close-provenance.json` and
`.local/security_close_provenance.py`. Source changes are checked separately from
the intentionally unchanged accepted frontend.

Fresh closeout validation completed so far:

| Check | Result | Duration / snapshot |
|---|---|---|
| Focused denial/reactivation/redaction | 135 passed, no failures/skips | pytest 60.07s, wrapper 139.254s; `acceptance-OcPyox` |
| Standalone reactivation concurrency | 6 passed, no failures/skips | pytest 11.25s, wrapper 76.763s; `acceptance-hyBzS0` |
| Complete isolated backend | 1374 passed + 326 subtests, no failures/skips | pytest 197.29s, wrapper 284.031s; `acceptance-ryGTkg` |
| Ordinary migration/checks/OpenAPI | Passed; W004/W008 only | 46.671s; `acceptance-2sRRNN` |
| Administration-enabled migration/checks/OpenAPI | Passed; W004/W008 only | 77.917s; `acceptance-4ZCQIv` |
| Backend Ruff lint/format | Passed; 187 files formatted | Final timed repetition recorded below |
| Accepted frontend input/dist equality | Passed; reused frontend evidence explicitly | 43.312s |
| First closeout browser attempt | New denial assertions passed; password-change completion probe timed out | 255.606s; `acceptance-zJRZLK` |
| Final integrated browser | All stages passed, exit 0 | wrapper 438.068s; `acceptance-yUTbSP` |

Final Ruff lint/format passed in **2.341s / 2.151s** respectively; 187 files
already formatted. Installed Prettier and Node syntax checks passed together in
**4.10s**. The backend source hash remained identical after the browser-only
probe refinement; only the runner hash changed from its preserved earlier value
`905d0dd39ad889fa5c2ff215f75a597affd5ac439996e913bcad7bf3d9ccd896`.

The first browser attempt exited 1 and shut down its owned HTTP/PostgreSQL/Redis
fixtures. It did not retain a password-change response status, so no application
defect or root cause is asserted from that timeout. Result collection followed a
session interruption; that fact alone does not establish the cause. The inherited
probe repeatedly fetched CSRF/session while awaiting completion. The scoped
replacement asserts the actual POST response is 200, waits for the actual completed
UI, then reads session state once. This strengthens HTTP/UI/session evidence and
removes repeated network polling; no timeout, budget, product control or success
assertion was relaxed. The previous runner checkpoint is preserved separately.

Exact newly executed acceptance commands (repository root unless noted):

```powershell
wsl.exe -d Debian -- bash -lc 'cd /mnt/c/Users/ASUS/bims-https/approved-sync-20261214 && time env BIMS_ISOLATED_SECURITY_ACCEPTANCE=1 bash scripts/run-native-acceptance.sh accounts/test_reactivation_audit.py accounts/test_account_reactivation.py accounts/test_exception_redaction.py -q --tb=short'
wsl.exe -d Debian -- bash -lc 'cd /mnt/c/Users/ASUS/bims-https/approved-sync-20261214 && time env BIMS_ISOLATED_SECURITY_ACCEPTANCE=1 bash scripts/run-native-acceptance.sh accounts/test_reactivation_concurrency.py -q --tb=short'
wsl.exe -d Debian -- bash -lc 'cd /mnt/c/Users/ASUS/bims-https/approved-sync-20261214 && time env BIMS_ISOLATED_SECURITY_ACCEPTANCE=1 bash scripts/run-native-acceptance.sh -q --tb=short'
wsl.exe -d Debian -- bash -lc 'cd /mnt/c/Users/ASUS/bims-https/approved-sync-20261214 && time env BIMS_ISOLATED_SECURITY_ACCEPTANCE=1 bash scripts/run-native-acceptance.sh --schema && time env BIMS_ADMINISTRATION_ENABLED=true BIMS_ISOLATED_SECURITY_ACCEPTANCE=1 bash scripts/run-native-acceptance.sh --schema'
wsl.exe -d Debian -- bash -lc 'cd /mnt/c/Users/ASUS/bims-https/approved-sync-20261214 && time env BIMS_ISOLATED_SECURITY_ACCEPTANCE=1 BIMS_SECURITY_BROWSER_ROOT=/mnt/c/Users/ASUS/bims-https/approved-sync-20261214 bash scripts/run-native-acceptance.sh --account-security-browser'
wsl.exe -d Debian -- bash -lc 'cd /mnt/c/Users/ASUS/bims-https/approved-sync-20261214 && /home/Adrian/bis-gis/.venv/bin/python -m ruff check backend scripts/account_security_browser.py scripts/run_security_acceptance.py && /home/Adrian/bis-gis/.venv/bin/python -m ruff format --check backend scripts/account_security_browser.py scripts/run_security_acceptance.py'
wsl.exe -d Debian -- bash -lc 'cd /mnt/c/Users/ASUS/bims-https/approved-sync-20261214 && /home/Adrian/bis-gis/.venv/bin/python .local/security_close_provenance.py --checkpoint'
# frontend directory; installed formatter, no dependency installation
.\node_modules\.bin\prettier.cmd --check ../scripts/check_account_security_browser.mjs
node.exe --check ../scripts/check_account_security_browser.mjs
git diff --check
```

The final browser run passed actual persisted denial counts and exact metadata,
trusted issuer/correlation/target checks, no event for malformed/rate-limited
requests, no denial on success and one MFA denial for replay. All inherited
account-security stages also passed against the new backend: real disclosure
cleanup/timeout/background/disconnect, old credential/session rejection, mandatory
change, target MFA, token invalidation, private-copy/cache/storage/URL/log leakage
and secure logout. Real shared MFA and anonymous Retry-After intervals were honored.
Both completed browser attempts reported owned HTTP/PostgreSQL/Redis shutdown.

Snapshot comparison passed for all **214 backend files** in the full-suite and
final browser snapshots and all **five runner files** in the browser snapshot.
Compared with the accepted backend, only admin_api.py, credentials.py and the
concurrency test file changed; exactly the audit module and its test file were
added. All other accepted backend files, including reporter/migration/role policy,
are byte-identical. A separate AST comparison confirmed the private concurrency
fixture function/decorators are unchanged; additions are accounting assertions.
The generated administration-enabled schema artifact contains the reactivation
POST. Snapshot/schema checks took **1.610s** before final cleanup.

Final post-browser source/build/runner re-verification **passed in 90.773s**.
Snapshot/schema/cleanup checks **passed in 1.877s**. All **seven owned closeout
snapshots** have no PostgreSQL postmaster PID or Redis temporary directory:
focused, standalone concurrency, full backend, two schema runs and both browser
attempts. Their wrappers reported owned shutdown, including HTTP fixtures on both
browser exits. Elevated read-only process inspection found **zero owned acceptance
browser processes**. No operational service, database, Redis or account was touched.
No absent frontend lint/e2e package script is claimed executed.

Post-run verification commands:

```powershell
wsl.exe -d Debian -- bash -lc 'cd /mnt/c/Users/ASUS/bims-https/approved-sync-20261214 && time /home/Adrian/bis-gis/.venv/bin/python .local/security_close_provenance.py --checkpoint && time /home/Adrian/bis-gis/.venv/bin/python .local/security_close_verify.py acceptance-yUTbSP --cleanup'
wsl.exe -d Debian -- bash -lc 'cd /mnt/c/Users/ASUS/bims-https/approved-sync-20261214 && /home/Adrian/bis-gis/.venv/bin/python .local/security_close_fixture_check.py'
```

These ignored local helpers and file maps are retained for review, excluded from
the proposed commit. The original accepted maps and the failed-run runner map
remain preserved separately. Current backend/runner hashes above are final.

### Proposed checkpoint inventory and message

Include all intentional accumulated Batch 1.2 implementation and closeout changes
listed below. This is a proposed inventory only: no paths have been staged.
Exclude `.local/`, all environment/credential/private files, generated frontend
dist, node_modules/virtualenvs, snapshots, local/editor backups and unrelated
sibling-worktree files. No such excluded file is proposed for the commit.

```text
backend/accounts/activation.py
backend/accounts/admin_api.py
backend/accounts/admin_services.py
backend/accounts/credentials.py
backend/accounts/exception_filter.py
backend/accounts/lifecycle.py
backend/accounts/mfa.py
backend/accounts/migrations/0007_account_lifecycle_state.py
backend/accounts/models.py
backend/accounts/principal_loader.py
backend/accounts/reactivation_audit.py
backend/accounts/session_security.py
backend/accounts/test_account_lifecycle.py
backend/accounts/test_account_reactivation.py
backend/accounts/test_admin_role_protection.py
backend/accounts/test_credentials.py
backend/accounts/test_exception_redaction.py
backend/accounts/test_reactivation_audit.py
backend/accounts/test_reactivation_concurrency.py
backend/accounts/test_reactivation_directory.py
backend/accounts/views.py
backend/config/settings.py
docs/ACCOUNT_SECURITY_BATCH1_2_FINAL.md
docs/ARCHITECTURE.md
docs/DECISIONS.md
docs/IMPLEMENTATION_STATUS.md
docs/REQUIREMENTS_TRACEABILITY.md
docs/RUNNING.md
frontend/src/features/administration/AccountReactivation.test.tsx
frontend/src/features/administration/AdministratorWorkspace.tsx
frontend/src/features/administration/TemporaryCredentialDisclosure.test.tsx
frontend/src/features/administration/administration.css
scripts/account_security_browser.py
scripts/check_account_security_browser.mjs
```

Proposed commit title:
`feat(accounts): finalize reactivation security and denial auditing`

Proposed body:

```text
Add explicit inactive-account classification and controlled operational-account
reactivation with reviewed eligibility and fresh administrator MFA. Remove
exceptional grants, invalidate prior credentials/sessions and require temporary
password change while preserving administrator separation and shared MFA budgets.

Keep successful MFA, account changes, issuance and audits atomic. Persist fixed,
credential-free business denial events only after mutation rollback, using
verified identities and issuer anchoring for unavailable targets. Fail closed
with sanitized operational reporting when denial auditing is unavailable.

Redact credential-path Django traceback locals and form data. Extend synthetic
reporting, rollback, directory, concurrency, browser disclosure and audit checks.
Record source/build provenance, reviewed scope and Windows run guidance.

Validation: 135 focused tests; 6 standalone concurrency tests; full isolated
backend 1374 passed plus 326 subtests; ordinary/admin-enabled migration and
OpenAPI checks; Ruff; integrated browser acceptance. Source/build/runner,
cleanup and whitespace evidence is recorded in the final handover. Frontend
typecheck/556-test/build evidence reused after full source/dist hash equality.

Limits: synthetic disposable acceptance only; no operational migration, real
data, deployment or Batch 2. Retain the reviewed private pytest-django fixture;
defer last-administrator consistency to Batch 3/operational preflight. Original
offline/GIS completion stays 31/40 (77.5%), unchanged.
```

Current completion scope remains original offline/GIS **31/40 (77.5%)**, previous
77.5%, change **0 percentage points**. Closeout supplies scoped security evidence,
not whole-BIMS, production, physical-device, trusted-HTTPS or offline acceptance.

### Final closeout readiness, limits and Git state

**Batch 1.2 is technically ready for an owner-authorized commit and push checkpoint.**
All available required closeout checks passed on the final backend/runner and
verified unchanged frontend build. The 34-file proposed inventory was compared
with every modified/untracked path and matches exactly; zero paths are staged.
No stage, commit, push, merge or deploy was performed or authorized by this work.
Publishing still needs the owner's separate authorization and explicitly approved
GitHub destination; configured origin/fork/upstream are not that permission. No
fetch was required, so current remote history/push compatibility is unverified
and must be checked before any later authorized push.

No confirmed new application defect remains from this closeout. The first browser
completion timeout has no proven root cause and remains in the ledger; a passing
retry does not retroactively erase it or prove universal harness repeatability.
The final POST/UI/session assertions passed without weakening security checks.
Inherited W004/W008 and LF/CRLF notices remain. Frontend tests were not rerun, so
the historical residentForm key warning is not reassessed. Retained fixture upgrade
risk, accepted exception-message/APM redaction limits, physical/HTTPS/offline and
operational acceptance limits remain. Last-administrator consistency is deferred
to Batch 3/operational preflight. No retention or deployment decision is inferred.

No architectural disagreement blocks this approved scope. Future ATOMIC_REQUESTS
or other enclosing transactions must preserve the documented denial-audit boundary.
No new policy approval is needed for the already-approved denial categories or
routine issuer attribution. Next steps: technical lead reviews the exact source,
inventory/message and evidence; owner separately authorizes staging/commit and a
named publishing destination. Do not begin Batch 2 from this report.

Final status remains the same repository/branch/HEAD/upstream, **21 modified
tracked files, 13 untracked files, nothing staged**. All 32 starting paths are
preserved; the two added paths are reactivation_audit.py and its focused tests.
The complete proposed inventory above is also the complete current worktree path
inventory. Tracked diff statistics and final tracked/untracked whitespace results
are recorded below after the final documentation write.

Final Git/whitespace/inventory check **passed in 1.20s**: tracked
`git diff --check` passed; trailing-whitespace scan passed for all **13 untracked
files**; proposed inventory matches all **34** modified/untracked paths; staged
path count is **zero**. Tracked diff against the unchanged HEAD is **21 files
changed, 1879 insertions, 73 deletions**, including all accumulated earlier work.
Those statistics exclude the 13 untracked source/test/report files. The preceding
34-path inventory is complete. Final `git status --short`:

```text
 M backend/accounts/activation.py
 M backend/accounts/admin_api.py
 M backend/accounts/admin_services.py
 M backend/accounts/credentials.py
 M backend/accounts/mfa.py
 M backend/accounts/models.py
 M backend/accounts/principal_loader.py
 M backend/accounts/session_security.py
 M backend/accounts/test_credentials.py
 M backend/accounts/views.py
 M backend/config/settings.py
 M docs/ARCHITECTURE.md
 M docs/DECISIONS.md
 M docs/IMPLEMENTATION_STATUS.md
 M docs/REQUIREMENTS_TRACEABILITY.md
 M docs/RUNNING.md
 M frontend/src/features/administration/AdministratorWorkspace.tsx
 M frontend/src/features/administration/TemporaryCredentialDisclosure.test.tsx
 M frontend/src/features/administration/administration.css
 M scripts/account_security_browser.py
 M scripts/check_account_security_browser.mjs
?? backend/accounts/exception_filter.py
?? backend/accounts/lifecycle.py
?? backend/accounts/migrations/0007_account_lifecycle_state.py
?? backend/accounts/reactivation_audit.py
?? backend/accounts/test_account_lifecycle.py
?? backend/accounts/test_account_reactivation.py
?? backend/accounts/test_admin_role_protection.py
?? backend/accounts/test_exception_redaction.py
?? backend/accounts/test_reactivation_audit.py
?? backend/accounts/test_reactivation_concurrency.py
?? backend/accounts/test_reactivation_directory.py
?? docs/ACCOUNT_SECURITY_BATCH1_2_FINAL.md
?? frontend/src/features/administration/AccountReactivation.test.tsx
```

HANDOVER TO CHATGPT TECHNICAL LEAD
