# BIMS-B02-DESIGN - staff identity and separate role assignment

Implementation authorization update (2026-12-21): the subsequent BIMS-B02-IMPLEMENT
instruction approves D1-D7 with five corrections. This document below preserves the
dated design findings; its pending-approval/no-source-change statements describe
the design task, not current implementation status. See
[implementation and acceptance](STAFF_IDENTITY_BATCH2_ACCEPTANCE.md) for current
source, resolved policies, actual evidence and outstanding checks. Unassigned
deactivation is rejected; bounded post-rollback first-role denial auditing is approved.

Date: 2026-12-20. **Design proposal for technical-lead and owner review.** No
application changes or migrations have been created or executed. Proposed behavior
below is not implemented. This document separates verified findings from decisions.

## 1. Verified baseline and assignment

- Repository: `C:\Users\ASUS\bims-https\approved-sync-20261214`.
- Branch: `feature/account-security-finalization`.
- HEAD: `f0e51d496ece6274889d6a418639c75d1ee759dd`.
- Initial working tree and index: clean.
- Upstream: `origin/feature/account-security-finalization`, ahead/behind `0/0`.
- Origin: `https://github.com/Wykernz/Barangay-Information-System.git`.
- A fresh `git ls-remote --heads origin refs/heads/feature/account-security-finalization`
  returned the same full HEAD. No fetch, branch change or publication was needed.

Read AGENTS.md, SRS, architecture, decisions, implementation status, requirements
traceability and the completed Batch 1.2 CLOSE report. IAM-001/002/003/004/005/006/007,
NFR-SEC-001, NFR-PRI-001, NFR-ACC-001 and NFR-MNT-001 are the relevant existing
requirements. Current authorization is source inspection and design only.

Objective: separate identity creation, operational role assignment and initial
temporary credential issuance into distinct deliberate administrative operations.
Preserve mandatory password change, controlled reactivation and sensitive access
boundaries. System-administrator provisioning remains Batch 3; workspace redesign
remains Batch 4. Do not confuse an authenticated account with authorized access to
an operational endpoint.

## 2. Verified architecture and source references

References below are to the unchanged baseline, not proposed future line numbers.

| File / reference | Verified behavior / assumption |
|---|---|
| `backend/accounts/models.py:10` | User extends AbstractUser; credential requirement/timestamps are on User, not an identity profile |
| `backend/accounts/models.py:52` | AccountAuthorization is a protected one-to-one User relation; role is nonnullable and checked against four Role values; revision starts at 1 |
| `backend/accounts/models.py:129` | CapabilityGrant belongs to an authorization; its constraints do not check the parent's lifecycle |
| `backend/accounts/models.py:175` | MFA belongs to authorization; no new enrollment workflow is needed for staff |
| `backend/accounts/migrations/0001_initial.py:25` | Username has a database exact-uniqueness constraint, 150-character limit and UnicodeUsernameValidator |
| `backend/accounts/migrations/0003_authorization.py:16` | Role-bearing authorization/grant persistence was introduced here |
| `backend/accounts/migrations/0006_initial_activation_pending.py` | Default-false explicit initial/recovery eligibility, not an inferred inactive-state flag |
| `backend/accounts/migrations/0007_account_lifecycle_state.py:4` | Existing inactive nonpending authorizations are classified review_required; existing role/password/revision/MFA preserved |
| `backend/accounts/capabilities.py:12` | Exactly system_admin, barangay_admin, barangay_staff, health_worker; no unassigned role |
| `backend/accounts/capabilities.py:25` | account.create, account.assign_role and account.recover already exist |
| `backend/accounts/capabilities.py:85` | Current system-admin policy permits all three administrative capabilities; no new delegated staff-administrator role is proposed |
| `backend/accounts/capabilities.py:174` | Role and restricted-grant policy differ: barangay_staff has no automatically allowed operational capabilities; health access is not inferred from barangay_admin |
| `backend/accounts/authorization.py:41` | Principal requires an actual Role; authorization rejects other values |
| `backend/accounts/principal_loader.py:9` | Missing authorization or invalid Role returns no Principal; it does not itself control every legacy endpoint |
| `backend/accounts/lifecycle.py:11` | Ordinary recovery checks classification/activity/pending eligibility, but currently has no explicit assigned-role predicate because NULL role cannot exist |
| `backend/accounts/lifecycle.py:21` | Authenticated lifecycle helper currently checks active/pending/classification, not role presence |
| `backend/accounts/lifecycle.py:30` | Database lifecycle predicates likewise currently assume a nonnullable role |
| `backend/accounts/admin_services.py:17` | Administrative operations share a PostgreSQL transaction advisory lock |
| `backend/accounts/admin_services.py:44` | Target lookup requires authorization existence and rejects self/legacy privileged targets; it currently need not distinguish role-less managed targets |
| `backend/accounts/admin_services.py:87` | provision_account requires a role and creates User + assigned authorization + pending eligibility + success audit atomically |
| `backend/accounts/admin_services.py:135` | change_account_role is a role-change operation, not first assignment; removes grants, clears pending, disables User and increments revision |
| `backend/accounts/admin_services.py:199` | Deactivation clears pending and increments revision; repeated inactive/ambiguous cases retain review requirements |
| `backend/accounts/admin_api.py:77` | ProvisionSerializer requires username/display_name/one of three operational roles |
| `backend/accounts/admin_api.py:135` | Directory has role, managed, protected, active, initial pending, classification and reactivation eligibility; role=null currently normally means legacy/unmanaged |
| `backend/accounts/admin_api.py:199` | execute_service revalidates current admin MFA under the administration lock inside an atomic wrapper |
| `backend/accounts/admin_api.py:369` | Directory search is currently username-only, max 150, paginated and ordered username/pk |
| `backend/accounts/admin_api.py:395` | POST accounts invokes combined provision_account under account.create |
| `backend/accounts/admin_api.py:432` | POST accounts/{id}/role invokes change_account_role under account.assign_role; no expected target revision is currently required |
| `backend/accounts/credentials.py:61` | Temporary issuance uses current admin MFA, locked target, ordinary recovery eligibility, private disclosure, revision increment and mandatory change |
| `backend/accounts/credentials.py:146` | Reactivation explicitly whitelists the three operational roles; a NULL role would already fail that whitelist |
| `backend/accounts/credentials.py:178` | Reviewed reactivation is atomic, consumes fresh MFA, clears grants and invalidates old credentials/sessions |
| `backend/accounts/credentials.py:279` | Password change rechecks locked account/session revision; sets password_changed_at and rotates/rebinds the current session |
| `backend/accounts/credentials.py:344` | Temporary-password access is restricted by an exact middleware allowlist |
| `backend/accounts/activation.py:54` | Existing activation-token issuance can make an eligible assigned account inactive/pending with an unusable password |
| `backend/accounts/activation.py:100` | Token completion directly establishes a validated chosen password; it is not the temporary-password mandatory-change UI flow |
| `backend/accounts/views.py:30` | Login uses Django authentication and then the managed lifecycle helper, inside the shared lock |
| `backend/accounts/session_security.py:63` | Session binding/validation use lifecycle database predicates and role/revision; NULL must not become an apparently valid managed session |
| `backend/accounts/session_security.py:166` | Middleware detects managed status by authorization existence, independently of role |
| `backend/accounts/admin_isolation.py:9` | Missing authorization falls through to legacy handling; existing authorization blocks legacy operational routes for all managed operational roles |
| `backend/config/urls.py:32` | Session emits role/revision but currently no explicit managed boolean |
| `backend/accounts/serializers.py:4` | Session schema permits a NULL role, reflecting existing legacy accounts |
| `frontend/src/api.ts:70` | Session type and offline-owner reconciliation currently use role truthiness, health_only and password-change flag |
| `frontend/src/App.tsx:106` | Session reconciliation compares role/revision/credential state, but no managed flag |
| `frontend/src/App.tsx:188` | Managed online requirement is inferred from role or password-change requirement |
| `frontend/src/App.tsx:321` | Assigned managed roles reach Workspace access pending; a falsy role falls toward legacy workspace handling |
| `frontend/src/features/administration/AdministratorWorkspace.tsx:287` | createAccount sends role with identity fields |
| `frontend/src/features/administration/AdministratorWorkspace.tsx:542` | Creation form defaults role to barangay_staff; removing only this field would break the API contract |
| `frontend/src/features/administration/AdministratorWorkspace.tsx:595` | Editable select performs role-change POST; NULL role display currently says Legacy account |
| `backend/accounts/roles.py:23` | Legacy group-role mutator is a different authorization system; its barangay_admin is not interchangeable with the managed Role enum |
| `backend/accounts/management/commands/create_staff_account.py:15` | Legacy operator command creates an active usable-password/group-based account, not managed pending staff |
| `backend/accounts/management/commands/assign_health_role.py:15` | Legacy health-group command does not currently exclude managed targets |
| `backend/audit/services.py:6` | Existing audit helper records trusted actor/correlation and verified target model/ID; no new audit table is necessary |
| `backend/accounts/reactivation_audit.py:15` | Expected reactivation denials are signaled separately and audited after rollback by the API; retain accepted policy |

Inspected tests include persistent authorization, admin security/HTTP/role
protection, credential and lifecycle/migration preservation, credential concurrency,
reactivation/directory/denial/concurrency, legacy staff roles, frontend session and
existing administration disclosure/reactivation tests. In particular, the existing
test named unassigned_account_denied means a User with **no authorization**, not
the new managed unassigned state. It must not be mistaken for full legacy-fallback
coverage. No new functionality was run or claimed tested during this design.

## 3. Current flow and concrete extension constraints

Current managed flow:

1. Administrator submits username, display_name and role in one POST.
2. provision_account creates an inactive User with unusable password, flags false,
   assigned authorization, revision 1, initial_activation_pending=true and audit.
3. Existing recovery operation issues a temporary password; User becomes active
   but password_change_required=true; pending clears and revision increments.
4. Login is restricted until password change; successful change increments revision
   and rotates the session. Managed operational isolation still applies afterward.

Current role-change behavior must survive: a different role clears exceptional
grants and initial pending, increments revision and disables access. An active
target is classified role_changed with a known timestamp. An already inactive
unclassified target becomes review_required, not automatically eligible. Same-role
selection is an existing no-op. System-admin promotion/demotion/self changes remain
protected. No NULL/unassign operation currently exists or is proposed.

Three concrete design conflicts need explicit resolution, not silent UI changes:

- A User without authorization takes legacy paths. A NULL directory/session role
  cannot by itself identify whether an account is legacy or managed-unassigned.
- Existing activation tokens directly establish a chosen password. If all new
  staff must follow temporary issuance plus mandatory change, UI concealment of
  the token action is insufficient; server-side eligibility must distinguish the
  new onboarding population while preserving existing token compatibility.
- Step E is not delivered by role assignment alone. ManagedAccountIsolationMiddleware
  and App intentionally block managed operational workspaces, and restricted
  capabilities may need explicit grants. Removing these gates or mapping new
  identities to legacy groups would reopen accepted security/operational policy.

**Recommended scope boundary:** design/implement A-D and their lifecycle/security
integration first; preserve the operational isolation gate. E becomes available
only through separately approved endpoint capability integration. If Sprint 2
must deliver E too, the technical lead must explicitly add that domain/route scope
and its acceptance inventory before implementation. Do not call A-D operational
access completion or automatically grant sensitive health/complaint permissions.

## 4. Comparison and recommended representation

| Option | Benefits | Risks in this repository | Recommendation |
|---|---|---|---|
| A. User without AccountAuthorization | Small apparent schema/UI change | Indistinguishable from legacy users to isolation, session/directory and frontend fallback; would require another durable managed marker and guards everywhere | Reject as the standalone representation |
| B. AccountAuthorization with NULL role | Stable User PK; managed presence remains explicit; reuses revision, classification, grants, auditing and isolation | Requires nullable-role-safe guards, honest status semantics and backward migration planning | Recommend with explicit new-workflow provenance |
| C. Dedicated pending identity table, no User until assignment | No User can authenticate before assignment; separate staging semantics | Two identity namespaces, username reservation across tables, conversion/link/audit continuity, duplicate lifecycle logic and new retention/cancellation decisions | Viable only if a broader independent staff-person registry is approved; excessive here |

A dedicated pending marker linked to a User but without authorization still has
option A's fallback problem unless every legacy boundary consults that marker.
Do not add a staff identity table solely to work around the existing managed row.

**Proposed B:** keep User as the canonical account identity; create its protected
authorization in the same transaction with role=NULL. Add a nonnullable immutable
`provisioning_origin` on AccountAuthorization with controlled values `existing`
and `staff_identity`. Existing authorizations receive `existing`; only the new
identity creation service sets `staff_identity`. Presence establishes managed
status; origin distinguishes the newly governed onboarding cohort after first
role assignment, when role alone no longer reveals how it was created.

Origin is provenance, not a role or a second mutable lifecycle status. It is never
accepted from request data. Existing unmanaged users receive no authorization or
origin backfill. Existing managed users keep their roles and eligibility. A new
assignable UNASSIGNED Role enum is specifically rejected: it could accidentally
be treated as an ordinary non-admin role by recovery/UI code and require entries
in every policy map. NULL is absence of assignment and never a valid Principal.
Immutability here means creation/migration-only through supported application
writers, with regression checks that all later transitions preserve origin.
The proposed CHECKs validate combinations, not historical immutability under
privileged SQL; no new trigger or claim of DBA-proof provenance is proposed.

## 5. Proposed lifecycle and transition table

Abbreviations: A=User.is_active; P=initial_activation_pending;
C=password_change_required; R=role; I=inactive_reason; T=temporary timestamps.
All normal rows also satisfy existing timestamp/credential consistency checks.
Highest-priority classification is inconsistency/review, then inactive reason,
then onboarding/credential status; is_active alone must not label access readiness.

| State | Authoritative representation | Login / operational access | Administrative next action |
|---|---|---|---|
| Unassigned staff identity | origin=staff_identity; R=NULL; A=false; P=false; I=NULL; unusable password; C=false; credential dates/password_changed_at NULL | Neither | Assign initial role |
| Role assigned, initial credentials pending | operational R; A=false; P=true; I=NULL; unusable password; new-origin initial password not established | Neither | Issue initial temporary password |
| Temporary issued / password change required | operational R; A=true; P=false; I=NULL; C=true; valid T | Restricted login only; no operational APIs | Holder changes password; authorized reissue if needed |
| Temporary credential expired | Same persisted flags; expiry <= server time | Existing expiry policy denies login/change; logout remains available | Authorized reissue, not bypass |
| Account active after password change | assigned R; A=true; P=false; I=NULL; C=false; T cleared; password_changed_at set by existing service | Managed session possible; operational access still subject to the isolation/capability gate | Existing approved recovery/role/session actions |
| Deactivated assigned account | R retained; A=false; P=false; I=deactivated, known inactive_since | Neither | Existing reviewed reactivation only |
| Historical/ambiguous inactive account | R retained; A=false; P=false; I=review_required | Neither | Existing explicit review; never first assignment |
| Role changed, review pending | R=new role; A=false; P=false; I=role_changed for an active target; existing review classification otherwise retained | Neither | Existing reviewed reactivation |
| Reviewed reactivation | A transition: fresh MFA, grants removed, new credential/revision/audits atomic | Lands in password-change-required, not unrestricted access | Existing mandatory change |
| Legacy unmanaged account | No authorization; never relabelled new staff | Existing legacy behavior retained | No managed first assignment; operator review |
| System administrator | Existing assigned managed administrator; separate MFA/provisioning controls | Existing administrator workflow | Batch 3 provisioning remains separate |

Temporary issuance and mandatory-change requirement are one atomic server state,
not two separately persisted statuses; do not derive a lifecycle transition from
last_login. Likewise reviewed reactivation is an audited transition, not a freely
writable reviewed=true flag. The new unassigned state needs schema support; most
remaining statuses derive from existing fields. `review_required` cannot reliably
distinguish historical inactivity from every inactive role-change case; retain
the generic review label instead of reading audit text as an authorization source.
Existing-origin pending accounts retain their accepted activation/recovery label
and generic recovery action. A pending flag is not proof of a never-used identity.
For new staff-origin initial status, use the explicit provenance plus pending and
credential state; after a completed password change, token recovery is an existing
recovery-pending state, not a new first-role assignment or new identity.

Disable/cancel of an unassigned identity is a policy question. Existing deactivation
of an inactive nonpending unclassified target would set review_required. If invoked,
first assignment must then deny; NULL role is never eligible for operational
reactivation. Do not auto-clear that classification or add deletion/restore to
solve the UI. Recommendation: do not offer a new resume-unassigned action in this
batch; owner decides cancellation/restoration treatment before exposing that UI.

## 6. Proposed schema and migration

Propose, but do not create, `accounts/0008_staff_identity_onboarding.py`, depending
on 0007. This is a next available name at this baseline, subject to re-verification.

1. Add `provisioning_origin`, max_length=32, choices existing/staff_identity,
   default=existing, nonnullable. No inferred historical classification.
2. Alter role to allow SQL NULL, without adding a Role enum value or empty string.
3. Replace the valid-role check with explicit NULL-or-known-role validation.
4. Add an origin/role constraint equivalent to:
   `(origin='existing' AND role IS NOT NULL AND role IN all four existing roles) OR
   (origin='staff_identity' AND
   (role IS NULL OR (role IS NOT NULL AND role IN three operational roles)))`.
   Write explicit IS NULL / IS NOT NULL branches to avoid SQL UNKNOWN weakening
   constraints. Unknown origin, blank/unknown role and staff-origin system_admin fail.
5. Add `role IS NOT NULL OR initial_activation_pending=false`. Retain the positive
   revision, inactive timestamp/reason and pending-not-suspended constraints.

No new User field, capability, grants table, profile table, maintained age, resident
link or writable status field. Cross-table facts (User inactive/unusable; no grants,
groups, permissions or MFA for unassigned) cannot be expressed as ordinary parent-row
CHECK constraints. Enforce them in atomic services and deny role-less authentication
independently even if a privileged/manual write corrupts User flags or grants.

Migration preservation: keep every existing User PK/password hash/status/credential
date, assigned role, authorization revision, MFA ciphertext/confirmation/replay
state, lifecycle classification and audit row. Do not create authorizations for
legacy users or change residents/households/housing/health/other operational rows.
Existing activation-token inputs are unchanged for origin=existing; no token or
session is intentionally invalidated merely by adding the provenance column.

Use schema-only field/constraint operations plus the constant default; no automatic
role assignment, password generation, old-account repair or group conversion.
Operational DDL remains separately authorized. A read-only preflight should count
constraint/privilege conflicts without exporting identities; do not run it here.

Reverse migration must refuse if any staff_identity-origin row exists (including
assigned rows) or any NULL role remains. Do not delete/promote/convert users or
discard provenance to make reversal pass. Before first use, reversal is possible
only after those guards pass. After use, prefer a reviewed roll-forward correction.
Old application code must not serve newly unassigned rows: expand schema first,
deploy all nullable-aware guards before enabling creation, and review coordinated
central-deployment rollback. No claim of safe mixed old/new workers is made.

## 7. Identity creation contract and invariants

Proposed POST `/api/v1/administration/accounts/` request:

```json
{"username":"synthetic-staff-02","display_name":"Synthetic Staff Two"}
```

Only those two identity fields are accepted; role, origin, password, active/admin
flags, revision, grants, groups and audit actor are rejected as unsupported input.
This intentionally changes the current combined POST contract; do not ignore an
old role field or silently complete role assignment for compatibility.

Use the existing admin permission/MFA gate and account.create. Suggested service
`create_staff_identity(actor, username, display_name)` in staff_identities.py:

- Hold the existing administration advisory lock inside one atomic transaction;
  re-read actor capability. Do not infer authority from frontend visibility.
- Username: string, trim, existing User.normalize_username behavior, valid UTF-8,
  1..150 after normalization, existing username validator, no controls/NUL. Preserve
  exact stored spelling/case; do not change existing login matching behavior.
- Display name: required trimmed readable UTF-8 string, 1..150, reject controls/NUL;
  reuse current first_name/display-label storage, not a new legal identity record.
  Display names are not unique. Do not require email, phone, birthdate, government
  ID, resident link or employment facts without separate minimization approval.
- Check username__iexact across all Users under the lock; keep existing database
  exact uniqueness and handle IntegrityError without echoing raw values/errors.
  No rename, case-fold backfill or new global case-insensitive index is proposed.
- Explicit inactive/non-staff/non-superuser User, set_unusable_password, C=false,
  all credential dates NULL; authorization origin=staff_identity, role=NULL,
  revision=1, pending=false, no inactive classification. No groups/direct or
  exceptional grants/MFA. Audit success in the same transaction; failure leaves
  neither an orphan User nor an unaudited identity.

Serialize normal managed creation and trusted legacy creation through the same
username admission lock/checks for application-level case-insensitive uniqueness.
The existing database constraint only proves exact uniqueness. Direct privileged
SQL, createsuperuser or unreviewed writers are outside that application guarantee;
do not claim a global database case-insensitive invariant. Preserve existing case
variants without merging them. Owner should confirm this compatibility boundary
before considering any future functional unique index.

Response 201: private/no-store directory row, managed=true, role=null,
authorization_revision="1", lifecycle_status="unassigned", initial pending=false,
initial_role_assignment_eligible=true, initial_credential_eligible=false. No secret
or password hash. On a lost response, refresh/search the directory; do not auto
retry creation indefinitely or attach an existing legacy User by username.

## 8. Separate first assignment and later role change

Proposed first-assignment POST `/api/v1/administration/accounts/{id}/initial-role/`:

```json
{"role":"barangay_staff","expected_revision":"1"}
```

Reuse account.assign_role, not account.create; require the existing current
administrator MFA session, CSRF, target protection and service-level actor
revalidation. No new capability is necessary. This is separation of actions,
not a new requirement for two different administrators or a new fresh-TOTP step.

Under the shared lock, lock User then its authorization in the existing order.
Require origin=staff_identity, role=NULL, no inactive classification, User inactive
and unusable, pending=false, C=false, all credential dates/password_changed_at NULL,
no staff/superuser/groups/direct/exceptional grants/MFA. A legacy missing state,
historical/classified target, already assigned target or inconsistent identity
requires review and is never converted by this operation.

Allow only barangay_admin/barangay_staff/health_worker. Validate target revision
after trusted target eligibility, before writes. Set role and initial pending=true,
increment revision 1->2, leave User inactive/unusable and provenance unchanged,
and audit atomically. No credential generation or operational grant assignment.
Return updated directory row, private/no-store. Duplicate/concurrent first
assignments yield one success; stale/consumed transitions get generic 409 and no
state change or duplicate success audit, including replay of the same role.

Existing POST `accounts/{id}/role/` remains the **change** operation. Add an explicit
rejection for role=NULL; never route it implicitly to initial assignment. Preserve
same-role no-op, administrator protections, grant removal, revision increment,
disable/classification and subsequent reviewed reactivation. In particular,
changing an already assigned but still initial-pending account is not first
assignment; it must clear pending and retain the accepted review requirement.

Recommend requiring `expected_revision` on this change operation too, with the
same 409 stale-state behavior. This strengthens stale target editing without
changing accepted role-change effects, but is an API compatibility decision for
approval. The actor's session revision remains independently server-validated.

Revision is a canonical positive decimal string over the wire, bounded to the
database integer range; do not round it through JavaScript Number. No client may
write a new revision. Protected/admin targets retain generic permission denials,
not revision disclosure. Malformed requests are 400; authorization/CSRF denial
403 or existing session 401; conflict 409; outages existing sanitized 503/500.
All failures are private/no-store. No state commits merely to preserve an error.

## 9. Credential integration and concurrency

Reuse `accounts/{id}/temporary-password/`, existing EmptySerializer and issuance
service; do not create a shared password or return a credential on identity/role
POST. First assignment makes pending=true only for a clean never-assigned new
identity. Ordinary recovery additionally requires a valid assigned role. NULL
role denies both temporary credentials and activation tokens even under corrupted
activity/pending flags; classified accounts still require reviewed reactivation.

**Recommended new-origin initial protocol:** while origin=staff_identity and
password_changed_at is NULL, deny activation-token issuance and completion on the
server; allow initial temporary issuance and mandatory password change only.
Existing-origin token and temporary recovery behavior is unchanged. After a new
identity has completed its first password change, existing approved recovery may
apply. This cohort-specific rule and its provenance field need owner/lead approval;
it is not currently implemented. Do not present hiding the token button as security.

Keep password generation/hashing, 24-hour configured lifetime, private one-minute
disclosure, MFA preservation, expiry and reissue behavior unchanged. Initial
temporary issuance is atomic: active=true, pending=false, C=true, timestamps set,
revision increment and success audit. Password change reuses the existing service.
Historical inactive accounts, role-changed accounts and system admins do not gain
new operational onboarding paths. Staff-origin can never hold system_admin.

Concurrency outcomes to preserve under the existing advisory/User/state locks:

| Race | Required outcome |
|---|---|
| Two first assignments with one expected revision | Exactly one transition/audit; loser 409 |
| First assignment versus temporary issue | Issue before assignment denies; assignment before issue may succeed; never credentials for NULL role |
| First assignment versus deactivation | Re-read classification under lock; deactivation is never cleared by first assignment |
| Role change versus issue | Either issuance wins then role change disables/revokes, or role change wins and ordinary issuance denies |
| Two temporary issues | Preserve accepted reissue semantics: both may succeed serially, only latest credential remains valid; do not claim exactly one success |
| Password change versus recovery/role/deactivation | Preserve existing current-password/revision checks and restrictive final state |
| Actor role/session revocation versus any mutation | Revalidate inside administration lock; no stale issuer succeeds |

No extra expected-revision input is proposed for the accepted credential endpoint.
No automatic credential retry/disclosure retrieval. An aborted browser response
may follow a committed server write; refresh the directory and explicitly reissue
if needed, invalidating the unknown old temporary password as already designed.
The assigned-role guard must allow all four recognized roles at the shared
authentication/recovery boundary; operational onboarding uses the narrower three.
Do not accidentally remove accepted existing-system-admin temporary recovery,
which still requires its separate verified issuer and confirmed target MFA.

## 10. Required boundary integration

- lifecycle helpers must explicitly require a recognized assigned Role for
  authentication and ordinary recovery. Add matching role predicates to database
  lifecycle filters without changing MFA algorithms, session policy or Role maps.
- Principal must never exist for NULL role; keep Role conversion fail-closed.
- Managed status remains authorization **existence**, not role truthiness. Extend
  session response/schema with required managed boolean. A NULL-role managed row
  must never be serialized/handled as an unmanaged user.
- Update frontend StaffSession, getSession reconciliation, App online/offline gate,
  query reconciliation and legacy-workspace routing to use explicit managed status.
  A managed=true/role=null or malformed unknown session must fail closed and purge
  private/offline owner state, even though legitimate unassigned login is denied.
  Only an explicit healthy legacy response may use legacy routing.
- Preserve ManagedAccountIsolationMiddleware. Do not create legacy groups to make
  managed role assignments appear operationally functional. Do not infer health
  access from generic administration. No new offline preparation for managed users.
- Legacy role/group mutators must reject any target with an authorization row,
  not reinterpret NULL as legacy. Acquire the administration lock before User lock
  to preserve ordering. Keep legacy mappings for actual unmanaged users unchanged.
  Align the legacy creation command's admission checks; it remains a trusted legacy
  operator tool, not the managed staff workflow or Batch 3 admin provisioning.

## 11. Directory and API surface

Reuse the existing accounts router; no second identity namespace. Strict creation
and role serializers reject unexpected fields. Directory adds read-only:

- authorization_revision (decimal string or NULL for legacy);
- lifecycle_status (bounded derived code, not writable);
- initial_role_assignment_eligible and initial_credential_eligible booleans.

Retain managed, role, protected, initial pending, inactive reason and reactivation
eligibility. Do not expose password/hash/MFA material, raw unusable-password markers,
or provenance as a client-writable field. Existing credential reissue/recovery UI
continues to use its accepted eligibility; initial_credential_eligible is not a
replacement for all recovery policy. Add explicit OpenAPI nullable-role and response
examples, strict role/revision input, 400/403/409 and existing outage responses.

Directory filtering before pagination: bounded search over username/first_name/
last_name, bounded lifecycle status and role filter; combine predicates consistently
with counts and stable username/pk ordering. `status=unassigned` identifies a
managed unassigned identity, not `role=unassigned` as a new role. Known protected
administrator/legacy rows retain explanatory labels and no operational assignment
action. Do not silently remove them from existing directory visibility.

## 12. Proposed audit events and failures

Use current AuditEvent/record_event and trusted request actor/correlation; no new
retention rule or schema. Success events are in the same transaction as the change:

| Action | Proposed bounded metadata |
|---|---|
| accounts.admin.identity_created | state=unassigned, revision=1 |
| accounts.admin.initial_role_assigned | previous_role=NULL, role=controlled operational role, previous_revision, revision |
| accounts.admin.role_change | Existing previous/new role policy, add bounded revision fields if approved |
| accounts.temporary_password_issued | Existing purpose=initial_activation/active_recovery; no credential |
| accounts.password_changed | Existing event |
| accounts.admin.deactivate / accounts.admin.reactivate / accounts.admin.reactivate_denied | Existing accepted behavior unchanged |

Replace the new-creation use of combined accounts.admin.provision; preserve old
audit history verbatim. Do not add username/display name or review text to new
metadata. Audit failure rolls back identity/assignment and never returns success.
Use fixed sanitized infrastructure reporting and the accepted exception filter;
never log bodies, credential values, session/cookies or arbitrary exception text.

Recommend analogous bounded denial auditing for meaningful authorized initial-role
attempts (ineligible/stale/target-unavailable) only after explicit policy review.
Batch 1.2 approval covered reactivation, not every future operation. If approved,
use one API writer after mutation rollback and verified-target/issuer attribution,
not an audit write inside a transaction being rolled back. Do not emit durable
per-request events for malformed/unauthorized/CSRF/429 traffic. Creation duplicate
validation need not become a new security-event stream. No such new denial event
is assumed approved by this design document.

## 13. Desktop-first UI proposal (not a Batch 4 redesign)

Retain header/sidebar/navigation and the current Staff accounts section. Reuse
the existing Ash/Pencil surface (#f5f5f3), dark ink (#202124), restrained borders,
spacing and visible focus. No gradients, ornamental icons, extra dashboards or
repeated decorative cards. Keep one working area with a table and purposeful form.

```text
Staff accounts                                      [Create staff identity]
Create an identity, assign a role, then issue initial credentials.

Search name or username [____________]  Status [All v]  Role [All v]

Staff member / username        Role           Status                    Actions
Synthetic Staff Two            Not assigned   Role not assigned         Assign role
synthetic-staff-02
Synthetic Staff Three          Barangay Staff Awaiting initial password Issue initial password
synthetic-staff-03

Showing matching accounts                                      Previous  Next
```

Creation: small inline form with Username and Display name only, clear required
labels/help, Create identity and Cancel. No role default, password or admin toggle.
On 201, show Identity created. Assign a role next; focus the new row's explicit
Assign role action. Do not automatically assign or issue a password. Cancellation
of an unsaved form writes nothing; do not imply it deletes an already created User.

Assignment: focused inline review or accessible dialog naming the target and its
username. Require an explicit choice among the three operational roles, with no
default selection. Explain relevant role limits in plain language; no implied
confidential health access. Submit Assign role / Cancel. Return to the updated row
with Awaiting initial password and a separate Issue initial password action.

Existing assigned rows use Change role, not the initial interface. Explain that
changing role disables current access and needs reactivation review; confirm before
POST. On 409, preserve the attempted selection as an unsaved draft, refresh the
authoritative row, and require renewed review rather than silently overwriting.

Initial credentials: explicit action/confirmation, existing private disclosure
component, target identity and instructions to deliver privately to the verified
holder. Retain dismissal/navigation/search/filter/page/background/disconnect/timeout
cleanup and late-response cancellation. No browser storage, cache, URL, export,
email or shared default password. Existing Account recovery remains available for
accepted active reissue and reviewed reactivation; do not redesign that workspace.

Statuses are text, not color alone: Role not assigned; Awaiting initial password;
Password change required; Temporary password expired; Account active; Deactivated;
Reactivation review required; Legacy account - operator review; Administrator -
protected. Account active must not be called Operational access ready while the
existing access gate remains. Use plain pending-access copy for the holder.

| Row state | Available actions |
|---|---|
| Clean new unassigned | Assign role; no credentials, role-change, reactivate or grants |
| Assigned initial-pending | Issue initial password; Change role only with explicit disable/review warning |
| Temporary issued/expired | Existing authorized reissue/recovery; holder changes password; no initial-assignment action |
| Active assigned | Existing approved change/deactivate/revoke/recovery actions |
| Classified inactive / role-changed | Reviewed reactivation only when existing server eligibility permits |
| Legacy / protected admin / inconsistent | Existing protected/operator-review treatment; no first-assignment shortcut |

That last row is not a ban on accepted administrator password recovery in Account
recovery: keep that separate MFA-protected operation when existing eligibility
allows it. The staff management form offers no administrator provisioning or role
assignment action.

Loading: aria-busy table region and plain progress text, no empty-state flash.
Empty: No staff identities yet with Create identity; filtered empty: No matching
accounts with Clear filters, without bypassing active filters or duplicating data.
Errors: field-level identity validation, fixed service failure, explicit retry;
no success message after aborted/failed writes. Success: one polite status message
and updated authoritative row, not a new card per step.

Accessibility: labels/error associations, error summary and first-invalid focus,
keyboard radio/select and submit, visible focus, dialog Escape/focus return if used,
row-specific action names, no onChange write, disabled-action explanation, meaningful
status announcements and existing touch targets. Preserve narrow-screen table
scrolling; desktop-first does not claim mobile/physical-device acceptance.

## 14. Compatibility, rollout and rollback risks

- Existing User identity/passwords/roles/revisions/MFA/history remain unchanged;
  origin is a constant compatibility marker, not a conversion based on audit text,
  password usability, last_login or legacy group names.
- Adding nullable role is an intentional model/API compatibility change. Every
  role truthiness/legacy fallback listed above needs review; do not grant access
  because a known property is missing from an old frontend mock or response.
- Require explicit managed in the new session contract; coordinate backend/client
  deployment and update mocks. Old clients must never be able to cause new managed
  users to receive credentials before assignment. Server gates are authoritative.
- Old combined POST clients must be updated; do not retain an undocumented combined
  helper that creates and assigns in one operation. All provision_account call sites
  found are admin_api.py, test_admin_security.py, test_credentials.py and the browser
  fixture. Update them deliberately; do not call legacy roles.assign_staff_role.
- Existing token regression fixtures must represent existing-origin compatibility
  explicitly. New staff-origin browser cases must prove the initial token prohibition
  if that proposal is approved. Do not relax old token/reissue mutual invalidation.
- Existing role-change callers/tests need target revision if that contract proposal
  is approved. Stale issuer and stale target revision are different checks.
- Legacy group mutators need a managed-target guard and consistent lock order;
  no broad legacy permission remapping or deployed-account conversion is authorized.
- Case-insensitive uniqueness is an admission policy under shared locking, not a
  newly established global database index; historic conflicts require review.
- Migration preservation/reverse tests must run in a fresh isolated cluster/schema
  independent of retained staff-origin concurrency records. Never bypass the reverse
  guard or flush protected operational tables just to make the full suite pass.
- Offline revocation before reconnection, physical devices, deployment/ingress,
  backups and operational capability rollout retain existing acceptance limits.

## 15. Requirements-based acceptance plan (not executed)

| ID / existing requirements | Required evidence |
|---|---|
| B02-01 IAM-001/003/006 | Identity POST creates exactly User + managed unassigned row + success audit atomically; flags/password/grants/MFA are restricted; no role/credential returned |
| B02-02 IAM-003/007, NFR-SEC-001 | Invalid UTF-8/controls/length/username, missing/extra fields, role/admin/password injection, normalized duplicates, case-variant and concurrent duplicate creation reject without partial data |
| B02-03 IAM-002/003/007 | Unassigned password login fails; fault-injected active/usable password, grants, bound revision or forged session still fail server principal/login/session/credential/operational gates |
| B02-04 IAM-002/003 | Existing unmanaged users are not backfilled or relabelled; legacy login/groups and protected directory behavior remain compatible; NULL managed session never reaches legacy shell/offline reconciliation |
| B02-05 IAM-003/007 | First-role assignment requires verified admin, correct capability, CSRF and locked target eligibility; unauthorized/self/legacy/inconsistent targets reject |
| B02-06 IAM-003/004/007 | system_admin/unknown/NULL/blank role injection fails API/service/DB; no admin privilege or sensitive health grant inferred |
| B02-07 IAM-002/005/007 | First assignment alone creates initial pending with inactive/unusable User; unassigned/classified/historical/admin targets cannot receive operational initial credentials |
| B02-08 IAM-003/006/007 | Two initial assignments produce one success/audit and stale loser; no revision/grant mutation on denial; stale target and stale actor tests separate |
| B02-09 IAM-002/005/007 | Assignment/issuance/deactivation/role-change/recovery races preserve restrictive orderings; simultaneous credential reissue remains accepted last-valid semantics |
| B02-10 IAM-005/006/007 | Existing role-change review/classification, grant removal, same-role no-op and administrator protections preserved; pending account role change never regains initial eligibility |
| B02-11 IAM-006, NFR-SEC-001 | Create/assign audit failure rolls back all data; fixed metadata/verified actor/target/correlation; optional new denial policy tested only after approval; existing reactivation-denial accounting unchanged |
| B02-12 IAM-002/007 | New-origin initial activation-token issue/completion denies if approved; existing-origin token compatibility/reissue/invalidation survives; temporary login mandates change before access |
| B02-13 IAM-002/003/004 | Password change, session rotation, stale sessions, operational isolation and separate restricted grants unchanged; no first-assignment route migrates operational authorization |
| B02-14 NFR-SEC-001/PRI-001 | Submitted/generated secrets and unvalidated input absent from audit, exception text/HTML capture, application logs, query caches, URLs and browser storage; existing redaction tests retained |
| B02-15 NFR-ACC-001 | Real UI create/assign/issue steps distinct, no role default or onChange mutation; focus/keyboard/error/loading/empty/success/409/cancellation and row action availability covered |
| B02-16 IAM-002/003, NFR-ACC-001 | Built-frontend real HTTP browser executes creation denial before assignment, first assignment, initial password, mandatory change, old-session/credential denial and actual disclosure cleanup, with real Redis budgets |
| B02-17 IAM-001/005/006/007 | 0007->0008 preservation seeded across active, pending, inactive, historical, legacy, MFA/grants and existing audit/operational references; NULL/origin checks; guarded reversal before/after new use |
| B02-18 NFR-MNT-001 | Full isolated backend, standalone concurrency, ordinary/admin-enabled schema/OpenAPI, Ruff, frontend typecheck/full tests/build, browser, exact source/build provenance and owned cleanup |

Reuse the opted-in disposable PostgreSQL/PostGIS, protected Redis and built-frontend
CDP harness. Keep all data synthetic and private control routes out of application
URLs. Preserve the accepted private concurrency fixture; extend assertions, do not
replace it stylistically. Do not raise product budgets, suppress real denials or
replace real visibility/disconnect/timeout tests with synthetic events alone.

Use a dedicated fresh-cluster migration acceptance worker via the existing native
runner so new reverse guards do not conflict with retained concurrency accounts.
The ordinary full pytest suite should invoke that isolated worker test; standalone
migration acceptance remains executable too. Exact future test commands depend on
approved final file names below; they are planned, not claims of execution here.

## 16. Exact proposed implementation file inventory

The following is the planned bounded inventory **after design approval**, not files
changed by this task. New paths are explicitly marked. No historic migration edit.

| File | Planned work |
|---|---|
| backend/accounts/models.py | Nullable role, immutable provenance field and constraints |
| backend/accounts/migrations/0008_staff_identity_onboarding.py (new) | Additive compatibility schema and guarded reverse; name recheck before implementation |
| backend/accounts/staff_identities.py (new) | Atomic identity creation / first assignment, shared username validation and eligibility |
| backend/accounts/lifecycle.py | Assigned-role/origin guards and derived onboarding status/eligibility |
| backend/accounts/admin_services.py | Remove combined provisioning path; null-role change rejection and target revision guard; preserve existing effects |
| backend/accounts/admin_api.py | Separate strict create/first-role/change contracts, directory fields and server filters |
| backend/accounts/credentials.py | Explicit assigned-role recovery guard and eligibility integration; unchanged credential protocol |
| backend/accounts/activation.py | Assigned-role and proposed new-origin initial protocol guards; preserve old cohort |
| backend/accounts/roles.py | Reject managed targets in legacy mutator; consistent lock order |
| backend/accounts/management/commands/assign_health_role.py | Managed-target rejection and lock ordering |
| backend/accounts/management/commands/create_staff_account.py | Shared username admission / legacy-only help; no managed provisioning shortcut |
| backend/accounts/serializers.py | Explicit session managed flag schema |
| backend/config/urls.py | Session managed flag, not new operational routes |
| backend/accounts/test_staff_identities.py (new) | Creation/validation/legacy boundary/audit tests |
| backend/accounts/test_initial_role_assignment.py (new) | First/change authorization, revision, eligibility and failure tests |
| backend/accounts/test_staff_identity_concurrency.py (new) | Committed independent-transaction onboarding races |
| backend/accounts/test_staff_identity_migration.py (new) | Invoke isolated migration acceptance worker, preservation/reversal assertions |
| backend/accounts/test_admin_security.py | Replace combined provisioning fixtures with explicit steps; preserve token compatibility cases |
| backend/accounts/test_admin_http.py | New creation contract / managed session response expectations |
| backend/accounts/test_admin_role_protection.py | Revision input while preserving admin protection assertions |
| backend/accounts/test_account_lifecycle.py | New origin/NULL cases and revised mutation call sites without weakening old cases |
| backend/accounts/test_credentials.py | Split provision fixture and initial eligibility/token/role revision cases |
| backend/accounts/test_persistent_authorization.py | Distinguish legacy no-state from managed NULL-role principal denial |
| backend/accounts/test_staff_roles.py | Legacy mutation guards and legacy creation compatibility |
| backend/accounts/test_exception_redaction.py | New endpoint/input failure coverage with accepted reporter unchanged |
| backend/accounts/test_reactivation_directory.py | New managed/unassigned classification alongside accepted reactivation rules |
| frontend/src/features/administration/AdministratorWorkspace.tsx | Separate identity/assignment/credential interactions, status and filters only |
| frontend/src/features/administration/administration.css | Restrained layout/focus/table adjustments within existing visual direction |
| frontend/src/features/administration/StaffIdentityManagement.test.tsx (new) | New create/assign/status/filter/accessibility workflow |
| frontend/src/features/administration/TemporaryCredentialDisclosure.test.tsx | Initial issuance cleanup and updated directory fixtures |
| frontend/src/features/administration/AccountReactivation.test.tsx | Preserve review behavior with richer directory fixtures |
| frontend/src/api.ts | Session type/validation and managed-based offline-owner reconciliation |
| frontend/src/App.tsx | Explicit managed guards, private-query reconciliation and no NULL-role legacy fallback |
| frontend/src/App.access.test.tsx | Managed NULL/stale/legacy session routing tests |
| frontend/src/api.test.ts | Updated healthy legacy session contract fixtures |
| frontend/src/api.credential.test.ts | Managed/credential reconciliation cases |
| frontend/src/api.lifecycle.test.ts | Explicit managed lifecycle change fixtures |
| frontend/src/pwa/OfflinePreparation.test.tsx | Healthy legacy managed-flag fixture and unchanged offline exclusion |
| frontend/src/features/field/LocationSync.test.tsx | Session fixture compatibility; no new sync behavior |
| scripts/account_security_browser.py | Real new workflow fixtures; explicit existing-origin token compatibility fixture |
| scripts/check_account_security_browser.mjs | Actual create/assign/issue and fallback/denial/browser assertions |
| scripts/staff_identity_migration_acceptance.py (new) | Fresh-cluster historical preservation and guarded reverse worker |
| scripts/test_backend_native.py | Opted-in worker mode reusing owned-cluster identity and cleanup |
| scripts/run-native-acceptance.sh | Recognize migration worker mode as opted-in isolated acceptance |
| docs/STAFF_IDENTITY_BATCH2_DESIGN.md | Reconcile approved choices and implementation evidence |
| docs/DECISIONS.md | Owner/lead approvals and residual decisions |
| docs/ARCHITECTURE.md | Approved implemented boundaries only after implementation |
| docs/REQUIREMENTS_TRACEABILITY.md | Requirement-to-case evidence |
| docs/IMPLEMENTATION_STATUS.md | Honest scope/completion/checks |
| docs/RUNNING.md | Approved new administration and disposable acceptance instructions |

Reviewed files expected to remain unchanged in application source: Role/capability
policy maps, Principal evaluator/loader (already delegates lifecycle validation),
login/session middleware (already delegates shared helpers), MFA algorithms and
enrollment, credential view/disclosure expiry policy, reactivation audit subsystem,
all migrations 0001..0007, audit schema, operational views, resident/household/GIS
models and deployment/dependency files. Re-run their relevant regressions. If an
implementation demonstrates another necessary file, report the concrete dependency
and revise this inventory before broadening scope, rather than silently refactoring.

## 17. Consolidated implementation order and gates

1. Owner/lead review the decisions below, API compatibility and A-D versus E scope.
   Record approval in DECISIONS before application coding.
2. Implement shared role/origin denial predicates and regression cases, schema
   source/preservation/reverse guard, then prove migration isolation. Do not enable
   new identity creation while old guards still serve requests.
3. Implement atomic creation and first assignment/revision contracts; remove the
   combined provisioning shortcut and update all known direct call sites.
4. Add credential/token cohort guards and legacy-mutator boundaries. Preserve all
   existing success/recovery/reactivation and denial-audit acceptance.
5. Extend directory/session contracts and explicit frontend managed routing/cache
   guards; then implement the small staff-table/forms interactions. No Batch 4 work.
6. Execute the matrix using synthetic disposable infrastructure, full relevant
   suites, actual built browser and source/build provenance; record all failures,
   durations/warnings and cleanup. No production acceptance inferred.
7. Submit a consolidated implementation handover for review. A later checkpoint,
   push, deployment or operational migration still requires its own authorization.

## 18. Owner/technical-lead decisions before implementation

| Decision | Recommended review outcome |
|---|---|
| D1 Representation | Approve managed nullable role plus immutable provisioning_origin and guarded migration; no UNASSIGNED role/person table |
| D2 New initial credential protocol | Approve temporary-only initial onboarding for staff_identity until first password change, while preserving existing cohort token behavior; otherwise explicitly accept the existing alternate token completion path |
| D3 API compatibility and stale targets | Approve role-free create POST, separate initial-role POST and expected_revision on both assignment/change; no silent combined compatibility shim |
| D4 Operational step E | Keep accepted isolation in A-D scope; explicitly authorize separate endpoint/capability integration if E must be delivered in Sprint 2 |
| D5 Username / legacy writers | Retain current exact DB uniqueness plus locked normalized case-insensitive admission; align trusted legacy creation and managed-target guards, without historic merging or a new global CI index |
| D6 Unassigned cancellation/restoration | Do not offer a new restore shortcut; decide how cancelled identities are reviewed before exposing extra actions; classified NULL-role targets always deny first assignment |
| D7 New denial audit scope | Decide whether to extend post-rollback bounded denial auditing to first assignment/stale target attempts; existing reactivation audit policy is preserved either way |

Minimum proposed identity fields reuse the existing username/display label. Confirm
that suffices before asking for new staff PII. No official staff directory, legal
identity verification document, retention period or jurisdiction policy is invented.

Technical-lead questions: Is E intentionally separate from A-D at this checkpoint?
Does the strict temporary-first requirement justify the proposed provenance marker
and cohort guard? Are breaking create/change contracts acceptable for the one
controlled staff frontend and known callers? Can the full suite invoke a separate
migration worker rather than weakening reverse safety or the accepted fixture?
No objection to the modular monolith is established; these are explicit integration
decisions, not claims of a defect in the accepted pre-Batch-2 nonnullable model.

## 19. Inspection evidence, task changes and final status

Newly executed: read-only repository/source/test/migration/doc inspection with
Get-Content/rg, initial Git identity/status/upstream/ahead-behind checks, live remote
feature hash check and final documentation/whitespace/source-scope checks. No app
test, build, schema generation or migration was executed in this design task.
Earlier 1374 backend/326 subtests and 556 frontend results are accepted baseline
history, not new design validation and not evidence that this proposal works.

One attempted read of AdministratorWorkspace.test.tsx found that file does not
exist; subsequent rg --files located the actual disclosure/reactivation/gate tests.
This was a source-discovery miss, not a test failure or unavailable app component.

Task changes are documentation only: this design, pending DECISIONS entries,
requirements traceability and implementation status. No application, test,
migration, dependency, deployment, account or operational-data source is modified.
No commit, push, merge, branch/worktree deletion or new runtime infrastructure.

Original offline/GIS completion remains **31/40 (77.5%)**, previous 77.5%, delta
**0 percentage points**. Batch 2 design is ready for review, not implementation
acceptance or permission to start Batch 3/4. Final Git status/check results are
recorded below after the documentation writes.

Final verification: HEAD/branch/upstream are unchanged, ahead/behind remains 0/0
against the local tracking ref, and the index is empty. The initial live remote
check matched HEAD; no claim of a later remote fetch is made. All tracked changes
are the three expected design-support documents; the only untracked path is this
design. Tracked `git diff --check` and untracked design trailing-whitespace scan
passed. All 50 proposed implementation inventory paths were checked: 42 existing
paths exist and eight explicitly proposed new paths are absent, not created.
Existing LF/CRLF notices on the three edited documents are informational; no
line-ending configuration was changed. The last documentation edit was rechecked.

```text
 M docs/DECISIONS.md
 M docs/IMPLEMENTATION_STATUS.md
 M docs/REQUIREMENTS_TRACEABILITY.md
?? docs/STAFF_IDENTITY_BATCH2_DESIGN.md
```

No application/test/migration/source or operational runtime mutation is hidden by
this status. Documentation only is intentionally left unstaged for design review.

HANDOVER TO CHATGPT TECHNICAL LEAD
