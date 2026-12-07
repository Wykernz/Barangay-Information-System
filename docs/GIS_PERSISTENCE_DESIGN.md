# Boundary persistence and evidence: concrete review design

Implementation note (2026-12-07): the approved additive model/migration source
now exists; see GIS_SCHEMA_SOURCE_CHECKPOINT.md for actual source safeguards,
test results and remaining limitations. This document preserves the reviewed
design. No native migration execution or operational validation has occurred.

2026-12-07 (Asia/Manila). **Proposal only; no models/migrations applied or added.**
Baseline c89d62f on feature/geographic-validation. Native runtime remains pending.

## Inspected conventions and implemented scope

HousingLocation has UUID point revisions, separate verification, optional accuracy
and protected supersession. Its services lock HousingUnit before location rows;
the household service locks household/occupancy first. UUID retries compare the
original payload before current-revision staleness. Preserve those contracts.
The GIS app has only 0001_initial; it is gated by DJANGO_ENABLE_GIS.

AuditEvent/record_event insert into the caller's transaction. Existing GIS
post_save signals use request actor/correlation context but do not cover raw SQL
or QuerySet.update. New transition services must explicitly record domain events
with the supplied actor in transaction.atomic, not depend on request context.
StrictModelPermissions checks API capabilities. The role bundler currently grants
GIS view/add/change capabilities broadly: new transition capabilities must not
inherit these prefixes or be auto-assigned to generic administrators.

Implemented now: gis/validation_contracts.py provides frozen approval metadata,
eligibility issues, evidence consistency by replaying the accepted classifier,
and staleness comparisons. It has no Django/native imports, database access,
permission grants, spatial measurements, audit writes or concurrency machinery.
Frozen metadata is not database immutability or proof of boundary approval.

## Proposed model fields

Use explicit UUID/actor/timestamp fields. Do not inherit RecordedByModel because
its actor uses SET_NULL and its updated_at implies mutable historical evidence.
New actor FKs use PROTECT; deactivation preserves accountability. Dates are
timezone-aware server timestamps. No real scope, geometry or policy is seeded.

### BoundaryVersion

Table gis_boundaryversion:

| Fields | Concrete proposed types |
|---|---|
| id | UUIDField(primary_key=True, default=uuid4, editable=False) |
| scope_key, version | CharField(100) each; immutable identity, unique together |
| geometry | MultiPolygonField(srid=4326, dim=2, spatial_index=True) |
| geometry_digest | CharField(64), lowercase SHA256 |
| digest_algorithm | CharField(40), fixed sha256-ewkb-2d-v1 |
| source_reference | TextField, required source citation/internal reference |
| provenance | JSONField with explicit publisher, source version/date, license and staging-review reference schema |
| approval_status | CharField(10), draft/approved/rejected, default draft |
| approval_evidence, rejection_evidence | nullable TextFields with controlled internal references, not private file bytes |
| approved_by, approved_at | nullable PROTECT user FK / DateTimeField |
| decided_by, decided_at | nullable PROTECT user FK / DateTimeField for terminal approval/rejection |
| algorithm_version, metric_policy_version, tolerance_policy_version | CharField(100) each |
| metric_policy | JSONField with explicit adapter, CRS/geodesic, metre units, complete-ring semantics and native acceptance-reference schema |
| tolerance_m | DecimalField(max_digits=40, decimal_places=20), no default |
| created_by, created_at | nonnull PROTECT user FK / auto_now_add DateTimeField |

Payload, provenance, version and policy fields are immutable from creation.
Only draft -> approved or draft -> rejected is permitted; terminal evidence
cannot change. Corrections, including policy upgrades for identical geometry,
require a new version. Deactivation stops active use without erasing approval
history; future approval-revocation semantics require separate review.

Native staging may wrap Polygon as MultiPolygon but must not silently repair
geometry. Require valid, nonempty, finite 2D WGS84 geometry. Compute/verify digest
server-side over ST_AsEWKB(geometry,'XDR') including SRID and stored ring/component
order. It is stored-content identity, not geometric equivalence. No digest-based
automatic deduplication and no promotion of indicative Payahan geometry.

### BoundarySelection

Table gis_boundaryselection: UUID id; scope_key CharField(100, unique=True);
active_boundary nullable FK(BoundaryVersion, PROTECT); revision UUIDField(default=
uuid4); changed_by nonnull PROTECT user FK; changed_at DateTimeField.
Scope is explicitly configured after review, not inferred from a map label.
Only a version in that same scope with complete approved evidence may activate.
Null means no approved active version. Every activation/deactivation generates a
new revision, including deliberate reactivation of the same boundary (ABA).
Applicable policy/tolerance derive from the immutable active version; an approved
policy upgrade requires a newly reviewed version. Runtime support is checked
separately: never replay an unknown algorithm using the current implementation.

### BoundaryActivation (required history companion)

Table gis_boundaryactivation: UUID id; selection FK(PROTECT); previous_boundary
and new_boundary nullable FKs(PROTECT); previous_revision nullable UUID (only
initial selection creation); new_revision UUID; operation_id unique UUID; actor
PROTECT user FK; occurred_at auto_now_add; reason TextField; request_digest
CharField(64). UNIQUE(selection, new_revision). One append-only record for
selection creation/activation/deactivation; it is not another active state source.

### LocationGeographicValidation

Table gis_locationgeographicvalidation:

| Fields | Concrete proposed types |
|---|---|
| id, operation_id | UUID PK / unique UUID, separate from existing location-operation namespace |
| location | nonnull FK(HousingLocation, PROTECT), exact revision |
| selection, selection_revision | FK(BoundarySelection, PROTECT) / UUID snapshot |
| boundary_version | nullable FK(BoundaryVersion, PROTECT) |
| classification, reason | CharField(10) / CharField(40), accepted policy enums |
| accuracy_m, distance_to_boundary_m | nullable Decimal(40,20), finite nonnegative snapshots |
| accuracy_state, measurement_state | CharField(10) each: valid/missing/invalid |
| center_inside | nullable BooleanField, strict interior containment |
| input_issue | JSONField of bounded diagnostic codes, no raw resident payload/NaN |
| algorithm_version, metric_policy_version, tolerance_policy_version | CharField(100) each |
| tolerance_m | Decimal(40,20), finite nonnegative, no default |
| metric_evidence | JSONField with explicit adapter/native versions, metric/CRS policy and geometry digest schema |
| request_digest | CharField(64), canonical request identity SHA256 |
| actor, occurred_at | nonnull PROTECT user FK / auto_now_add DateTimeField |

No updated_at or generic update/delete. Reject numeric values not exactly
representable in Decimal(40,20); never round evidence while retaining the old
classification. Native floats use decimal-string normalization matching policy v1.
This storage precision requires native acceptance. Pure policy remains broader.
Malformed legacy inputs are encoded as null numeric values plus invalid state
and bounded issue codes, never SQL/JSON NaN. Future normalization/replay must
preserve missing versus invalid; the new pure helper checks raw supplied inputs
only and does not implement persistence encoding. With no active boundary,
UNKNOWN still records the explicitly configured attempted algorithm/metric/
tolerance policy. Missing policy configuration fails the command, never invents
a production tolerance. No stored stale Boolean: compare context on read.

## Database constraints, indexes and protection

- BoundaryVersion: UNIQUE(scope_key, version), nonblank identity/source/policy
  fields, digest regex ^[0-9a-f]{64}$, status enum checks. Approved status requires
  evidence/actor/time matching decision actor/time and no rejection evidence;
  draft has no terminal fields; rejected requires decision and rejection evidence
  with null approval fields. Numeric checks explicitly reject NaN/infinities and
  negatives. Geometry typmod plus PostGIS checks enforce SRID/dimension/type,
  nonempty, ST_IsValid and finite WGS84 ranges; digest verified using server SHA256
  over canonical EWKB. Do not rely on a client-provided digest or full_clean alone.
- Selection: unique scope, nonnull revision/actor/time. Cross-row scope and
  approval need a trigger/service check, not an ordinary CHECK. Selection is
  locked before boundary. A transition trigger rejects unapproved/out-of-scope
  versions and unchanged revision; a deferred constraint trigger requires the
  exact matching append-only history entry before commit, including initial row.
- Validation: CHECK the policy's classification/reason pairs. INSIDE only
  INTERIOR_CLEARANCE, OUTSIDE only EXTERIOR_CLEARANCE; UNCERTAIN only ON_BOUNDARY,
  TOUCHES_OR_CROSSES_BOUNDARY or WITHIN_TOLERANCE; UNKNOWN only the accepted
  missing/unapproved/invalid input reasons. Null boundary only permits
  UNKNOWN/MISSING_BOUNDARY. Valid states require finite nonnegative numeric values
  (and Boolean containment); missing/invalid states require null values. Positive
  claims require valid states. SQL comparisons should defend the same
  distance/radius/tolerance invariants as pure replay. All cross-row snapshot
  identities are checked under locks at insert; history is not rechecked against
  the newly active version on later reads, which would invalidate old evidence.
- Immutable-row triggers reject UPDATE/DELETE on activation and validation;
  BoundaryVersion trigger freezes payload and terminal decision. Selection
  deletion is prohibited. PROTECT alone does not prevent direct mutation.
  No new generic mutation admin/viewsets or delete permissions. Migration-owner
  and runtime roles are separate: runtime gets SELECT/INSERT on append-only
  tables and narrowly constrained transition UPDATE, no DELETE or ownership.
  Triggers do not defend against an owner intentionally disabling them; grants
  and privileged operating procedure require separate deployment review.
- Mandatory explicit domain audit inserts use existing AuditEvent. Deferred
  checks require the matching action/target/actor/operation event at commit for
  new protected records/transitions. Existing signals alone do not enforce this.
  Runtime has no audit mutation grant. Native tests must verify bypass rejection.

Indexes: geometry GiST; boundary (scope_key, approval_status, created_at DESC);
selection scope unique; activation (selection, occurred_at DESC, id DESC), unique
operation and selection/revision; validation (location, occurred_at DESC, id DESC),
(selection, selection_revision), (boundary_version, algorithm_version,
metric_policy_version, tolerance_policy_version), unique operation, normal FK
indexes. Avoid redundant duplicates of implicit unique/FK indexes.

## Permissions, locking, idempotency and API

Custom codenames: gis.register_boundaryversion, gis.approve_boundaryversion,
gis.reject_boundaryversion, gis.activate_boundaryselection and
gis.revalidate_location, plus explicit view permissions. Approval and activation
are separate grants, with no automatic role assignment. Check authenticated active
staff and scoped capabilities at service boundaries, including direct callers.
Generic administration or model change permission is insufficient. Capability
owners, actual grants and privileged-account policy remain review decisions.

Lock order for new workflows: selection; boundary versions sorted by UUID;
housing units sorted by UUID; locations; operation/evidence/history. For multiple
selections use UUID order first. Existing location-only writes retain unit ->
location and never acquire selection afterward. Activation/validation are separate
commands, never nested inside an existing household/unit lock transaction.
This avoids lock inversion without changing offline capture or verification.

Within transaction.atomic: authorize, lock, look up operation, compare original
canonical command/actor/scope, check expected selection/location/boundary/policy,
measure/replay, write evidence or selection/history and explicit record_event.
Audit failure rolls everything back. Domain events include IDs and operation
metadata, not coordinate/resident payloads. Matching retry returns original row
before current expectation checks, even if it is now stale; staleness is reported
separately. Changed payload/actor/context with reused UUID returns 409. Compare
canonical fields as well as digest. Cross-scope UUID races use an inner savepoint
and unique constraint; no aborted transaction reuse. Location-operation UUIDs and
offline sync payloads remain unchanged.

Proposed /api/v1/gis/ resources: boundary-versions read/register/approve/reject;
boundary-selections read/activate/deactivate; location-validations read/create.
Commands require operation_id and expected selection revision; validation also
requires exact location/boundary/algorithm/metric/tolerance expectations. Approval
requires draft identity/digest and evidence reference. 201 new, 200 matching retry,
409 conflict, 400 invalid, 403 denied. No generic PATCH/DELETE. Final serializers/
OpenAPI require schema review; reads enforce existing housing/location access.

## Migration and rollback plan

After explicit approval and native runtime acceptance, propose
gis/migrations/0002_boundary_validation_evidence.py depending on GIS 0001,
swappable user and audit 0001. Add the four models, constraints, indexes, trigger
guards and deferred history/audit checks. No HousingLocation modification,
verification rewrite, backfill, scope/geometry/policy seed or permission assignment.
Inspect generated SQL and test forward migration on a disposable synthetic
PostGIS cluster with restricted runtime-role tests. No bims_dev access/export,
extension installation or existing-database migrate command is authorized here.

Reverse only empty new tables in a disposable cluster after review. Guarded
reverse must raise IrreversibleError if protected rows exist. Once populated,
rollback disables new routes/services and retains history/tables/guards. Any
destructive reverse or backup restoration needs separate operator review and
verified backup procedure; never remove guards as a shortcut. Existing workflows
remain available with GIS disabled.

Future affected files: gis/models.py and new migration; boundary/validation
services, serializers/views, config/urls.py, audit integration, capability and
native test modules, deployment privilege instructions and documentation.

## Acceptance matrix

| Requirement | Synthetic coverage now | Native/database tests to implement after approval |
|---|---|---|
| Unapproved activation | missing/draft/rejected/incomplete approval issues | REST/service/raw writes reject activation with no history/state change |
| Version immutability | frozen snapshot only | ORM/bulk/raw update/delete and terminal decision rewrite rejected |
| Evidence consistency | replay existing policy; mismatch rejection | exact storage precision, tagged invalid input, constraints and snapshot trigger |
| Staleness | scope, location, boundary including null, selection ABA, algorithm, metric and tolerance policy/value | current locked projections and historical evidence preserved across changes |
| Missing approved boundary | only consistent UNKNOWN | no indicative fallback; explicit configured attempted policy |
| Idempotency | not implemented/claimed by pure contracts | exact retry one row/event; changed actor/payload/context 409; cross-scope UUID race |
| Authorization | eligibility explicitly grants none | anonymous/inactive/health-only/view-only/generic admin/direct caller denied without capability |
| Auditability | no DB audit claim | correct actor/operation event once; missing event or audit failure rolls back |
| Concurrency | no synthetic concurrency claim | two connections/barriers: activation versus validation serializes, stale token 409, no mixed version or deadlock |
| Native geometry/metrics | not tested | Polygon normalization, MultiPolygon, holes, empty/invalid/SRID/range, metric distance and complete-ring checks |
| Offline regression | no contract change | existing expected revisions and UUID retries work; classification cannot modify verification |

## Review gates and progress

Approve/revise fields, triggers, digest/decimal encoding, invalid-input encoding,
capability assignment, runtime grants and configured scope before schema work.
Metric and production tolerance policies and official boundary sign-off remain
separate approvals. **76.25% (30.5/40), change 0 points**. P7.3/P7.4 persistent
and authoritative acceptance remain pending. Stop for schema review here.

## Executed validation and handoff

New files: backend/gis/validation_contracts.py,
backend/gis/test_validation_contracts.py, this design document. Updated:
ARCHITECTURE.md, DECISIONS.md, IMPLEMENTATION_STATUS.md and
REQUIREMENTS_TRACEABILITY.md. No models, migration files, API, audit infrastructure,
permission assignments or frontend changed. Existing records are untouched.

Commands executed from the repository root (PowerShell):

```powershell
.\scripts\python.cmd -m ruff format backend/gis/validation_contracts.py backend/gis/test_validation_contracts.py
.\scripts\python.cmd -m ruff check backend
$env:DJANGO_ENABLE_GIS='false'
.\scripts\python.cmd scripts/test_backend.py gis/test_validation_contracts.py gis/test_classification.py -q -p no:cacheprovider
.\scripts\python.cmd scripts/test_backend_isolated.py -q
.\scripts\python.cmd -m ruff format --check backend/gis/validation_contracts.py backend/gis/test_validation_contracts.py
.\scripts\python.cmd -m ruff format --check backend
git diff --check
```

Focused: 112 passed (52 new + 60 existing). Full backend: 255 passed, 8 native
GIS skipped, no failed test cases. Runtime 709.19 seconds; tool orchestration
timed out but completed regression output and cluster-stop confirmation were
recovered. The existing isolated runner uses a disposable synthetic database;
existing test migrations may run there, never against bims_dev. Ruff lint and
new-file formatting passed. Full formatting fails on seven pre-existing files,
left unchanged: accounts/health_records.py, accounts/models.py, accounts/roles.py,
accounts/test_access.py, accounts/tests.py, common/tests.py, manage.py. Whitespace
check passed with Windows line-ending notices. No frontend build/browser or
physical-device test rerun; no affected frontend changes.

Next task: review/revise the schema and migration design before any implementation
of models/migrations. Native runtime, official boundary, production metric/tolerance,
capability assignment and deployment privilege acceptance remain pending.
