## Optional modules authorization — Surveys & Utilities + Social Assistance (2027-01-02)

- User explicitly authorized building both optional modules (synthetic-only,
  zero invented legal/eligibility rules):
  - **Surveys & Utilities (`backend/surveys/`, `PRO-009/010`):** dated
    `HouseholdSurveyObservation` records with source provenance, optional
    water/sanitation/electricity/waste fields (blank = Not recorded), optional
    active `surveys`-module `FormDefinition` validation for custom responses
    (arbitrary unvalidated keys rejected), separate `verify` workflow that
    never overwrites answers, `on_delete=PROTECT`, and payload-free audits.
  - **Social Assistance (`backend/assistance/`, `SCOPE-004`):** configurable
    `AssistanceProgram`, `ProgramEnrollment` (unique partial constraint for one
    open enrollment per program+household), and append-only
    `ProgramEnrollmentHistory` with explicit state transitions and required
    reasons for `SUSPENDED`/`EXITED`/`REJECTED`. No hardcoded eligibility rules
    or inferred 4Ps counts. Real-data use remains gated on stakeholder/privacy
    approval.

## Phase G prep — GIS pre-import validator & runbook (2027-01-02)

- Added pure-Python (GDAL-free) pre-import validator
  `scripts/check_gis_datasets.py` matching `manage.py import_boundary` and
  `frontend/src/features/gis/hazards.ts` contracts (bounded 10 MiB, UTF-8
  JSON, EPSG:4326 metadata, no legacy/nested `crs`, HTTPS source/licence URLs,
  closed WGS84 Polygon/MultiPolygon rings, and hazard legend `risk_class`
  integrity).
- Added `docs/GIS_OPERATIONS_RUNBOOK.md` documenting exact operator steps for
  `B06-GIS-01..04` once officially reviewed datasets are supplied. Zero
  official coordinates, tolerances, or hazard polygons were invented.

## Phase H engineering prep authorization (2027-01-02)

- User authorized Phase H Engineering Prep (`B06-OPS-02`, `B06-QA-01`,
  `B06-OPS-04`, `B06-QA-03`) for all remaining in-repo hardening/CI/recovery/
  a11y tasks prior to external rollout approvals.
- Caddy configs (`infra/Caddyfile.example`, `infra/Caddyfile.demo.example`)
  now match `infra/railway/Caddyfile` security headers:
  `X-Content-Type-Options nosniff`, stripped spoofable forwarding headers on
  `@api`, explicit `application/manifest+json` for `/manifest.webmanifest`,
  `application/javascript` for `/sw.js`, and `Cache-Control "no-cache"`.
- Added `.github/workflows/ci.yml` (synthetic CI-only backend/frontend jobs)
  and cleared all 7 pre-existing backend Ruff findings without behavior changes.
- Added `scripts/check_coordinated_recovery.py` verifying coordinated
  full-schema PostgreSQL 16 + private media ZIP backup/restore on disposable
  loopback storage only (production backup encryption, custody, RPO/RTO, and
  off-site drills remain external gates).
- Added automated WCAG 2.2 AA DOM baseline tests (`a11y.phases.test.tsx`),
  `:focus-visible` and `44px` touch-target CSS baselines on Phases B–F views,
  and `docs/ACCESSIBILITY_ACCEPTANCE.md` manual verification checklist (manual
  screen-reader/contrast/device sign-off remains pending).

## Phase F overview analytics, audited exports, and data migration authorization (2027-01-02)

- User authorized proceeding to Phase F (`B06-REP-01`, `B06-SEC-03`,
  `B06-DAT-01/02`, `MIG-001..003`, `IAM-008`, `ANA-001..003`, `PRO-013`).
- Overview and server-audited aggregate export:
  - Added permission-gated `appointments_summary` (`appointments.view_appointment`)
    and `cases_summary` (explicit `Case Officers` / `Case Administrators` group
    membership + `cases.view_complaintcase`; never implied by `is_superuser`).
  - Added `POST /api/v1/reports/summary-export/` returning `Cache-Control: private, no-store`
    formula-neutralized CSV (`text/csv`) and recording a metadata-minimized
    `reports.summary_export` audit event (section names only, zero PII).
  - Updated `Reports.tsx` to use the server-audited POST export with `429`
    handling instead of client-only CSV generation.
- Controlled data migration staging & promotion (`backend/migration_staging/`):
  - Stages resident rows separately from canonical `Resident` records with
    SHA-256 batch checksums, per-row validation (`ERROR`), duplicate candidate
    warnings (`WARNING`, never auto-merged), explicit reviewer decisions
    (`APPROVED_NEW` / `SKIPPED_DUPLICATE` / `REJECTED`), and idempotent atomic
    promotion (`SELECT ... FOR UPDATE`, `on_delete=PROTECT` throughout).
  - Requires `migration_staging.change_importbatch` for review and both
    `migration_staging.change_importbatch` + `profiling.add_resident` for
    promotion. Real-data cutover remains gated on privacy/records approvals.

## Phase E health capture UI authorization (2027-01-02)

- User authorized proceeding to Phase E (`B06-HEA-01/02`, `PRO-011`) after
  Phase D.
- Added strictly minimized `/api/v1/health/subjects/?q=...` endpoint protected
  by `HealthAccessPermission` (`Health Workers`, `Healthcare Administrators`,
  `Health Administrators`). Requires 2–100 character search, filters to active
  non-archived residents, caps responses at 15 rows (`truncated` flag), and
  returns only `id`, `reference`, `given_name`, `middle_name`, `family_name`,
  `suffix`, `birth_date`, and `sex`. Health-only accounts remain blocked (`403`)
  from `/api/v1/residents/` and all non-health endpoints.
- Preserved append-only `HealthAssessment` history (no `PATCH`/`PUT`/`DELETE`),
  unchanged empty audit metadata (`{}`), and zero offline storage of health
  records. Flipped `capture_available` to `True` in `/api/v1/health/workspace/`.
- No schema migration required (`accounts/0002_healthassessment` already exists).
  Operational privacy, retention, and clinical workflow approvals remain
  external gates before real-data use.

## Phase D ready engineering bundle authorization (2027-01-02)

- User authorized the Phase D ready engineering bundle:
  - **B06-OFF-02** (HTTP `429` / `Retry-After` cooldown UX): parse only positive
    base-10 integer `Retry-After` seconds (clamped to `3600s`; reject zero,
    negative, float, HTTP-date, or malformed values). Never auto-submit login,
    auto-upload, or auto-retry when a countdown reaches zero. Preserve input
    drafts and encrypted offline queues across `429` responses at readiness,
    CSRF/session, and upload stages; clear countdowns on workspace lock, tab
    hide, offline event, expiry, unmount, or session lifecycle change.
  - **B06-SEC-01** (auth audit events): emit sanitized `accounts.login_succeeded`,
    `accounts.login_failed`, and `accounts.logout` events registered in
    `EVENT_CATALOG` (`category="sessions"`, `security_event=True`). Never store
    passwords, raw unknown usernames, CSRF tokens, session IDs, or health notes.
    Rate-limited (`429`/`503`) and malformed (`400`) login attempts emit zero
    audit rows to preserve DoS resistance. `accounts.login_succeeded` runs
    inside the login transaction so rollback prevents false success events.
  - **B06-OPS-01** (standalone `--schema` Redis runner): `scripts/test_backend_native.py`
    ensures standalone `--schema` mode uses an isolated non-`6379` Redis URL
    (starting/stopping `DisposableRedis` when `redis-server` is available, or
    failing closed when missing). `security.E901`, `E902`, and `E903` remain
    fully enforced; credentials are never logged.

## Phase C restricted complaints and cases authorization (2026-12-29)

- User authorized proceeding to Phase C (`CAS-001..006`) after Phase B.
- Explicit confidentiality access (`CAS-005`, `IAM-004`): `CaseAccessPermission`
  requires an active authenticated account belonging explicitly to the
  `Case Officers` or `Case Administrators` group, in addition to model
  permissions. Generic administration, `is_staff`, and `is_superuser` do NOT
  grant case access implicitly. `HealthWorkerIsolationMiddleware` continues
  blocking health-only accounts.
- Configurable categories and non-invented procedure (`CAS-001`, `CAS-006`):
  authorized case staff configure `CaseCategory` records; no legal deadlines,
  mediation steps, jurisdiction rules, or automatic retention deletion are
  invented.
- Case states (`CAS-003`): `REGISTERED`, `ASSIGNED`, `IN_REVIEW`, `RESOLVED`,
  `WITHDRAWN`, `REFERRED`, `CLOSED`. Terminal `CLOSED` cannot transition.
  `RESOLVED`, `WITHDRAWN`, `REFERRED`, and `CLOSED` require a disposition/reason
  note. All state changes, assignments, notes, and attachments append to
  immutable `CaseActivity` (`on_delete=PROTECT`).
- Private evidence attachments (`CAS-004`): stored under `PRIVATE_MEDIA_ROOT`
  with random UUID filenames (never public static), validated for size
  (<= 10 MiB) and safe allowlisted extensions (`.pdf`, `.png`, `.jpg`, `.jpeg`,
  `.txt`), served only via authenticated `CaseAccessPermission` download with
  `Cache-Control: private, no-store`, and audited without leaking party names
  or incident summaries.

## Phase B staff appointments authorization (2026-12-29)

- User authorized starting Phase B (`APT-001..006`), reconciled onto `origin/Main`.
- Staff-only module (`StrictModelPermissions` plus `HealthWorkerIsolationMiddleware`):
  no public booking, anonymous access, payment processing, or resident portal.
- No invented barangay service catalog, fees, or default operating hours:
  authorized staff configure `AppointmentService`, `ServiceOperatingHour`, and
  `ServiceClosure`. If a service has active operating-hour rows, scheduled and
  rescheduled slots must fall within one active window for that local weekday;
  if none are configured yet, scheduling is still allowed so no unapproved
  schedule is assumed.
- Transactional conflict prevention locks the `AppointmentService` row with
  `select_for_update()` before checking overlapping `SCHEDULED`/`APPROVED`
  appointments against `capacity_per_slot` (HTTP 409 on conflict/closure).
- Status workflow: `SCHEDULED` -> `APPROVED`, `REJECTED`, `CANCELLED`,
  `COMPLETED`, or `NO_SHOW`; `APPROVED` -> `COMPLETED`, `CANCELLED`, or
  `NO_SHOW`. Terminal states cannot transition. `REJECTED` and `CANCELLED`
  require a reason. Rescheduling is allowed only for `SCHEDULED`/`APPROVED`.
- All references use `on_delete=PROTECT`; `AppointmentStatusHistory` is
  append-only and records previous/new status, schedule timestamps, actor,
  and reason. Audit events omit personal/visitor names and purpose text.

## Offline remediation integration preparation (2026-12-11)

The owner authorizes checkpointing the remaining eleven-file remediation under
`C:\Users\ASUS\BIMS-Backups`, fresh frontend and disposable native regression,
reviewed commits, isolated integration/rehearsal, a normal fork push and a new
pull request targeting official uppercase `Main`. Stop before merging the PR.
This supersedes the earlier no-commit/no-publication restriction for this
increment only. Preserve both recovery stashes, all historical branches and the
Debian reference mirror. Keep `renz` separate; do not apply recovery stashes.
No operational migrations, database/service changes, force push or redesign.

## Offline diagnosis maintenance (2026-12-10)

User authorizes unattended diagnosis and reversible corrections within existing
offline/GIS scope, with no commits, pushes, publication, service restarts,
operational migrations or operator browser-storage removal. Preserve existing
cryptography, owner reconciliation, authorization, history and explicit sync.
Separate metadata checking, confirmed absence and storage errors; retry metadata
without creating or decrypting a copy. Superseded responses cannot replace newer
metadata. Field App status uses the existing workspace readiness probe and lives
inside its menu, retaining direct-entry production shell registration.

Unresolved: the historical zero-record inspection and 3–37 second readiness
durations have no captured causal trace. Do not assume network loss deleted
storage or that browser duration equals backend processing time. Origin/build
differences and physical-device behavior need operator-environment evidence;
official boundary, tolerance and production decisions remain unchanged. Evidence:
[OFFLINE_DIAGNOSIS_2026-12-10.md](OFFLINE_DIAGNOSIS_2026-12-10.md).

## Accelerated frontend continuation (2026-12-09)

2026-12-10 consolidation: use the Windows checkout and Windows Git as primary;
WSL provides its existing native Python/GIS environment against the same files.
The Linux committed HEAD is already ancestral, so preserve/fast-forward instead
of replaying old features. Back up local-only helpers; replace obsolete absolute
checkout/database lifecycle behavior with explicit reviewed configuration.
Publish only the reviewed feature branch to the user's named fork and prepare
a draft PR to official uppercase Main; no Main merge or force push. Recalculate
the existing tracker rows as 31/40 (77.5%), correcting the historical 31.5/40
headline without awarding new acceptance. Source report/workflow documents
supersede stale runtime assumptions; physical/operational approvals remain open.

2026-12-10 audit frontend: clear cached rows on failed feed refresh and cancel
obsolete reads. Link only valid UUID targets for existing resident, household,
family and housing routes; health, cases and unknown targets remain identifiers.
Links neither grant access nor request private metadata. Preserve the protected
read-only audit projection, permissions, filters and reporting/export contracts.

2026-12-10 housing detail editing: expose the existing protected PATCH fields
label, house_number, address_text and property_type. Preserve unknown property
values unless staff explicitly selects an existing supported choice. Submit only
changed fields; keep identity, status, occupants and location revisions separate.
No schema, endpoint or permission change. Existing metadata PATCH has no revision
token: same-field concurrent updates remain last-write-wins, not conflict-proof.

Deadline frontend refinement: reuse existing registry APIs, property-type choices,
family ownership/effective dates and explicit offline synchronization. Add refresh,
retry and cancellation guards; do not replace server records with samples or
report failed reads as empty results. Staff settings describe the approved PIN,
device-lock and seven-day-copy policy. No new domain assumptions, endpoint,
backend migration, production deployment or official geographic approval.

User authorizes related security, registry/GIS and mobile integration batches
on the existing system under the deadline. `Main` at `bfa263b` is the official
baseline; local review work stays on `feature/offline-security-finalization`.
No push, merge, deployment or production migrations are authorized.

Session identity changes evict private query data and remount the workspace.
Shared API cancellation also stops direct in-flight requests on session signals
or confirmed identity changes; screen abort signals continue to work. This
prevents a late CSRF response from initiating a write in an obsolete workspace.
Opaque local/cross-tab signals trigger revalidation and offline locking, never
grant access. Restricted storage can prevent cross-tab signals, so visibility
and periodic vault/session checks remain. Server authorization remains decisive.
Manual sign-out/removal warns before encrypted queue loss. Existing mandatory
expiry, owner reconciliation and failed-PIN erasure policies are preserved.
Cancelled preparation/session reads may not commit copies or reconcile stale
owners. Expired views use conditional vault expiry, never unconditional deletion
of a potentially newer copy.

Reuse existing server housing search/status filters, protected occupancy and
map reads, and the mobile property query parameter. Mobile 409 review compares
points without writes; explicit discard/reload clears the draft before a new
capture. It does not rebase or overwrite a queued operation. The overview's
`mapped_units` counts recorded current-location rows for active units and can
include rejected/unverified records; label it recorded coverage, not usable
mapped/verified coverage. Missing household links do not prove physical vacancy.

No unresolved business rule, GIS geometry, tolerance, domain field or offline
projection was invented. Completion credit stays unchanged pending remaining
acceptance gates. Evidence: IMPLEMENTATION_STATUS.md current handoff.

## GIS interface finalization (2026-12-08)

User authorizes frontend-only GIS and mobile PWA improvements on
feature/gis-interface-finalization, based on clean commit 48f998d which includes
the offline geographic map. No backend/schema/native runtime changes, merge or
push are authorized. OpenStreetMap is the only online basemap; legacy provider
configuration remains a backend wire contract but alternative rendering is removed.
Public tiles are never prepared or cached offline. Indicative boundary provenance,
encrypted queue, PIN/expiry/lock policy, operation UUIDs and expected revisions remain.
Authoritative validation and recorded-by metadata are unavailable in the current
location API: display unavailable, never infer a geographic decision. Household-head
search and offline property-to-household links remain unavailable without authorized
source fields; do not enrich the encrypted snapshot with inferred relationships.
Physical Android/iOS and authoritative native GIS acceptance remain separate gates.

# Requirements and Architecture Decision Register

## GIS recorded breakdown snapshot (2026-12-10)

The protected registry breakdown uses a PostgreSQL repeatable-read, read-only
transaction when it owns the request transaction. Its recorded property,
household, family and resident labels then come from one database snapshot and
the response reports `snapshot_consistent: true`. If called inside an existing
transaction, it preserves the caller's isolation and reports `false` because
this service cannot strengthen an already started transaction. This is a
recorded-label consistency guarantee, not an official boundary, geofence or
atomic snapshot of separately requested dashboard endpoints.


## Portable isolated recovery acceptance (2026-12-10)

The synthetic database recovery utility now locates PostgreSQL executables
for Windows or Unix and stores its disposable artifacts under the host's
temporary directory. The isolated test helper shares this executable lookup.
PostgreSQL listens on loopback with Unix socket creation disabled for the
test cluster. This permits the existing PostGIS backup/restore check to run
unaltered on the approved Debian test environment. It does not configure a
production backup destination, encryption, retention, custodian or recovery
objective, and it does not authorize restoration of operational data.


## Synthetic media restore hardening (2026-12-09)

The existing synthetic private-media recovery check now requires an absent
destination and an existing parent directory. It validates archive names,
duplicates, file/directory collisions, special entries and CRC before
extracting to a sibling temporary directory, then publishes the completed
directory with a rename. This is a local acceptance utility, not a production
backup policy or authorization to restore operational media. Backup encryption,
retention, custody and coordinated database/media recovery remain open.


## Family overview count (2026-12-09)

The existing overview may report the count of active Family records whose
Household is active. A staff account without `households.view_family` receives
`null` for this field, while existing registry overview permissions remain
required. The count is a live database query and is not a count of distinct
households or a statement about family relationships. Older backend responses
remain supported by the frontend. No 4Ps or other program count is inferred.


2026-12-07 infrastructure inspection only: user requires explicit approval before
native archive extraction/execution, installation, machine changes or new runtime
startup. Static inspection identifies an incomplete core dependency closure and
conflicting DLLs in the downloaded Windows bundle; do not execute it standalone.
Prepare metadata tools and a no-execution staged plan; retain Smart App Control
and download markings. Recommend a separately approved Debian 13 development
VM/host with authenticated package resolution; no host/provisioning authorization
is inferred. Migration SQL hardening, actor binding, runtime privileges and native
acceptance remain gates. See GIS_NATIVE_ENVIRONMENT.md for source review findings.

2026-12-07 approved GIS schema source checkpoint: implement the four reviewed
models and additive migration/trigger source, without applying them to any
existing database. Preserve HousingLocation and offline contracts. Use finite
numeric bounds plus explicit nullable branches; cross-row/history/audit checks
belong in PostgreSQL triggers. Native generation/state comparison and execution
require the unavailable GDAL/GEOS/PostGIS runtime; report blocked checks plainly.
No permission assignments, real geometry, tolerance defaults or runtime grants.

2026-12-07 boundary persistence preparation authorized: prepare concrete schema,
constraints, permission and migration/rollback design for review; no model or
migration changes yet. Implement pure approval eligibility, evidence consistency
and staleness contracts only. Reuse the accepted classifier. Eligibility metadata
is not authorization or proof of geometry validity. Include selection revision,
scope, algorithm, metric and tolerance policies in validation context; UNKNOWN
does not become authoritative merely because its context is current. Preserve
existing location/offline contracts. Database enforcement, audit/concurrency and
native acceptance remain pending explicit schema approval.

2026-12-07 approved P7.3 application-only checkpoint: implement a pure decision
policy, separate from spatial measurement. Require an explicit nonnegative metric
tolerance argument (no production default); expand the uncertain band only.
Missing/unapproved inputs and invalid legacy measurements cannot yield geographic
claims. No API/model/offline contract changes, native installation or migrations.
Production metric/tolerance policy and authoritative spatial adapter remain pending.

2026-12-07 P7.3/P7.4 proposal remains pending: see GIS_VALIDATION_PROPOSAL.md
for additive boundary/evidence models, API contracts, metric semantics and isolated
runtime operations. No authoritative boundary or metric policy is inferred.
No schema, system library, security setting or existing database change authorized
by this audit. Review the concrete proposal before those implementation steps.

2026-12-07 offline geographic map milestone:
reuse the existing public, indicative Payahan boundary
and Leaflet geographic renderer for the unlocked
offline house-location form.

The geographic module loads on explicit request.
The coordinate-grid preview remains available during
loading and geographic resource failures.

Use the existing build-time public-shell allowlist.
Do not cache external map-provider tiles, private
API responses, resident records or protected
housing-location responses in the service worker.

Manual map selection is an unverified staff draft.
Clear previous device accuracy and source, invalidate
pending GPS callbacks and require explicit staff
review and PIN-protected queueing.

Do not infer official barangay membership, survey
accuracy, legal jurisdiction or physical house
verification from the indicative boundary.

Preserve the approved seven-day encrypted offline
policy, session locking, expected revision, operation
UUID and explicit synchronization rules.

This records implementation within the existing
offline-first GIS scope. It does not approve new
datasets, accuracy thresholds, background uploads,
production deployment or stakeholder acceptance.

OPN-008, OPN-009 and OPN-021 remain unresolved.
Physical-device, managed screen-lock and native
PostGIS acceptance remain outstanding.


2026-12-06 offline PIN concurrency decision: reserve each unlock attempt in
the encrypted copy's IndexedDB read/write transaction before PBKDF2 work.
The fifth failed attempt erases the copy; a sixth simultaneous reservation
cannot start decryption. A correct PIN resets the counter only if the same
encrypted copy still exists. Expiry, sign-out and owner reconciliation remain
terminal for an in-progress unlock. This is a local misuse limit, not a claim
that an eight-digit PIN resists offline extraction attacks on a lost device.

2026-12-06 offline correction revision decision: an authorized staff offline
copy may include only current location revision UUIDs for prepared housing
units, under the same seven-day encrypted app-PIN policy. No current database
coordinates or verification details are added. A missing or inaccessible
revision read is labeled unavailable and never guessed; a unit without a
known revision queues with `expected_location: null` and may receive 409.
Duplicate current revisions for one unit are treated as ambiguous and omitted.
The server remains authoritative when an offline correction is uploaded.

2026-12-05 offline device-position decision: staff may request one high-accuracy
browser geolocation reading while an encrypted offline copy is unlocked.
Treat it only as an unverified draft, show the browser-reported accuracy and
require the staff member to select the physical housing unit, review the
coordinates/source and explicitly queue with the app PIN. Denial, timeout,
invalid values, backgrounding and stale callbacks must not create a command.
If staff change either coordinate, label the collection method as manual and
clear GPS accuracy; do not invent an acceptable survey threshold.

2026-12-05 bounded foreground retry decision: an explicit staff action may
start at most three attempts for one queued house-location operation while
the sync screen stays visible and PIN-unlocked. Retry only transport failures
or primary-database unavailability with short fixed delays; retain the same
operation UUID and expected revision. Stop immediately on 401/403, 409,
expiry, owner change, sign-out, page hide or route change. Never persist the
PIN, run a service-worker retry, or upload after a background transition.

2026-12-05 sync-center decision: queued house locations upload only after an
explicit staff action, a successful primary-database readiness check, and
same-owner session revalidation. Process commands in stored order; stop on the
first network, permission or revision error. A 409 retains the original
operation UUID and encrypted point, reads the protected current revision for
comparison, and permits staff to discard the queued point or return to GIS
for a new capture. No automatic rebase, overwrite or background upload is
assumed. A failed readiness probe leaves the encrypted queue untouched.

2026-12-05 offline location queue implementation: keep queued coordinates in
the same encrypted seven-day staff snapshot, with minimal housing-unit
references, operation UUID and expected revision. Require the app PIN to
collect and review, revalidate staff access before manual upload, remove only
confirmed uploads, and keep conflicts queued. Do not overwrite a copy with
pending operations. Offline typed coordinates are unverified and lack a map
preview; no automatic retry or merge decision is assumed.

2026-12-05 offline location queue policy approved by the user: queued housing
coordinates and housing-unit IDs may use the same encrypted, app-PIN-protected
seven-day offline storage policy as resident and household copies. Expiry must
purge the data; sign-out and access revocation at reconnection must also clear
it. This authorizes implementation of the queue but does not approve an
official boundary, survey accuracy threshold, or physical-device acceptance.

2026-12-05 isolated backend validation: when the configured development role
lacks `CREATEDB`, use a fresh ignored loopback-only PostgreSQL test cluster with
a random temporary password and database. Run synthetic pytest data there,
stop the server after tests, and leave the ignored cluster artifacts for
inspection; do not alter or delete the configured development database. This
does not satisfy native PostGIS or production acceptance.

2026-12-05 private LAN ingress scaffold: use a parameterized Caddy 2 example
for one browser-trusted HTTPS origin, explicit private-interface binding,
manual certificate/key paths, a loopback-only Django upstream, and a built
frontend/staticfiles root. Disable automatic certificate management and HTTP
redirect listener in this template so no public or wildcard listener is
introduced by default. This is not deployment approval: the actual LAN host,
interface, certificate, service account, WSGI process and firewall remain
operator decisions. Never commit certificates or keys.

2026-12-05 offline location queue baseline at approval: only the validated
command builder and protected upload helper existed. The implementation entry
above records the subsequent manual queue and collection work.
The helper preserves one operation UUID and expected revision so 409 conflicts
can be reviewed without silent overwrite.

2026-12-05 offline phone expiry hardening: keep the approved seven-day maximum
and purge an expired copy immediately when the app becomes visible, including
after a long background interval. An in-progress PIN unlock must recheck
expiry after decryption and must not reveal data if the app was backgrounded.
This changes no retention period or offline write policy.

2026-12-05 mobile access: the PWA reports whether its current origin is
browser-trusted HTTPS, development localhost, or untrusted. This is a client
diagnostic only; it does not establish private-LAN isolation or certificate
provisioning. Offline personal-record preparation requires a secure browser
context and Web Crypto. Full-screen map, login, and staff workspace must honor
phone safe-area insets. No HTTPS address or official network configuration is
assumed while the user cannot provide one.

2026-12-04 GIS dashboard continuation: property purok is an optional
staff-recorded text field on the physical housing unit, separate from household
and resident purok. Existing units remain unassigned until staff records it;
do not infer a property purok from household links or coordinates. Dashboard
breakdowns count raw recorded labels under explicit registry read permissions,
with blank values shown as Not recorded. These are administrative record counts,
not official polygon-based jurisdiction or a cross-query database snapshot.
Official area, perimeter and geofence counts stay unavailable without reviewed
boundary data and the spatial validation workflow.

2026-12-04 synchronization prerequisite: use a client-generated UUID as the
direct housing-location revision ID for a queued command. Identical retries by
the original actor return that revision; changed content or ownership produces
HTTP 409. Preserve the existing expected-revision check for new commands and
the full location history. This adds no automatic upload or conflict winner.
See `GIS_OPERATION_ID.md`.

2026-12-04 device and offline-policy update: the user requires both iPhone and
Android acceptance. Offline resident/household data may remain on an authorized
staff phone for at most seven days; clear it on expiry and apply staff revocation
at the next connection. Staff must use a phone screen lock and an app PIN. The
PWA enforces the PIN but cannot verify the operating-system screen lock, which
requires device management. Staff explicitly prepare a limited encrypted,
read-only list. The approved boundary file and HTTPS LAN host are not available
yet. See `OFFLINE_RECORDS.md`.

2026-12-04 GIS loading continuation: load the two GIS routes on demand so the
initial staff workspace does not parse their map modules before navigation.
Keep the PWA's existing public-shell precache behavior and its prohibition on
runtime caching protected API responses or map tiles. This is a client loading
change, not offline resident storage or physical-device acceptance.

2026-12-04 verification-conflict continuation: a stale location verification
must read the protected current revision and show it beside the attempted
revision ID. Do not automatically verify a newer revision or choose among
multiple current revisions. Explicit refresh is required before retrying.

2026-12-04 conflict-review continuation: on a housing-location 409, preserve
the proposed point and read the current revision through the protected filtered
API. Show a comparison or unavailable/multiple-revision state; never choose a
winner or retry automatically. Staff explicitly discard and refresh before a
new correction. This is online review, not offline synchronization or merge.

2026-12-03 Phase 7 continuation: one-time browser GPS requests for property
drafts and view-only positioning handle permission denial, timeout, invalid
values, stale callbacks and synchronous browser exceptions without saving a
point or blocking manual entry. No accuracy threshold or official boundary
decision is inferred from these browser outcomes.

2026-12-03 GIS validation continuation: direct housing-location writes must
reject non-finite WGS84 longitude/latitude as well as out-of-range values.
The household route already checks finiteness. This is numeric input hardening,
not a survey-accuracy or official-boundary decision.

2026-12-03 deployment continuation: user requested completion of the remaining
work. Add a static private HTTPS LAN preflight and opt-in forwarded-HTTPS trust
without selecting a host, certificate, backup policy or public ingress. The
proxy must strip client-supplied `X-Forwarded-Proto` before setting it. Android
Chrome is the available physical-device target; iOS Safari remains pending.
The preflight is not production approval or a completed rollout.

2026-12-02 user clarification: geotagging means staff locate the physical
house and mark its chosen point, either by map click/drag or by entering known
WGS84 latitude and longitude. The coordinates are stored on the housing unit's
location revision, not on a resident or household. A browser device position
is only a proposal with reported accuracy; it must not be labeled as a staff
map selection. Typed coordinates require preview before explicit unverified
save. This clarification does not supply official accuracy or boundary review.

2026-12-02 continuation: provide a read-only, authenticated primary-database
readiness endpoint for staff connection status. It returns only ready/unavailable,
does not expose database details or resident data, and is not a sync or offline
authorization contract. A denied request still proves API reachability but not
database readiness. Native deployment behavior remains to be verified.

2026-12-02 Phase 7 continuation: show the browser-reported GPS accuracy as a
visual circle around the unsaved property draft. Clear the circle and GPS
provenance when staff choose or drag a manual point. This is an estimate for
review, not an acceptance threshold or jurisdiction determination.

2026-12-02 Phase 7: the user's instruction authorizes continuing the phased
implementation. A one-time browser position may populate a reviewable property
editor draft with reported accuracy. It never autosaves or claims survey
accuracy or official boundary membership. Accuracy thresholds and offline device
policy remain open; server permissions and revision checks still apply.

Statuses: `Confirmed` records supplied constraints; `Proposed` needs approval;
`Open` has no selected outcome. A proposal is not an approved requirement.

## Confirmed constraints

2026-11-30 Phase 6 continuation: finish two-way navigation using authorized
family and effective-dated resident membership records. Link a selected family
to its household map and support a family deep link from the property map.
Resident profiles may link only current household memberships to the household
map; historical memberships remain labeled history and do not imply a present
location. Local sample residents never receive database map links. A map link
does not assert that a property point has been recorded or verified.

2026-11-30 Phase 6 continuation: show each selected property's protected
housing-location revisions with provenance and explicit current/superseded
labels. Read history from the existing paginated API filtered by housing unit;
never treat an older point as a current marker or substitute sample records on
denial. Reload history after a correction or verification. Saved metadata is
descriptive, not proof of official boundary or survey accuracy.

2026-11-30 Phase 6: user's next instruction authorizes property-level location
capture and verification in the staff registry/map workflow. Use manual map
selection, source and optional accuracy, current revision as the expected token,
and explicit permission checks. Keep physical properties selectable without
households. Saved points remain unverified until separately verified; do not
infer boundary jurisdiction or treat browser GPS display as capture. Correction
requires both GIS add and change permissions, matching the existing household
map path. Offline capture remains out of scope pending policy and sync design.

2026-11-30 Phase 5 continuation: require `expected_location` (current revision
UUID or null) for direct housing-location writes. Compare it under the same
housing-unit transaction lock used by corrections and verification. A stale
expectation returns 409 without creating a revision. The household map route
already supplies this token; keep its behavior. Existing clients of the direct
endpoint must reload the current revision and send the token.

2026-11-30 Phase 5 continuation: show the protected property-location database
aggregate as a separate staff dashboard section. Keep the paginated loaded-view
counts and their source clear. A denied or failed aggregate read is unavailable,
not zero; it does not erase independently loaded directory records. Do not
combine the aggregate's SQL statement snapshot with separately loaded family or
household records into a claimed cross-domain snapshot.

2026-11-30 Phase 5 continuation: provide a protected database aggregate for
physical-property and current-location coverage. Use one SQL statement so its
counts share one PostgreSQL statement snapshot. Require both housing-unit and
location read permissions. Count one property once; multiple current revisions
remain a review category. Do not label this a snapshot of the separate browser
household/family reads, or infer vacancy, boundary status, or jurisdiction.

2026-11-30 Phase 5 continuation: direct housing-location creation must follow
the same active-property rule as household map capture. If existing data has
multiple current revisions for one property, reject a new correction with a
conflict instead of choosing a revision arbitrarily. Preserve all existing
revisions for review; do not infer which one is authoritative.

2026-11-30 Phase 5 continuation: keep location verification consistent with
correction history by serializing verification and correction for the same
housing unit. Reject verification of superseded or non-unverified revisions;
preserve source coordinates and revision history. This hardening does not approve
official geographic data or complete native GIS acceptance.

2026-11-30 Phase 5: user authorized the next phase. Add a permission-protected, paginated current housing-location read contract and use it for property markers. Keep revision history on the existing endpoint. No official boundary, geofence or production spatial acceptance is inferred.

2026-11-30 Phase 4: user authorized the next phase. Add a physical-property
explorer at `/gis/properties` using existing HousingUnit, household map and
paginated location-revision reads. Preserve `/gis` household navigation/saves.
Include properties with no linked household without inferring physical vacancy.
Use distinct property/household IDs for summaries; unavailable GIS or denied/
failed reads remain unknown, not zero. Add visual clustering, optional outside-
area shading and fullscreen/fit controls. Boundary shading is indicative visual
context, never geofence classification. Purok, hazards, official/calculated area
and uncertainty counts stay unavailable without sources. Family/member/resident
detail reads retain their separate API permissions. No new schemas, dependencies,
offline datasets, coordinate capture or sync behavior. Phase 5 remains necessary
for dedicated scalable GIS contracts and native spatial acceptance.
An explicit one-shot "Show my position" action may center the view and display
browser-estimated accuracy; it must not save coordinates, watch position or
classify a resident/property. Permission failures leave manual browsing available.

2026-11-30 Phase 3: the user authorized the next phase after the Phase 2 handoff.
Proceed with independent responsive navigation, registry/form/table usability,
touch-friendly GIS controls and an online field workspace using existing
permission-protected overview aggregates. Keep the visual system and desktop
workflows. Official boundary review stays pending and is not waived by UI work.
Field shortcuts expose only existing routes; GPS, offline collection and sync
remain explicitly unavailable. Do not create fake queue counts, offline records,
new survey fields, schema migrations or synchronization behavior in this phase.

2026-11-29 Phase 2: user authorized the next phase after inspection. Implement
the installable application shell, offline fallback, conservative update handling
and versioned boundary metadata using the existing frontend and browser APIs.
Use an explicit build-time cache allowlist; never cache API/session/photo/private
responses, resident records, map-provider requests or printable documents. No
IndexedDB personal-data store, offline sign-in or sync queue is introduced here.
Do not force worker activation or reload open tabs; new versions wait for all
BIMS tabs to close. Cache cleanup is limited to this application's shell caches
and never touches future offline stores. Serve from the origin root over trusted
HTTPS (localhost development exception). Official boundary verification and
offline access/data-loss policy remain unresolved. No new database migration.

2026-11-29 master prompt: upgrade the existing application toward a single
staff-only offline-first PWA with GIS, physical-property geotagging, trusted
HTTPS LAN operation and synchronization to the same central PostgreSQL/PostGIS
database. This supersedes the 2026-11-20 online-only/optional-offline target.
Start with Phase 1 inspection and detailed planning only. No new framework,
offline storage, database migration or production deployment is authorized by
the Phase 1 handoff. Reuse HousingUnit as the physical property unless later
inspection proves a concrete mismatch. Verified official boundaries must be
supplied/reviewed; the existing indicative boundary remains unverified.

2026-11-29 working agreement: always report and update a documented completion
percentage with a stable denominator, evidence and remaining blockers; commit
reviewed working increments and run the available checks. The offline/GIS
upgrade tracker uses 40 equally weighted checkpoints with 0/0.5/1 credit.
This is implementation progress, not production acceptance or time remaining.

Open upgrade decisions: offline record allowlist and per-device download scope;
offline access expiry/unlock/revocation and device-loss response; local-data
encryption/key custody and logout behavior when unsynchronized changes exist;
record version/conflict review policy; GPS accuracy and boundary tolerance
thresholds; boundary source/verification owner/version lifecycle; licensed
offline map datasets; supported mobile/browser matrix; deployment host,
certificate trust distribution, backup/restore objectives and acceptance owners.
Do not invent values while implementing future phases.

2026-11-22 user requested a phased professional UI/UX makeover. Use the supplied
teal design tokens and reorganize only implemented navigation. Dashboard numbers
must come from authoritative database records; omit unavailable family, 4Ps,
and audit summaries rather than deriving them from session fixtures. Do not add
Relief Operations. Keep the existing stack and routes, and do not push changes
automatically.

2026-11-22 GIS interface increment: search may use existing household and housing
unit references, labels, and house numbers; household-status filters use the stored
active flag. Vacant housing units are absent from the household map directory.
No purok field exists in the database map directory, so
the map must disclose that limitation instead of inferring a purok from names or
approximate positions. Coverage counts represent distinct linked housing units.

2026-11-22 Household Registry UI increment: use the authorized paginated database
map endpoint as the household list source; never merge it with session fixtures.
Only total households and mapped units on the current page are known from that
contract. Active counts, occupancy/member totals, family counts, head, and purok
stay unavailable until an authorized registry API provides them. Search and
filters apply to the loaded server page and disclose that scope.

2026-11-21 user supplied baranggay_admin for the barangay account and Health Center
Admin for the healthcare account name. Use health_center_admin as the compatible
sign-in username and Health Center Admin as its display name. These names do not
authorize a default password, an automatic promotion of a different existing
account, or posting passwords in chat. Account creation must use the local hidden
password prompt and the already approved barangay_admin/healthcare_admin bundles.
The optional --display-name flag sets the account label using Django's existing
first_name field; it does not infer a resident surname. Session responses expose
display_name, falling back to the unchanged username for accounts without a label.

2026-11-21 user supplied the Modern BIMS Person Profile Form image as a layout
reference. Apply a full-page, spacious navy/blue person form with a photo sidebar and
Personal Information, Other Information, Residency Information and Record Status
cards, plus existing assignment controls. Keep current validation, optional
fields, unknown values, generated IDs/registration date and calculated age.
The reference's sample ID/default nationality/required marks are illustrative;
do not infer data or change the approved field contract from image text. Retain
Back/Cancel navigation and provide responsive stacking on small screens. This
full-page correction supersedes the earlier resident modal presentation.

2026-11-21 schema inspection for resident profiling found legacy PostgreSQL
columns absent from migration 0001: nullable residency_classification varchar(20),
is_active boolean NOT NULL, and nullable archived_at timestamp. Preserve these
columns and all values; retain nullable classification for old unknown entries.
Register compatible legacy columns in migration state only after exact metadata
checks; add them normally on fresh databases. Keep is_active/archived_at private
compatibility fields, never infer or rewrite their existing meanings from the new
record-status/archive controls. The migration refuses incompatible definitions
and does not support destructive reversal. No fake migration or data rewrite.
The inspected legacy check constraints require RESIDENT/NON_RESIDENT (or NULL)
and UNVERIFIED/PENDING/VERIFIED/NEEDS_REVIEW stored codes. Preserve those codes;
the serializer exposes readable classification labels and lowercase verification
codes for the existing API. Not recorded classification maps to NULL. Do not
rewrite any stored classifications or verification facts.

2026-11-21 user approved resident profiling fields: generated person ID, first/
middle/last name, suffix, birthdate/calculated age, sex, civil status, nationality,
place of birth, contact number, optional email, residency classification and
status, generated registration date, photo, and record status. Keep immutable
IDs/created_at and derive age, never maintain an age column. New demographic
fields default blank/Not recorded for existing records; no nationality,
registration date, death fact or residency status is inferred. Reuse the existing
classification/civil-status wording; residency choices cover Permanent resident,
Renter, Boarder, Other and Not recorded; record status covers Active, Moved out,
Deceased and Not recorded. These are descriptive entries, not legal findings.
New resident saves in the workspace must persist through the authorized API;
legacy local fixtures retain their IDs and remain explicitly distinguished.
Typed base fields use a system base profile contract only when no custom active
contract is selected; no existing contracts/extension values are overwritten.
Photo policy for this increment: optional JPEG/PNG, at most 5 MiB and 10 million
pixels, re-encoded without EXIF, stored privately with random filenames and
authenticated resident-read access. Replacements preserve old files/revision
references; no automatic retention/deletion period or biometric use is assumed.

2026-11-21 user confirmed Barangay Payahan as the system owner and explicitly
authorized these staff access bundles: healthcare administrator = Health only;
barangay administrator = main barangay workspace plus Health. Health access is
explicitly assigned through these bundles, never inferred from a generic admin
or superuser flag. A health-only group takes precedence if memberships conflict.
Preserve existing health code/data and use a separate non-superuser healthcare
account; do not expose Django account administration to it. Account usernames
await user input; password entry must use a local hidden prompt, never chat,
command arguments, tracked files or default passwords. No unrelated accounts
are automatically promoted. Normal barangay model permissions exclude hard
deletion, health/case bypass and arbitrary account administration. Legacy Health
Workers isolation and Health Administrators explicit access remain supported.

2026-11-20 publication handoff: user explicitly requested committing the GIS,
house-number, hazard-layer, directions, hybrid and online staff-only increment
and pushing it to their fork. Verified destination is
adrianjoseph840-ship-it/Barangay-Information-System, branch feature/adrian-setup;
upstream Wykernz is not the push target. This supersedes the earlier request to
leave these task changes uncommitted. Preserve unrelated health work and keep
all environment values, credentials and local diagnostic files out of Git.

2026-11-20 user approved the recommended hybrid-map implementation. Retain the
existing Leaflet integration; use Esri's supported arcgis/imagery style with its
matching raster labels and source attribution using Esri Leaflet's authenticated
World Imagery layer and Esri's Static Basemap Tiles labels endpoint. An
appropriately entitled browser-scoped ArcGIS Location Platform key is an operator input,
not inferred from public tile accessibility. No credential is committed. Hybrid
becomes the default only when configured; otherwise retain the working street
map and show setup status. Preserve household/hazard/directions layers and leave
changes uncommitted for review. This does not resolve native GIS or schema drift.

2026-11-20 deployment direction supersedes the previous offline/LAN-first target:
user confirmed an online application for authorized staff only. No resident
portal, public registration or anonymous operational-record access is approved.
Serve the staff application over HTTPS through a reverse proxy/managed ingress;
keep application processes, PostgreSQL/PostGIS and private attachments behind
appropriate private network/access boundaries. Online map providers and external
Google Maps directions are permitted subject to licensing. Offline tile support
is optional, not a core acceptance requirement. Localhost remains development
only. Hosting, domain, deployment region, production threat model, privileged
access, monitoring, backup/recovery and rollout require concrete deployment
decisions before go-live. This does not authorize publication of synthetic
scaffolds as production workflows, real resident capture or a deployment now.

2026-11-20 user requested a Google Maps-style Directions action. Add an explicit
external Google Maps directions link for saved, non-rejected house coordinates.
Send only destination latitude/longitude on the staff member's click, with no
resident names, household identifiers, origin tracking or automatic external
request. Google Maps handles starting point, travel mode and routing. No API key,
embedded routing service, offline routing or hazard-aware route claim is assumed.
Absent, invalid or rejected coordinates cannot be used for directions. Keep
unverified points labeled and leave these changes uncommitted for review.

2026-11-20 user requested flood/high-water and fire-prone area colors and clearer
house assignment. Prepare independently selectable, source-backed polygon
overlays with legends and provenance. No flood/fire dataset or classification
thresholds have been supplied or approved; loaded absence means unassessed, not
safe. Static flood susceptibility must not be presented as live water depth.
No inference from imagery, elevation, building materials, or house proximity is
authorized. Accept reviewed source categories as supplied, with an explicit
category-to-color legend. Only public licensed GIS zone files belong in frontend
assets; no household/resident data or private assessments. Original source and
local review status must remain visible. Official boundary approval is separate
from hazard-layer review. User clarified both house-number entry and map pins,
with risk-layer support first and source datasets pending. House numbers are
optional text (up to 50 characters) on the physical HousingUnit, shared by its
occupying households; preserve existing records with a blank default. No
automatic numbering scheme or uniqueness assumption is approved. Existing
server housing-unit change permission controls edits. Number entry does not
verify the house location or imply official address assignment.

2026-11-20 GIS increment authorized by the user: real Payahan map centered at
12.0715, 124.5922, zoom 18; street/satellite layers, sourced boundary, staff
point selection/dragging, database persistence, and bidirectional household links.
Use existing HousingLocation revisions and effective HouseholdOccupancy rather
than duplicating coordinates on households. No existing records are migrated.
Current profiling fixtures are session-only, not canonical database records:
never silently match them by name or create database households from fixtures.
Expose database household details alongside the preview, with explicit labels.
Map selection records an unverified location, never automatic verification.
Boundary provenance, version, licence and indicative/official status must be
visible; no fabricated fallback polygon. Official sign-off remains OPN-008.
Provider credentials/paid entitlements and licensed offline assets are operator
inputs; public OSM tiles must never be bulk downloaded or service-worker cached.
Keep GIS native dependency gate; a disabled GIS backend must report unavailability
and never claim that browser-only edits were saved. Real resident capture remains
outside this synthetic development increment.

2026-11-20 user approved Building use choices for physical building/housing-unit
records: Residential, Commercial, Mixed-Use, Institutional and Other, with the
examples supplied in the request. Unknown existing values remain Not recorded;
household occupancy does not infer a category. Add capture, display and filters
in the synthetic frontend. This is descriptive use, not official zoning, permits
or legal classification. Backend persistence and schema remain a later increment.

2026-11-20 user supplied replacement demo names. Treat these as sample display
aliases only, without attributing real demographic facts to anyone. Preserve the
first six synthetic profiles' IDs and fictional attributes; add the seventh as
an unassigned sample with demographic values not recorded. Update household-head
labels consistently, without inferring new family relationships or real data.

2026-11-20 user requested one automatic family per household: seed each synthetic
household with Family 1 and its current members; creating a household creates
Family 1, so the first added family brings the count to two. Preserve explicit
family changes and historical membership segments. Household water capture and
display use one Water source field (existing synthetic waterSupply value); remove
the duplicate housing-water row from household details. Housing units retain
their independent attributes. No production data or migrations are involved.

2026-11-19 household usability increment: user requested clearer family creation
and member management, including a second family and its members. Keep families
within one household; a person has at most one current family there. Use family
cards, explicit member selection, a searchable member list and focused dialogs.
Offer existing-person assignment and new-person registration with household/family
context. Reassignment retains membership history and household-head status; no
family head is inferred. This remains the authorized synthetic session preview.

Family grouping increment: user authorized families within a household. Groups
have an internal ID, household ID and staff-entered label. A current household
member may be unassigned or belong to one family group in that household;
reassignment supersedes the membership segment to retain history. No family
head is inferred. This increment remains a synthetic session preview.

2026-11-17 household simplification: remove municipality, barangay and interviewer
from manual household entry/display. Septic tank is a separate Yes/None/Not
recorded observation; no automatic conversion from previous toilet categories.
Multiple families within a household: proposed family-group child entity with
dated person memberships. Household and physical housing unit remain separate;
family heads would not replace the household head. Implementation pending.

2026-11-17 scope update: Field Planner, Office Services and Staff & Access are
removed from active workspace navigation and routes at the user's request.
Backend form definitions, authentication, health-role controls and dormant source
remain intact. This does not remove real accounts or their permissions.

2026-11-17 scope update: user deferred appointments and complaints to focus on
profiling. Remove their active routes, navigation, overview and report metrics.
Retain dormant fixtures and historical requirements; no operational data deletion.

2026-11-17 user requested optional LGBT identification, PWD status and overview
counts. Synthetic preview uses separate voluntary identification and sex fields;
blank/declined answers remain unknown. Health and complaint counts cannot be
inferred from fixture names or treated as zero when unavailable. Production
identity/disability collection and aggregate visibility require explicit access
controls. Complaint counts mean cases filed by the person, not accusations.

Health assessment increment: store dated, append-only observations linked to a
canonical person. Pregnancy, family planning and screening use optional staff
notes until exact paper-form categories are supplied; blank means not recorded,
never a negative finding. Explicit health groups alone authorize this API.
No clinical diagnosis or eligibility is inferred. No migration is applied here.

2026-11-17 user access decision: admin and designated health-worker accounts may
access health information. Health-worker accounts may access only health services.
The explicit `Health Workers` Django group activates backend isolation; membership
must not be assigned to ordinary admin accounts. No existing accounts were changed.
Health capture and explicit admin/health read-write permissions remain to implement.

2026-11-17 requested capture extension: residency classification, household survey
header, demographics, water and sanitation. Current restored profile UI uses
session-only synthetic records. Health symptoms, pregnancy categories, family
planning, NHTS identifiers and insurance details require explicit sensitive-data
permissions and agreed field definitions before operational capture. Age and
senior status must be derived from birthdate, never maintained separately.

| ID | Status | Decision/constraint | Consequence |
|---|---|---|---|
| DEC-001 | Confirmed | Deployment serves one barangay. | No premature multi-tenant design. |
| DEC-002 | Confirmed | Authorized office personnel register residents. | No self-registration workflow. |
| DEC-003 | Confirmed | Source records are mixed paper and digital. | Staging, provenance, reconciliation, and manual QA are required. |
| DEC-004 | Superseded 2026-11-20 | Earlier offline/LAN-first requirement replaced by user-confirmed online, authorized-staff-only use. | HTTPS-hosted staff app; offline assets optional; production hosting/security decisions remain open. |
| DEC-005 | Confirmed | Existing GIS source is a paper map. | Scan/georeference/digitize/validate workflow; no invented geometry. |
| DEC-006 | Confirmed | Public resident/appointment access is not decided. | Staff-only boundary until a later approved architecture. |
| DEC-007 | Confirmed | Modular monolith with Django/DRF/GeoDjango, React/TypeScript, and PostgreSQL/PostGIS. | Domain modules share one deployable system and authoritative database. |

## Proposed architecture decisions

| ID | Status | Proposal | Rationale / approval needed |
|---|---|---|---|
| DEC-010 | Proposed | Same-origin session authentication for the online staff web app. | Preserve Django CSRF/session support and secure production cookies; review deployment security. |
| DEC-011 | Proposed | UUID internal identifiers and separate non-PII human references. | Reduces enumeration/PII leakage; confirm operational usability. |
| DEC-012 | Superseded 2026-11-20 | Earlier mandatory on-premises/offline topology replaced by online staff-only deployment. | Select hosting, HTTPS ingress, private DB/storage and backup/recovery before go-live. |
| DEC-013 | Proposed | QGIS produces reviewed GeoJSON for staged import; it does not edit production directly. | Preserves review, validation, and audit controls. |
| DEC-014 | Proposed | Capability permissions plus scoped querysets/object policy; roles are bundles only. | Prevents over-broad administrator access. |
| DEC-015 | Proposed | Effective-dated append-oriented history and protect/restrict deletion defaults. | Preserves accountability and historical reporting. |
| DEC-016 | Proposed | Before the field-capture workshop, use versioned draft form definitions and explicit typed fields for proposed additions. Activate forms before resident use; do not treat draft fields as approved policy. | Supports changing workshop results without uncontrolled columns or an EAV model. Active forms are immutable; new requirements receive a new version. |
| DEC-017 | Proposed | Keep GeoDjango behind `DJANGO_ENABLE_GIS` until PostGIS, GDAL, and GEOS are verified on the host. Core draft profiling remains available without spatial support. | Prevents a missing native GIS dependency from blocking field planning; production GIS still requires PostGIS and the complete GIS checks. |

## Open stakeholder decisions

| ID | Owner needed | Decision required | Why it blocks/affects work |
|---|---|---|---|
| OPN-001 | Executive/product owner | Named approvers, module priorities, pilot scope, go-live criteria, budget/timeline | Establishes authority and acceptance. |
| OPN-002 | Privacy/legal lead | Processing purposes/lawful basis, privacy notices, data-sharing, PIA owner, incident reporting | Controls what may lawfully be collected and used. |
| OPN-003 | Privacy/records/legal | Field-level retention, archival, disposal, legal holds, and backup expiry | Prevents unsafe permanent retention or deletion. |
| OPN-004 | Business owner | Exact resident fields, valid values, verification rules, identifiers, and update authority | Needed for data dictionary and forms. |
| OPN-005 | Business/privacy | Filipino name handling, aliases, duplicate matching fields/thresholds, manual resolution and correction policy | Needed for safe deduplication without auto-merge. |
| OPN-006 | Business owner | Household definition, concurrent memberships, head/co-head rules, split/merge/move semantics | Needed for constraints and accurate counts. |
| OPN-007 | Health/privacy lead | Allowed health/support declarations, purpose, visibility, consent/authority, sharing and retention | Blocks sensitive health implementation. |
| OPN-008 | GIS/data owner | Authority/licensing of paper map, target CRS, control points, acceptable accuracy, verification/sign-off | Blocks official spatial data import. |
| OPN-009 | GIS/operations | House-coordinate collection method, devices, consent/notice, accuracy capture, correction process | Blocks production house mapping. |
| OPN-010 | IT/product | Hardware, server OS, native vs containers, UPS, LAN topology, clients, concurrent users, record volume | Needed for deployment and performance targets. |
| OPN-011 | Security/operations | Account provisioning, MFA feasibility, session duration, password policy, privileged/break-glass access | Needed for authentication configuration. |
| OPN-012 | Business owner | Role membership and field/action-level permission matrix including export and audit review | Needed for authorization acceptance. |
| OPN-013 | Appointment owner | Services, hours/exceptions, slot/resource/capacity semantics, transition rules, notification method | Blocks conflict logic and workflow. |
| OPN-014 | Legal/case owner | Complaint categories, jurisdiction, mandated workflow/deadlines, party access, referrals, closure/reopening | Blocks production case workflow. |
| OPN-015 | Security/legal | Attachment types/sizes, malware scanning, evidence handling, chain-of-custody expectations | Needed for safe case files. |
| OPN-016 | Product/privacy | Public portal/booking decision and identity proofing; remote access decision | Would require separate threat model and boundary. |
| OPN-017 | Data owners | Metric definitions, effective dates, age bands, small-cell suppression, export formats | Needed for trustworthy analytics. |
| OPN-018 | Operations | Availability target, RPO/RTO, backup destinations/custodians, restore frequency, off-site process | Needed for continuity design. |
| OPN-019 | Migration owner | Source inventory, data quality baseline, reconciliation/sign-off, cutover and paper-record handling | Needed for safe migration. |
| OPN-020 | Accessibility/training owner | Languages, literacy/accessibility needs, training and support model | Affects UI content and acceptance. |
| OPN-021 | Procurement/legal | License/attribution approval for local tiles, map data, fonts, and dependencies | Prevents unlicensed offline assets. |

## Decision process

### Foundation development authorization

The user authorized project building after the planning handoff, followed by
continued foundation work and documented commits/pushes. This authorizes local
scaffolding, synthetic development setup, and verification. It does not resolve
the outstanding operational, legal/privacy, public-access, or GIS decisions.

Local development uses a separate loopback PostgreSQL cluster on port 55432 to
avoid changing existing system databases. Its administrator role and debug
configuration are development-only choices, not production architecture approval.

Each resolved item records decision date, accountable approver, chosen option,
rationale, consequences, and superseded decision. High-risk privacy, legal, GIS,
and security decisions require their specialist owner, not only the software team.


2026-11-19 user authorized removing the missing-birthdate indicator from Overview and simplifying birthday entry. Keep birthdate mandatory; provide direct month/day/year entry without changing stored dates or backend rules.

2026-11-19 user approved mutually exclusive age groups: Early Childhood (0–5 years); Children (6–12 years); Teenagers / Adolescents (13–17 years); Young Adults (18–24 years); Adults (25–34 years); Middle Adults (35–44 years); Older Adults (45–59 years); Senior Citizens (60–74 years). Ages 75+ await a user-supplied classification. Derive completed years from birthdate at the reporting date; separate senior status remains 60+. Synthetic preview only (PRO-002, ANA-001..002); no schema change.

2026-11-19 user requested a single birthdate control with directly editable year. Remove the duplicate native date picker; retain month/day selectors and a four-digit typed year with required, calendar and future-date validation. No stored dates or schema changes (PRO-002, NFR-ACC).

2026-11-19 user authorized a professional UI/UX refresh of the existing staff interface (NFR-ACC / NFR-MNT). Use a consistent slate/teal palette, local system fonts, icon navigation with text labels, responsive summary cards and readable tables/forms. Preserve existing routes, validation, permissions and synthetic-data boundaries. No external assets or new runtime dependencies; visual choices are reversible implementation details.

2026-12-07 user authorized a CivicOS visual redesign of the existing React
staff interface. Use the CivicOS name, navy/teal palette, light-first theme with
an optional dark-mode toggle, collapsible accessible navigation, and responsive
enterprise-style cards, tables, forms, and GIS presentation. Preserve every
existing BIMS route, API integration, permission, validation, data source, and
workflow; do not invent dashboard metrics or GIS providers. This supersedes
earlier palette/branding choices for the visual layer only. No backend, schema,
or runtime dependency changes.

2026-12-07 user changed the product name from CivicOS to Payahan. Use Payahan
in the application and PWA branding; retain the approved navy/teal palette,
theme toggle, navigation, and other visual behavior. This supersedes the
previous product name only.

2026-11-22 Housing Units UI increment (PRO-006, PRO-007, GIS-005): use the
existing HousingUnit and HouseholdOccupancy endpoints for the directory,
creation form, and current assignment summary. Display only label, generated
reference, house number, address, active status, and effective occupancy that
the existing API stores. Materials, utilities, building classification, and
other preview-only attributes remain unavailable until approved and modeled.
No deletion or history rewrite is introduced.

2026-11-22 reporting and accountability UI: Reports now uses the existing
authorized database overview aggregate and offers only aggregate CSV export.
Activity Log reads a new read-only projection of server audit events. Only
Barangay Administrators receive its view permission; metadata is excluded.
Family, 4Ps, and purok analytics remain unavailable until source APIs and
approved definitions are established.

2026-11-22 community-record UI continuation: the routed Residents directory
shows database records only; session-only sample profiles remain available to
isolated preview components/tests but are excluded from the staff registry.
Household creation uses the existing Household endpoint and leaves membership,
family, and occupancy assignment as separate workflows. Families, Social
Assistance, and Barangay Forms routes are setup-status scaffolds only because
their authoritative domain records/templates and required approvals are absent.
Database resident detail tabs read household membership and audit history only
through their protected APIs; family details remain unavailable and health
details stay inside the separately authorized Health workspace.

2026-11-23 resident entry usability correction (PRO-001..003): require only
first name and surname, plus birthdate for a new profile because age and age
groups are derived from it. Existing records with no recorded birthdate remain
editable. Classification, sex, civil status, contact details, nationality,
residency status, photo, and other descriptive fields may remain blank or Not
recorded; never block saving solely because one is unknown. Explain overview
API failures by authentication, authorization, network, or server status so
staff can identify the next step. No change to server authorization or stored
record semantics.

# Household history safeguard (2026-11-23)

Under PRO-006, existing membership and occupancy segments retain their original
participants, relationship, head flag, and start date. PATCH may close an open
segment by supplying valid_to; it may not rewrite or reopen a closed segment.
Changes to participants or head status require a new dated segment. This does
not impose a single-membership or single-head policy; those decisions remain open.

## Household assignment workflow (2026-11-24)

User approved persistent database workflows for assigning and transferring a
resident between households and for moving a household between physical housing
units. Approved workflow actions allow one open household-membership segment per
resident and one open housing-occupancy segment per household. A transfer or move
uses an inclusive effective period: the previous segment ends on the day before
the new segment starts. The transaction must either close and create both records
or change neither. Generic membership and occupancy creation is disabled so staff
cannot bypass these transitions. Existing legacy conflicts are not rewritten;
multiple open occupancy records require administrative review. Household-head and
co-head eligibility and replacement rules remain unresolved under OPN-006, so
this increment does not provide a dedicated head-change workflow.

## Overview analytics increment (2026-11-24)

User approved database-backed analytics on the staff Overview under ANA-001..003.
Use the previously approved age bands and label ages 75+ as classification
pending rather than inventing a final category. Household-size bands are 0, 1,
2-3, 4-5, and 6+ current members as of the reporting date. Water and sanitation
use the stored controlled-vocabulary labels and count missing values explicitly.
Data-quality indicators show missing birthdates, verification/classification
backlogs, missing household water/sanitation values, and housing units without a
current occupancy. These are authorized operational aggregates, not legal,
health, hazard, or beneficiary determinations. Record-level drill-down and
sensitive small-cell publication remain outside this increment.

## Printable KP forms (2026-11-24)

The earlier generic printable field-definition interpretation is superseded. The
user supplied `KP-FORM-NEW.docx` and clarified that the Forms route must reproduce
that document. Preserve its wording, barangay identity, logos, signatures/blank
lines, and page layout by exporting the source through Microsoft Word to PDF.
Expose each KP form separately so staff can open, download, and print one form at
a time. KP Form No. 9 retains its two source pages as one printable document.
This approval covers faithful display of the supplied packet; it does not add
case issuance records, automatic field population, fees, signing authority, or
new legal workflow assumptions.

## Persistent family registry (2026-11-29)

User authorized completing the family registry and storing households like residents.
Families are explicit staff-labeled groups within one household, separate from
residents and housing units. No biological relationship or family head is inferred.
A household membership may belong to one family in that same household or remain
unassigned. Family reassignment closes the previous segment on the preceding day
and creates a new segment atomically, retaining relationship and household-head flag.
Dates must advance; same-day history rewriting is rejected. Family household links
are immutable; archive instead of delete. Existing households/memberships are not
backfilled or automatically classified. New households receive an empty Family 1.
Production real-data, privacy and unresolved head/co-head decisions remain pending.


## 2026-12-08 GIS workspace redesign
User authorizes frontend-only map-first desktop and touch field redesign. Preserve API, permission, revision, encrypted offline and explicit sync contracts. Loaded coverage stays distinct from server usable-location coverage. OSM only; indicative boundary remains unapproved. No backend changes, merge or push. No new domain assumptions.


## 2026-12-08 Dedicated mobile field authorization
User approves /field/map as a dedicated frontend field application. Reuse protected property APIs, encrypted copy unlock/expiry/visibility guards, command UUID/revision and existing manual sync. Offline prepared properties contain identifiers only; labels, house numbers, household links and saved coordinates remain unavailable offline. No new offline projection, backend, HTTPS or tile caching. Tabs unmount sensitive sessions; online backgrounding clears property/draft state. Keep user Vite proxy edits unstaged. No merge/push.

## Native GIS startup checkpoint (2026-12-08)

Preserve the local Django application label `gis` because
existing migrations, model references and permission checks
depend on it.

Register only the local GIS application when GIS is enabled.
Continue using GeoDjango spatial libraries and the PostGIS
database backend without registering `django.contrib.gis`
as a separate installed application.

Both startup modes passed automated regression tests.

The isolated Debian WSL environment is used for native
GIS acceptance. Existing Windows development data is preserved.

This decision does not authorize production deployment or
application migration execution.

See `GIS_NATIVE_STARTUP.md`.

## Native GIS regression acceptance (2026-12-08)

Preserve the existing location API and permission contracts.
Correct HTTP method tuple declarations without changing
endpoint behavior or authorization requirements.

Use schema-qualified SQL relations and fixed function
search paths for geographic persistence guards.

The tested native dependency versions are accepted for
isolated development only. Production compatibility and
previously applied migration compatibility remain open.

### Preserve published GIS migration compatibility — 2026-12-08

Preserve migration 0002 without modification. Introduce
state-only migration 0003 and corrective migration 0004.

Migration 0004 is intentionally irreversible because restoring
the previous SQL functions would weaken security protections.

Fresh-install and empty-schema upgrade acceptance passed.
Production rollback requires a reviewed backup and recovery
procedure. Populated-schema upgrade testing remains pending.

### Native geographic measurement adapter — 2026-12-08

Use PostGIS strict geometry containment and spheroidal
geography distance to the complete polygon boundary.

Restrict the current adapter to local geographic extents.
Reject unsupported geometry rather than silently returning
unreliable measurements.

The one-degree extent limit is an implementation restriction,
not an official barangay boundary requirement.

Synthetic fixtures do not establish official Payahan geometry.
Further numerical acceptance and approved tolerance policy
remain necessary before authoritative production classification.

### Transactional boundary lifecycle services — 2026-12-08

Boundary lifecycle operations use explicit database-backed
GIS capabilities rather than implicit superuser permissions.

Boundary decisions preserve immutable geometry and provenance.
Activation uses revision tokens, operation UUIDs, request
digests, transactional audit events, and append-only history.

No official Payahan geometry was introduced.
Scope-specific authorization, trusted policy configuration,
and concurrent operation acceptance remain outstanding.

### Geographic validation persistence — 2026-12-08

Geographic classification is separate from staff verification
and residency classification.

Validation evidence is append-only and tied to the exact
location revision, boundary selection revision, boundary
version, algorithm, and measurement policies.

Boundary changes invalidate evidence freshness without
deleting historical records.

Diagnostic evidence follows the existing database guard
contract. Missing inputs use the missing diagnostic, while
unusable measurement evidence uses the type diagnostic.

No production tolerance or official boundary was invented.
Missing active boundaries return an UNKNOWN validation
response without creating unsupported authoritative evidence.

## 2026-12-09 - Independent property synchronization

User authorizes independent property synchronization
within the existing staff-only offline workflow.

HTTP 409 revision conflicts retain the affected encrypted
operation and block subsequent operations for that property
within the current batch. Unrelated selected properties
may continue synchronizing.

Preserve stored operation ordering, operation UUIDs,
expected revisions, explicit staff upload authorization,
PIN protection, expiry and foreground-only execution.

Network failures, permission failures, session changes
and screen locking stop synchronization. Unconfirmed
operations remain queued.

No automatic overwrite, rebase, background upload,
production migration or deployment is authorized.

This supersedes the earlier stop-on-first-revision-conflict
policy for independent properties only.

Validation: TypeScript passed. All eight new synchronization
tests passed. Field and PWA regression passed with 138 tests
across 20 files in 15.66 seconds.

Physical-device and native multi-device acceptance remain
outstanding.

## 2026-12-09 - Manual synchronization workspace lock

Continue approved frontend offline access safeguards (NFR-SEC-001).
Staff can explicitly lock Location sync during review, unlock or upload.
Lock aborts foreground requests and clears decrypted queue, PIN, conflict
comparison and result state. Late responses cannot reopen that workspace.
Encrypted commands remain stored; an unconfirmed upload may have reached the
server and retains its existing operation UUID for safe replay.
No backend, offline projection, automatic upload or new phase is introduced.

## 2026-12-09 — Separate production-build demonstration

The current 8443 gateway remains unchanged. Prepare a separate private 8444
static-build gateway for demonstration using infra/Caddyfile.demo.example.
No new public exposure, domain data, privacy policy or production acceptance.
Client certificate trust, authenticated live workflows and physical-device
acceptance remain unresolved; desktop browser simulation does not resolve them.

## 2026-12-09 — Synthetic demonstration generator authorization

User authorizes seed_demo source and disposable isolated testing only. Dataset:
60 persons (50 residents, 10 non-residents), 15 households, 20 families,
12 unmapped housing units, 50 current memberships and 15 current occupancies.
No real contacts, photos, health, 4Ps, official verification or invented boundary.
Use existing profile revision and assignment/movement services. Direct command
household creation explicitly includes one initial family, mirroring the API;
five additional families give 20 total without double-counting automatic families.
All household-head flags remain false because head eligibility is unresolved.

Safety implementation: explicit existing authorized actor; default rollback;
--apply for persistence; PostgreSQL advisory transaction lock; fixed synthetic
namespace rejects any duplicate/partial conflict. Require operator opt-in and a
reviewed local identity JSON pinning database, role, host, port, database OID,
cluster system identifier and absolute data directory. Only the named isolated
demo database on 55432 and the disposable runner test database are eligible.
The identity file is an operator attestation of isolation, not automatic proof
that arbitrary database contents are synthetic. It must never authorize production.
No invocation against the running demonstration database is authorized yet,
including dry-run. No migrations or reporting-contract changes are needed.

## 2026-12-11 - GIS functional acceptance

Adopt Ash & Pencil for the GIS and fieldwork interface refinement.
Prioritize readable property identification, map interaction,
explicit review and task-oriented synchronization.

Distinguish successful local persistence from confirmed server
upload. Pending synchronization is not an upload failure.
Geographic authorization restrictions are informational and
must not imply failed location capture.

Preserve explicit geographic read permissions and database-backed
validation capabilities, including for superusers.

The inspected administrator lacks all five explicit geographic
read permissions. The demonstration environment has no configured
validation scope or registered authoritative boundary.

Do not weaken authorization, invent official approval or activate
indicative geography to remove an availability restriction.

Protected boundary import remains draft-only. Approval and
activation remain separate authorized operations.

No additional weighted completion credit is assigned without
reconciliation of tracker acceptance criteria.

See [GIS final acceptance](GIS_FINAL_ACCEPTANCE_2026-12-11.md).

## 2026-12-12 — REG-02A.3 resident profile presentation

User authorizes resident details only using Ash & Pencil. Keep all existing
fields, protected reads, household/GIS links, relationship history and separate
health authorization. Use a compact identity/action header and named section
buttons with selected state and a labeled content region. Archive state is
independent of demographic record status. Restore reuses the existing archive
update; it does not reopen ended relationships. Forms, GIS, sidebar, schemas,
permissions and offline policy remain unchanged. No staging, commit or push.
Design acceptance is pending; no further milestone is authorized.

## 2026-12-13 — SEC-01B native local Redis

User explicitly approves Debian Redis installation, pinned redis-py in the existing
native virtualenv, loopback-only authenticated service with minimal counter ACLs,
noeviction, private native environment backup/update and one coordinated Django
restart. Use a 128 MiB local memory allocation and AOF everysec; these are local
development choices, not production capacity or crash-durability acceptance.
Preserve DEBUG=false, existing rate policies, database identity and domain history.
No operational writes or Caddy changes. Proxy networks stay untrusted pending
reachable HTTPS and sanitization acceptance; current gateway address differs from
the current Windows IPv4 address. See `backend/SEC01B.md` for evidence, limitations,
private file locations, rollback and startup commands. No next phase or Git mutation.

## 2026-12-13 - BASE-04 local environment recovery

User authorizes inspection, controlled existing-service recovery and development
startup reliability only. Preserve the native database, restricted Redis,
private secure environment, current frontend designs and all existing worktree
changes. No migration, operational write, Git mutation, production advance,
certificate trust or firewall change. No live credentials are supplied; complete
synthetic acceptance and provide operator steps for authenticated/device checks.

Use an explicit backend restart to load saved host changes. Lifecycle scripts
verify exact process ownership, serialize launches, check pinned database/migration
state and fail on unknown listeners. PostgreSQL/Redis stay up during app shutdown.
Wi-Fi origin changes require backed-up reviewed configuration; the workflow
detects mismatches rather than silently rewriting private files or clearing
origin-bound offline storage. Existing valid saved hosts remain untouched.

Caddy forwarding sanitization is observed, while Vite preserves supplied forwarding
headers. Vite stays loopback-only and rate-limit proxy trust remains empty. No
trusted proxy proposal is activated. See [BASE-04 report](BASE04_RECOVERY.md) for
actual endpoints, services, tests, rejected live FLUSHDB-denial audit and safer
read-only replacement, remaining acceptance and unchanged completion baseline.

## 2026-12-13 - BASE-04.1 lifecycle lock reliability

User authorizes bounded lock retries and isolated concurrency acceptance for the
development lifecycle scripts only. Keep exclusive locks for start/stop/restart
and status: reading several services without the workflow lock could show a
partially completed coordinated operation. Status waits rather than bypassing
the lock; its output remains a point-in-time observation, not an atomic snapshot
against independent service changes or direct native-helper invocations.

Use a 30-second default acquisition timeout, configurable from 0 to 300 seconds,
with short bounded polling and one waiting notice. A busy timeout exits 2 without
executing that lock's protected operation; unexpected failures exit nonzero.
Release handles in finally/context-manager cleanup; never unlink lock files or
infer lock ownership from file existence. The operating system releases handles
when an owner exits. Preserve all process, identity, migration, Redis and network
guards. No operational restart is required for this script-only increment.
Completion remains 77.5%, delta zero; live/mobile/production gates stay open.

## 2026-12-13 - BASE-06 audit and completion planning

User authorizes a comprehensive source/document audit and dependency-aware
completion roadmap only. No business implementation, application edits,
migrations, operational writes, restarts, security/private-config changes or Git
mutations. Preserve all existing uncommitted and untracked work.

Retain the original ten-phase upgrade weights: 31/40 = 77.5%; historical 31.5/40
headlines were an arithmetic discrepancy. This is not a whole-BIMS or production
readiness score. No new credit is awarded. Every SRS ID is mapped in
REQUIREMENTS_COMPLETION_MATRIX.csv, while EXT-/SCOPE- identifiers are audit-local
keys, not newly approved requirements. The current offline-first and explicit
manual synchronization decisions supersede older optional-offline descriptions.

No unresolved domain policy is decided by this audit. In particular, existing
housing lifecycle guards are acknowledged; unused-row hard deletion and queued
commands across archive/restore require explicit policy review. Head/co-head
rules remain open while the already-approved one-open-membership invariant is
retained. Health group membership in the specifically approved barangay bundle
is explicit, not implicit generic administrator access. Public portals, payments,
relief operations, automatic certificate issuance and background uploads remain
outside approved implementation scope.

Recommended next separately authorized increment: B06-REG-01, reproduce and
close the future-open/backdated membership admission gap without inventing head
rules or repairing existing histories. Frontend 429/Retry-After, schema-runner
repair and external acceptance may proceed in independent authorized lanes.
See BASE06_SYSTEM_AUDIT.md and DEVELOPMENT_COMPLETION_ROADMAP.md.

## 2026-12-13 - B06-REG-01 membership integrity implementation

User authorizes backend membership admission/history/active-participant and
concurrency safeguards only. Preserve the approved one-open-membership rule and
inclusive dated intervals; transfers close the previous segment on the preceding
day. Valid future assignments/transfers remain supported; existing family-change
date restrictions remain. Overlapping or multiply-open legacy history requires
review, never automatic cleanup. No new head/co-head, family or archive policy.

Plan one stable resident lock before ordered membership-history locks, then
ordered relevant household/family locks. Route membership period PATCH through
the same resident-first contract, with validation against locked state. New
admissions re-read the unarchived resident, active destination household and any
selected active same-household family. Ending an existing segment remains
available for inactive participants; a transfer may leave an inactive source
household for an active destination. No interpretation of legacy Resident.is_active
is introduced. Archive transitions themselves remain B06-REG-02: no claim that
this work prevents a participant being archived after an admission commits.

Existing-path clarification from the family regression: same-household family
reassignment is not a new household admission. Preserve its existing participant
eligibility even if the resident/household is archived/inactive, while re-reading
and enforcing the selected family's active/same-household rule under lock. Do
not introduce an extra family eligibility policy to make the locking uniform.

Evaluate a conditional unique-open database index as separate defense in depth.
No operational migration or automatic legacy cleanup is authorized. Any proposed
schema hardening must have read-only preflight, isolated verification and a
separate migration/execution approval gate. Preserve all current permissions,
rate limits, frontend work and working services. Completion baseline remains
77.5%, delta zero unless original checkpoint acceptance independently qualifies.

## 2026-12-13 - DEP05 cloud demonstration packaging

User authorizes deployment source and isolated local validation only; no commit,
push, cloud changes or operational migrations. Separate Railway settings leave
local installation unchanged. Caddy overwrites forwarded scheme to HTTPS only
under Railway edge TLS; client IP headers are discarded and proxy trust stays
empty pending ingress verification (shared anonymous/IP budgets are a demo limit).
Health uses a separate loopback probe with generic responses, database SELECT 1
and restricted Redis GET; existing authenticated readiness is unchanged.
Startup checks applied migrations before listening; migrations are an explicit
operator action. Existing cloud-ineligible seed safety remains intact. Cloud
seed support requires a separate reviewed isolation design. HSTS starts at 3600
seconds without subdomains/preload; no retention or domain policy is inferred.

## DEP05 independent-review corrections (2026-12-13)

User authorizes targeted deployment hardening and isolated regression only.
Keep the existing architecture and 77.5% tracker. Validate shell LF bytes/Git
normalization, actual bounded Django-worker HTTP health, owned process-group
cleanup including exited leaders, explicit valid hosts, strong deployment secret
and nonempty restricted Redis credentials. Worker health is a dedicated private
loopback middleware path denied by Caddy; ordinary APIs retain all admission
controls. Review required build resources without opening the context allowlist.
No Docker installation, commit/push, branch/cloud/operational database changes,
seed invocation or purchases. Railway TLS-only ingress remains a live verification
gate; no client-IP proxy trust is enabled. User independently verified GitHub fork
connectivity; no matching release/presentation branch is published there yet.

## 2026-12-14 - Consolidated recovery validation

The user adopts the consolidated audit as the authoritative checkpoint and
approves recovery fixes and complete sequential synthetic validation in
C:\Users\ASUS\bims-https\approved-sync-20261214 on
integration/approved-sync-20261214, HEAD c7159c935bbb72df4a7757181366c08376a92c50.
Official Main e92cf00e0c5556342f50dcd9db22ba1059b02c85 has the same committed
tree. PRs #29/#30 are merged; neither is an active publication target.

Two controlled regressions demonstrate that a directory response begun before
a confirmed resident create/edit replaces that newer browser state. Preserve
writes made after a request starts; a subsequent explicit refresh remains
authoritative. Existing failed-read clearing, abort and permission behavior
remain intact. This introduces no server business rule or persistent cache.
Route assertions supplement both historical registration tests; those historical
intermittent failures are not assigned a common cause without reproduction.

Property browser measurements confirm the approved CSS layout: details below
the map at 1280px, beside it from 1440px. Reconcile the harness to both layouts
and retain measured bounds; do not redesign CSS or remove geometry checks.

No commit, publication, PR creation, branch synchronization, operational writes,
original pending-merge edits, stash application, renz integration or Railway
access. No OPS02 implementation. B06-REG-02A.5.4 remains unfinished and the original
offline/GIS tracker remains 77.5% (31/40), delta zero. Complete results belong in
REPOSITORY_SYNC_2026-12-14.md and IMPLEMENTATION_STATUS.md.

## 2026-12-14 - Final recovery acceptance

Accept the reviewed recovery corrections within the
approved recovery scope:

- Preserved backend corrections and mechanical formatting.
- Explicit GIS test fixture registration.
- Resident directory stale-response protection.
- Resident create/edit regression coverage.
- Property and mobile browser assertion reconciliation.
- Housing responsive layout correction.

Preserve historical interrupted validation entries.
Subsequent successful validation supersedes their
pending and failed recovery status.

The housing correction preserves table scrolling and
does not hide document overflow.

Correct one inherited Windows-1252 em dash in
IMPLEMENTATION_STATUS.md to valid UTF-8 without
re-encoding the remaining document.

No database schema, dependency or security policy
changes are introduced.

Publication requires separate user approval.

## 2026-12-18 - Account security finalization Batch 1

User authorizes temporary credentials and mandatory password changes on base
988fc4c, branch feature/account-security-finalization; no commit/push/deployment
or operational database access. Preserve existing passwords/status at migration.
Credential state belongs on User so legacy and managed identities share enforcement
without migrating operational authorization. Temporary lifetime is configurable,
proposed default 86400 seconds. Use random per-account credentials, Django hashing
and one protected no-store disclosure. Keep activation compatible and mutually
invalidate issued credentials. Administrator password recovery requires a different
currently MFA-verified administrator and a confirmed decryptable target authenticator.
The target must verify its own MFA before password change. Missing/lost MFA remains
operator review; no enrollment/reset HTTP path or administrator creation UI is added.
Serialize credential changes with existing account administration lock; recheck
session, revision and current password; invalidate old sessions and rebind the
current session with a new administrator MFA challenge. Preserve managed isolation.
Expired credentials require authorized reissue. Known restricted clients purge
private caches; offline revocation before reconnection remains impossible under
the existing offline policy. Tests must use a fresh isolated synthetic database.

## 2026-12-18 - Batch 1.1 owner authorization and policy

Adrian explicitly authorizes Batch 1.1 source corrections and isolated regression,
a disposable Redis acceptance runtime and separate synthetic live-browser acceptance.
No operational database/Redis access, publishing or deployment is authorized.

Owner-approved credential policy: 24-hour default temporary validity, configurable
60 seconds to seven days; one-minute in-memory disclosure also cleared on dismiss,
navigation, background and disconnect. Delivery is direct private handoff to the
verified account holder. No messaging integration is authorized or implemented.

Owner approves an additive AccountAuthorization initial-activation-pending flag.
Active managed accounts may recover. Newly provisioned eligible pending accounts
may activate through temporary credential or activation-token issuance. Deactivation
clears pending eligibility and invalidates credentials/sessions. Both recovery paths
must refuse deactivated accounts. Existing inactive accounts default to review-
required; never infer initial eligibility from password usability, login history or
audit text. No new reactivation interface. Role-change-disabled accounts also require
review instead of silently regaining access. Complete activation clears pending.
Migration preserves existing User passwords, activity, roles and revision values.

Resident error focus must occur in the DOM commit exposing the alert. A controlled
MutationObserver/deferred-save test reproduces the passive-effect timing gap;
useLayoutEffect provides focus before paint without changing form state or timeouts.

## 2026-12-20 - BIMS-B01.2-FINAL acceptance scope

Owner authorizes review of the accumulated controlled-reactivation implementation,
synthetic exception injection/redaction corrections, concurrency-fixture review,
and disposable built-frontend browser/full-suite acceptance. No Batch 2, commit,
push, merge, deployment, operational migrations or real-account access.

Preserve explicit inactive-account review, exceptional-grant removal, administrator
exclusion, fresh unused administrator TOTP and shared account/IP MFA budgets.
MFA consumption, lifecycle transition, credential issuance and success audit remain
one transaction. Default temporary lifetime and one-minute private disclosure stay
unchanged. Migration 0007 classifies historical inactive managed accounts as
review_required without inferring operational eligibility or modifying passwords.

Production exception reports for auth and administration paths suppress every
traceback local and submitted form value: endpoint decorators alone do not cover
framework/caller copies of JSON bodies, generated credentials and MFA secrets.
Keep traceback locations and unrelated-path diagnostics. This is reporting
redaction, not permission to log secrets; exception messages and third-party
telemetry must never contain credentials. DEBUG=true is not production acceptance.

Retain the private pytest-django helper override pending a supported replacement
that passes both standalone initialization and full-suite committed concurrency.
The public setup/blocker-only experiment did not initialize the standalone test DB;
transactional_db would add destructive flush semantics. Do not weaken identity or
autocommit checks to make a replacement pass.

Denied reactivation currently creates no dedicated audit event. Additional bounded,
credential-free denied-attempt auditing may improve accountability, but event fields,
volume/rate behavior and storage policy require technical lead and owner approval.
No denied-attempt audit policy is introduced in this increment.

## 2026-12-20 - BIMS-B01.2-CLOSE approved denial auditing

The closeout work order supersedes the preceding denial-audit approval gate:
owner and technical lead approve sanitized meaningful authorized denial events.
Keep malformed/unauthorized/CSRF/rate-limit/infrastructure behavior unchanged.
No Batch 2, staging, commit, push, merge, deployment or operational access.

Use accounts.admin.reactivate_denied with fixed category mfa_rejected,
target_ineligible or target_unavailable and fixed target_attribution target/issuer.
Invalid and replayed MFA share one category. Missing/protected/disallowed lookup
failures share the same public denial and category. Attribute a verified resolved
target when available; otherwise anchor the mandatory AuditEvent target fields to
the actual authenticated issuer, explicitly labeled issuer, never a fabricated
object or arbitrary submitted ID. No review reason, code, credential, exception
text or extra target identifier enters denial metadata.

An internal typed expected-denial exception exits the existing service/API atomic
wrapper first. The API alone then writes the denial in a separate atomic block,
using the trusted issuer and existing audit correlation context. Direct service
calls signal the denial but do not write an event; this prevents double writers
and rollback-erased records. Successful mutations and audits remain one transaction.
If denial-audit persistence fails, emit only a fixed sanitized operational error
(no exception payload/locals) and return private/no-store 503. Do not claim denial
audit success or reactivation success. Other infrastructure failures retain their
existing behavior and must never be classified as business denials.

## 2026-12-20 - BIMS-B02-DESIGN review proposal

The owner authorizes design/source inspection for Sprint 2 on clean published
f0e51d496ece6274889d6a418639c75d1ee759dd, not application implementation,
migration creation/execution, dependencies, commit/push/merge/deployment or Batch 3/4.
The live origin feature ref matches. See STAFF_IDENTITY_BATCH2_DESIGN.md.

Pending recommendations, not adopted runtime policy:
- Managed AccountAuthorization with nullable role and immutable-through-supported-
  writers provisioning_origin=existing/staff_identity; no assignable unassigned
  role, no new person table and no backfill of legacy unmanaged users.
- Separate role-free identity POST, initial-role POST and later role change, using
  existing create/assign/recover capabilities and target revision preconditions.
- New staff-origin initial onboarding uses temporary password + mandatory change;
  existing token compatibility is preserved. This cohort guard needs approval.
- Preserve current managed operational isolation. Step E needs separately approved
  endpoint/capability integration; no legacy-group shortcut or implied health access.
- Preserve exact database username uniqueness; align locked normalized case-
  insensitive admission across supported writers without merging historic users.
- Managed targets must not be altered by legacy group-role commands. No change to
  existing unmanaged role/group bundles is proposed.
- Unassigned cancellation/restoration and any new assignment-denial audit policy
  need explicit decisions; no classified identity may bypass review via assignment.

The proposed 0008 schema source is NOT created. All existing User hashes/status,
roles, revisions, MFA, lifecycle and audit/operational data would be preserved.
Reversal must refuse after staff-origin records exist; never delete or assign
roles to make a downgrade pass. Migration acceptance must have isolated ownership
rather than weaken the accepted concurrency fixture or flush protected tables.

No accepted Batch 1.2 policy is reopened in code. The concrete design conflicts
are nullable-role legacy fallback, token versus strict temporary-first onboarding,
and existing operational isolation versus objective E. Owner/lead should resolve
D1-D7 in the design handover before authorizing implementation. Completion remains
31/40 (77.5%) for original offline/GIS, delta zero.

## 2026-12-20 - BIMS-B02-IMPLEMENT authorization

Owner explicitly approves D1-D7 and all five technical corrections in the attached
implementation order. This supersedes pending design gates for this increment.
Implement nullable managed role and application-immutable provisioning origin,
temporary-first staff onboarding, separate revision-checked assignment/change,
preserved operational isolation, shared normalized username admission, rejection
of unassigned deactivation, and sanitized post-rollback first-role denial auditing.
No app/source assumption below grants operational endpoint access or Batch 3/4 work.

Routine implementation decisions are delegated. Directory status/filter/action
predicates will share database annotations/Exists checks; no full-table Python
status filtering. First-role denial precedence: unavailable/protected target,
ineligible identity, then stale/consumed clean assigned transition. Conflicts are
409 only for a verified ordinary target where applicable. All new denial metadata
is fixed category/attribution, with one API writer after rollback and sanitized 503
on audit outage. Existing reactivation denial policy is unchanged.

Reverse migration guard is the last forward operation and therefore first reverse
operation, before destructive schema steps. Migration acceptance uses its own owned
fresh cluster to avoid weakening reverse guards or protected concurrency fixtures.
No operational migration, deployment, dependencies, commit/push/merge or data repair.

Implementation details (2026-12-21): directory lifecycle_status,
initial_role_assignment_eligible and initial_credential_eligible are read-only SQL
projections. A separate temporary_password_eligible flag covers accepted ordinary
reissue and confirmed existing administrator recovery; initial eligibility does not
replace those policies. `role=unassigned` is a directory absence filter only, never
an assignable role or new policy-map member. Staff/provenance inputs remain rejected.

Historical migration assertions are retained in the owned fresh-cluster worker,
including the earlier credential/lifecycle migrations. Their suite tests invoke it
rather than reverse schema in a cluster containing retained staff-origin races.
The accepted private reactivation concurrency fixture is reused unchanged.

Necessary inventory additions are initial_role_audit.py for the isolated fixed
denial boundary, accounts/tests.py and test_mfa_http.py for exact old contract
assertions, and the permitted consolidated acceptance document. No dependency or
operational-domain expansion follows. Final evidence and residual limits are in
STAFF_IDENTITY_BATCH2_ACCEPTANCE.md; implementation approval is not Git/deploy approval.

## 2026-12-27 - B01.1 building-use persistence

User explicitly authorizes local PRO-014 persistence using the existing exact
BUILDING_USE_OPTIONS vocabulary. Unknown existing/new values default to Not recorded;
no inference from property_type, occupancy or residency. Additive field/check,
backward-compatible API omission, exact server filtering and existing housing
forms/display are approved. Managed isolation, GIS/location/occupancy/offline
projection remain unchanged. No production migration, commit or publication.
See B01_1_BUILDING_USE.md and the external implementation report for validation.
