# Batch 3 - System Administrator Provisioning

Date: 2026-12-21

## Scope and disposition

Batch 3 implementation and planned executable acceptance
are complete within the approved synthetic local scope.

Canonical repository: bims-https/approved-sync-20261214.
Branch: feature/account-security-finalization.
Base HEAD: d7c4d40b6bd4912d033a13391abd2094f6c70ec4.

This record does not establish production readiness,
deployment acceptance, penetration-test certification,
physical-device acceptance or operational authorization.

## Approved design and implementation

The administrator provisioning workflow is separate from
operational staff identity creation and role assignment.

1. An authorized administrator creates a dedicated managed
   system administrator identity using fresh unused MFA
   and a documented justification.
2. The new identity is inactive and has an unusable password.
3. A trusted operator enrolls MFA through the private
   interactive management command.
4. Enrollment does not activate the identity or issue
   a temporary password.
5. An authorized administrator explicitly reviews the target
   and issues initial temporary credentials using fresh MFA
   and the expected authorization revision.
6. The new administrator authenticates, completes MFA and
   replaces the temporary password.
7. Session rotation and fresh post-change MFA are required
   before unrestricted administrator workspace access.

Existing operational staff cannot be promoted to system
administrator through ordinary staff role assignment.

Last usable administrator protection is strengthened.
Existing administrator identities and enrolled MFA are
preserved by the supported provisioning workflow.

## Implementation source map

| Source | Purpose |
|---|---|
| accounts/administrator_identities.py | Dedicated administrator identity creation and eligibility |
| accounts/administrator_onboarding_audit.py | Bounded sanitized denial auditing |
| accounts/admin_api.py | Separate strict API actions and directory projection |
| accounts/admin_services.py | Administrator readiness and protection |
| accounts/credentials.py | Dedicated initial issuance and expired reissue |
| accounts/lifecycle.py | Managed onboarding lifecycle boundaries |
| accounts/mfa.py | Revision-checked enrollment and MFA preservation |
| accounts/management/commands/enroll_admin_mfa.py | Private trusted-operator enrollment |
| accounts/models.py | Administrator provisioning origin and constraints |
| accounts/migrations/0009_administrator_identity_onboarding.py | Additive provenance migration and reverse guard |
| AdministratorWorkspace.tsx | Separate administrator management and review interface |

Backend paths are relative to backend/. The workspace
component is under frontend/src/features/administration/.

## API and lifecycle contracts

POST administration/accounts/administrator-identity/
accepts username, display_name, reason and code.

POST administration/accounts/{id}/administrator-credentials/
accepts reason, code and expected_revision.

Both actions require fresh issuer MFA and enforce
their dedicated eligibility and authorization boundaries.

Authorization revisions use canonical decimal strings.
Stale revisions require renewed review.

Directory projections include administrator_onboarding_status
and administrator_credential_eligible.

Ordinary staff issuance cannot bypass the dedicated
initial administrator credential protocol.

The initial administrator reissue path requires expired
temporary credentials and renewed authorization.

## Migration and compatibility

Migration accounts/0009 introduces the administrator_identity
provisioning origin and its role constraint.

Existing identities are not converted into the new origin.
Supported existing account and MFA behavior is preserved.

Reverse migration is guarded against removal of the new
origin while administrator-origin identities exist.

Migration consistency and schema acceptance ran only
against owned disposable test databases.

No operational migration, deployed-account modification
or production database access is authorized by this record.

Operational rollout requires separate backup, compatibility,
account readiness and recovery planning.

## Security and accountability

Dedicated sensitive operations enforce fresh issuer MFA,
shared account/IP budgets, replay protection, authorization
revision checks and transactional mutation boundaries.

Successful mutations and success audits remain atomic.
Expected authorized business denials use bounded sanitized
categories and trusted actor/target attribution after rollback.

Denial audit persistence failure fails closed with a private
service-unavailable response.

Temporary credential disclosure remains memory-only and
bounded by navigation, cancellation, visibility, connectivity,
session and timeout safeguards.

Malformed credential responses do not report successful
issuance; the operator is instructed to refresh and review.

No password-only browser MFA enrollment endpoint is introduced.
Lost-authenticator recovery remains deferred.

## Executed acceptance

| Gate | Result |
|---|---|
| Full backend | 1599 passed, 326 subtests, 220.22s |
| Full frontend | 619 passed, 80 files, 93.83s |
| Standalone administrator concurrency | 8 passed, 8.54s |
| Administration regression | 99 passed |
| Dedicated onboarding/disclosure regression | 51 passed |
| Ordinary schema and migration consistency | Passed |
| Administration-enabled schema and migration consistency | Passed |
| OpenAPI validation | Passed |
| Ruff and scoped Prettier | Passed |
| TypeScript typecheck | Passed |
| Production build | Passed, 2321 modules |
| Real HTTP browser acceptance | Passed, exit 0 reported by Codex |
| Exact source snapshot comparisons | 13 passed |
| Targeted independent cleanup | Passed |

Focused and standalone test counts overlap the full suites
and must not be added to the full regression total.

## Dedicated regression evidence

Backend:
- accounts/test_administrator_onboarding.py
- accounts/test_administrator_onboarding_concurrency.py

Frontend:
- AdministratorOnboarding.test.tsx
- TemporaryCredentialDisclosure.test.tsx

Coverage includes strict payloads, identity and credential
eligibility, revision conflicts, transactional audit failures,
MFA replay, concurrent operations, trusted enrollment,
mandatory password replacement and session boundaries.

Frontend coverage includes review, cancellation, malformed
credential responses, delayed responses and disclosure cleanup.

## Browser acceptance scope

The unchanged existing browser runner covers staff identity
creation, first assignment, existing-role review, controlled
reactivation, private credential disclosure, mandatory change,
offline exclusion, session invalidation, administrator MFA
preservation, expiry, token invalidation, leakage and logout.

Its source contains the corresponding stage labels and
success assertions. The successful run was reported by Codex.

It does not directly exercise the complete new administrator
provisioning workflow end to end. Dedicated backend,
concurrency and frontend component tests cover that workflow.

Exact successful browser stdout was not retained in the
technical-lead transcript; do not claim independently observed
individual stage output beyond the reported successful run.

## Historical failures and corrections

Earlier integrated backend acceptance failed because a
household seed test assumed the entire audit table contained
only seed-generated records.

Committed concurrency fixtures legitimately retained audit
history in the disposable cluster.

The seed regression now checks preservation of all existing
audit rows and attribution of newly generated seed events.
It does not delete unrelated audit history.

The corrected complete backend suite passed.

Two browser runs failed at startup:
- acceptance-95qrTI
- acceptance-IGfyYp

Independent HTTP probes reproduced Windows-to-WSL
ECONNREFUSED while WSL-local HTTP remained available.

A controlled WSL restart did not initially resolve the fault.
Explicit NAT localhost forwarding was configured.

Later Codex inspection confirmed repeated Windows HTTP 200
responses and successful browser acceptance without further
configuration changes or restarts.

The historical networking root cause remains unconfirmed.
No firewall weakening, non-loopback fixture exposure or
mirrored networking change was required.

## Source provenance

The final local manifest is:
.local/b03-final-provenance.json

Exact backend inventories and SHA-256 file contents matched
all five selected acceptance snapshots.

Native runners matched all five snapshots.
Browser runners and frontend source/runtime inventories
matched the latest browser acceptance candidate.

The browser workspace association is supported by execution
timing and the Codex report, not a retained stdout attestation.

Historical full frontend regression hashes were not captured
in the available evidence. The current frontend build hash
is a new checkpoint, not a historical build attestation.

### Final SHA-256 group fingerprints

- backend: 2eaedd92a73e053986f400c4a7a26ab980578315e08fec7c970b53af92b33082 (226 files)
- frontend: ad81f822491fb01b7bfdc31c820d5c0378739bd85bc4dda00e605c8cfa69c890 (237 files)
- dist: e419ddf3b4df6f716f53aaf9de2c4fba9ea95fa4dd23c9754e3cc616ff93f4fc (52 files)
- native_runner: d44ba3a420a7b60458d96fd44d7aaceb70c4836876f34bf5fe262847ba546000 (4 files)
- browser_runner: e69f2d477810d231481bdefbc787b034d3370b5acbb1b8235d3f950772dcdfb3 (6 files)
- frontend_runtime: c20633a87972c02f73612e1621b95acb1d60cc07f0e126b6aeb7ec1ea80e8075 (157 files)

### Snapshot comparisons

- acceptance-9YEpkq: backend, 226 files, exact match.
- acceptance-YkfnR9: backend, 226 files, exact match.
- acceptance-GQt77z: backend, 226 files, exact match.
- acceptance-P2MuFz: backend, 226 files, exact match.
- acceptance-Io48Ks: backend, 226 files, exact match.
- acceptance-9YEpkq: native_runner, 4 files, exact match.
- acceptance-YkfnR9: native_runner, 4 files, exact match.
- acceptance-GQt77z: native_runner, 4 files, exact match.
- acceptance-P2MuFz: native_runner, 4 files, exact match.
- acceptance-Io48Ks: native_runner, 4 files, exact match.
- acceptance-Io48Ks: browser_runner, 6 files, exact match.
- acceptance-Io48Ks: frontend, 237 files, exact match.
- acceptance-Io48Ks: frontend_runtime, 157 files, exact match.

## Independent cleanup

Seven final and historical acceptance workspaces were inspected.

No PostgreSQL PID files remained.
No matching readable native acceptance processes were found.
No unreadable native process command lines were reported.
No matching Windows browser or Node acceptance processes
were found by the targeted CIM inspection.

Codex additionally reported disposable HTTP, PostgreSQL,
Redis and browser shutdown and removal of forwarded ports.

These are targeted checks, not an exhaustive system audit.
Retained acceptance evidence and unrelated services are preserved.

## Remaining limitations and deferred work

- Historical Windows-to-WSL networking cause is unconfirmed.
- Historical full frontend regression hashes are unavailable.
- Complete new administrator browser workflow remains untested.
- Delayed conflict cancellation has no dedicated regression case.
- Django deployment warnings W004 and W008 remain in
  disposable HTTP acceptance.
- The resident form React unique-key warning remains.
- Trusted interactive MFA enrollment tests simulate TTY behavior;
  they do not establish physical terminal echo behavior.
- The inherited private concurrency fixture remains an
  upgrade-maintenance consideration.
- Production readiness, trusted HTTPS, human UAT and
  physical-device acceptance are not established.

Batch 4 covers the approved Ash and Pencil administration
UI/UX redesign. Batch 5 covers further recovery, sessions
and security auditing. Operational authorization integration
and deployment readiness remain separate later work.

## Git disposition

Expected implementation inventory:
10 modified tracked source files and 6 new source files.

Documentation closeout adds this report and updates the
implementation status and requirements traceability documents.

Final expected inventory: 12 modified tracked files and
7 untracked files, totaling 19 intentional paths.

Final inventory, redacted secret scanning and Git review
remain pending at the time of writing.

Proposed commit:
feat(accounts): implement secure system administrator provisioning

No staging, commit, push, merge or deployment is performed
by this documentation operation.

Publication requires separate destination verification
and owner authorization.

Original offline/GIS requirements remain 31/40 (77.5 percent),
with zero additional completion credit from this batch.
