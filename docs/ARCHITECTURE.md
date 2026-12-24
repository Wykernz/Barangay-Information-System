## GIS frontend simplification (2026-12-08)

2026-12-13 audit checkpoint: [BASE06_SYSTEM_AUDIT.md](BASE06_SYSTEM_AUDIT.md)
records the actual source/module/operations inventory and distinguishes current
offline-first staff PWA approvals from older draft architecture below. The
[roadmap](DEVELOPMENT_COMPLETION_ROADMAP.md) is planning only and does not
authorize new modules, infrastructure or production configuration.

The existing React PWA/Leaflet map pages now render OpenStreetMap street tiles
only. The shared renderer rejects alternative providers and removes online tiles
on offline events. Boundary-only offline rendering still passes no provider.
ArcGIS hybrid frontend code and esri-leaflet dependency are removed; legacy backend
configuration is tolerated without rendering it. No backend or queue API change.
Geographic validation labels are a presentation component only; current callers
show unavailable/pending until an authorized authoritative API exists. Recorded
location coverage is separate from usable mapped/verified locations. See
[GIS_INTERFACE_FINALIZATION.md](GIS_INTERFACE_FINALIZATION.md).

# Preliminary Architecture Proposal

2026-12-18 account security Batch 1: User credential-state fields and an exact
middleware allowlist enforce temporary-password restrictions before workspace
access. Existing revision sessions, MFA, authorization, isolation and activation
remain authoritative; issuance/password changes share the PostgreSQL account
administration transaction lock. React composes the existing MFA gate with the
password-change screen and removes restricted identities' private/offline copies.
See [ACCOUNT_SECURITY_BATCH1.md](ACCOUNT_SECURITY_BATCH1.md) for migration,
protocol, validation and acceptance limits. No production rollout is authorized.

2026-12-07 native environment gate: GIS_NATIVE_ENVIRONMENT.md records the static
archive/PE inspection, Windows restrictions, candidate Debian development host
and migration 0002 source risks. No runtime provisioned. The Windows ZIP has a
missing core curl dependency and DLL conflicts; do not execute it standalone.
An inert 15-stage acceptance plan creates no runtime or database connections.
Keep infrastructure/native validation separate from new application layers.

2026-12-07 additive GIS schema source now exists in gis/boundary_models.py and
migration 0002 with frozen forward/reverse SQL companions. Four protected models,
explicit capabilities and row/history/audit guards are implemented as source;
no migration execution or operational API. HousingLocation is unchanged.
See GIS_SCHEMA_SOURCE_CHECKPOINT.md for native GDAL blocker, scalar/source tests,
decimal coercion limits and guarded rollback. Native acceptance and runtime grants
remain pending; source code alone does not make authoritative GIS operational.

2026-12-07 boundary persistence preparation: GIS_PERSISTENCE_DESIGN.md proposes
four protected tables (version, selection, activation history, validation evidence),
database guards, capabilities, lock ordering and migration/rollback acceptance.
No schema changes yet. `gis/validation_contracts.py` implements pure metadata
eligibility, policy replay consistency and context staleness only; it has no
authority to activate boundaries or persist evidence. Review is required before
models/migrations. Existing location history, verification and offline UUIDs stay
unchanged. Policy and selection revisions participate in staleness.

2026-12-07 P7.3 decision component: `gis/classification.py` separates supplied
metric measurements from pure classification with explicit reason, tolerance and
algorithm version. It has no Django/native/database imports and is not wired to
capture APIs. See GIS_CLASSIFICATION_POLICY.md. Future boundary activation must
require approved versions and explicit approval/activation permissions. Protect
evidence from unauthorized edits/deletion; staleness includes location revision,
active boundary and applicable algorithm versions. Staff verification, residency,
ownership and offline idempotency remain independent and unchanged.

2026-12-06 offline PIN reservation: each unlock now reserves an attempt in an
IndexedDB read/write transaction before expensive PBKDF2 work. Parallel
attempts serialize at the store, so a stale failed-attempt write cannot
reduce the counter. The fifth failed attempt deletes the encrypted copy;
success resets the counter only if that same copy still exists. The offline
view refreshes copy metadata after an unlock failure so removal appears at
once. This remains a browser-local misuse limit, not protection from offline
PIN guessing after a compromised device's storage is extracted.

2026-12-06 offline correction revisions: preparation may read the protected
paginated current housing-location endpoint and retain only revision UUIDs
for housing-unit IDs already in the encrypted seven-day copy. Duplicate or
invalid current revisions are omitted, and denied/unavailable reads are
labeled unavailable. An offline command uses the prepared expected revision
or `null`; upload still relies on the server's locked revision check. No
current database coordinates or verification details are copied for this.

2026-12-05 offline device-position draft: the unlocked offline location form
may request one high-accuracy browser reading (10-second timeout, no cached
reading). Valid WGS84 latitude/longitude and browser-reported accuracy only
populate an unverified draft. Queueing still needs a selected prepared
housing-unit reference, source review and app PIN. Manual coordinate edits
clear GPS provenance and accuracy; denial, invalid data, stale callbacks and
background transitions leave the existing draft unchanged. No survey accuracy
threshold or official boundary decision is inferred.

2026-12-05 bounded foreground retry: the manual sync screen offers an
explicit per-command retry (at most three attempts, with one- and two-second
pauses). Each attempt probes primary-database readiness and revalidates the
staff owner and PIN-unlocked command. The same operation UUID and expected
revision are sent on every attempt. Only transport/502/503/504 failures or
unavailable readiness retry; 409 and permission denial stop immediately.
Hiding or leaving the screen aborts the active request and timer. The app PIN
remains in component memory only; no service worker or background scheduler
can upload the queue.

2026-12-05 manual sync center: an authenticated `/field/sync` route probes
the protected primary-database readiness API before upload, revalidates the
staff account against the encrypted copy owner, and uploads queued operations
in stored order. The first failure stops the batch. A 409 reads the protected
current housing-location revision and shows it beside the queued point and
expected revision. Staff can retry the same idempotent operation or discard
the queued point. Browser online and visibility events refresh reachability;
there is no background upload, automatic rebase or authoritative GIS inference.

2026-12-05 offline location queue: the existing seven-day encrypted staff
snapshot now contains optional housing-unit references and pending location
commands. Each command retains one operation UUID and expected revision.
Staff can collect known WGS84 coordinates while offline, then unlock and
manually upload one command after session/owner revalidation. A successful
upload removes its queue item; 409 and other failures keep it. Re-preparation
refuses to overwrite pending commands. This is a manual queue, not background
sync or a merge policy; typed offline coordinates have no map preview.

2026-12-05 isolated backend validation: `scripts/test_backend_isolated.py`
starts a fresh ignored PostgreSQL cluster bound to loopback with a random
SCRAM password. The suite creates only synthetic test data, stops the server
afterward, and leaves ignored artifacts for inspection. It never opens or
migrates the configured development database. Native PostGIS tests still need
the approved GIS runtime.

2026-12-05 private LAN ingress scaffold: a parameterized Caddy 2 template
binds the HTTPS site to a private interface, serves only built public PWA and
collected static files, and forwards unchanged `/api` requests to a loopback
Django WSGI upstream. The template uses supplied certificate/key paths and
disables automatic HTTP listener creation. Actual WSGI service management,
firewall, certificate trust and device acceptance remain deployment gates.

2026-12-05 location sync prerequisite: a pure client command builder validates
housing-unit/revision UUIDs, WGS84 coordinates, source, collection method and
accuracy before a protected direct upload. The command retains the same
operation UUID across a retry and omits its local capture timestamp from the
server payload. No persistent queue or offline coordinate capture is enabled
until the offline location-data policy is resolved.

2026-12-05 offline expiry hardening: vault decryption checks expiry both before
and after key derivation/decryption, and removes an expired envelope without
charging a PIN failure. The view purges on foreground return and rejects an
unlock that crossed a background transition. This preserves the approved
seven-day limit through slow phones and long background intervals.

2026-12-05 mobile access: the install/status panel identifies trusted HTTPS,
localhost development, and untrusted origins using browser context. The
encrypted offline registry preparation requires Web Crypto in a secure
context. Viewport safe-area padding protects phone controls around notches and
home indicators. These checks cannot certify the LAN, proxy, or device policy.

2026-12-04 direct GIS idempotency: the location service locks its housing unit
and checks a supplied operation UUID against an existing revision before
evaluating current-version staleness. The UUID serves as the revision primary
key, avoiding a second identifier or schema migration. A matching retry returns
the stored revision; changed payloads return 409. See `GIS_OPERATION_ID.md`.

2026-12-04 offline/mobile decision: when offline record storage is implemented,
it must expire within seven days and purge on expiry. Revoked staff access must
purge local records on the next successful connection; no offline revocation can
be guaranteed before reconnection. An app PIN guards an encrypted IndexedDB
read-only registry copy; the system screen lock is a managed-device condition.
The worker still caches public assets only and never caches protected API
responses. iPhone standalone metadata is present; native Safari acceptance is
pending. See `OFFLINE_RECORDS.md`.

2026-12-04 GIS loading: the workspace uses React lazy routes for the map and
property explorer with a visible loading status. Vite emits separate map chunks;
the service worker still precaches public application assets for offline shell
availability and does not cache protected API responses or map tiles at runtime.

2026-12-04 property conflict review: the client handles a 409 by requesting
the selected property's current housing-location page and displaying it beside
the unsaved draft. The server's revision token remains the concurrency guard.
See `GIS_CONFLICT_REVIEW.md`.

2026-12-03 GPS request hardening: property draft and view-only position requests
catch immediate browser exceptions, guard callbacks by request identity and
retain manual map/coordinate entry on failure. No geolocation result is saved
without an explicit authorized housing-location write.

2026-12-03 direct GIS validation: the housing-location serializer now applies
a pure finite/range WGS84 check before constructing a point. The existing
household route already rejects non-finite inputs. Native GDAL/PostGIS runtime
validation remains pending on a provisioned GIS workstation.

2026-12-03 deployment preflight: Django can opt into trusting an HTTPS header
from a private ingress only when explicitly configured. The ingress must remove
client-supplied forwarding headers. `scripts/check_lan_readiness.py` rejects
obvious development settings before a LAN rollout, but does not provision TLS,
PostGIS, private storage or backups. See `DEPLOYMENT_PREFLIGHT.md`.

2026-12-02 geotagging clarification: property point edits support map selection
or typed WGS84 coordinates. Both preview in the same unsaved map draft and use
the protected housing-location revision write with an expected current revision.
The client records its collection method; server permissions and history remain
authoritative. Device estimates do not claim survey accuracy.

2026-12-02 continuation: `/api/v1/readiness/` checks the primary database with
`SELECT 1` for an authenticated staff request. The PWA connection indicator
uses this protected API; JSON 503 means unavailable, while an authentication
denial shows only that the API was reached. No record data is returned.

2026-12-02 Phase 7 continuation: the map draws a temporary Leaflet circle for
the GPS draft's reported accuracy. It is removed on manual point selection or
cancel and is not persisted as geometry. No official boundary conclusion is
derived from the circle.

2026-12-02 Phase 7: property editor GPS uses a one-time browser geolocation
request to populate a local draft and reported accuracy. The existing explicit
unverified save path retains server permissions and revision checks. No GPS
result is persisted automatically or treated as official boundary validation.

Status: **Proposed; approval required before major implementation**

## 1. Context and constraints

2026-11-30 Phase 6: property-map family rows deep-link to the family registry;
selected families and current database resident memberships link back to
household maps. Historical memberships and local samples do not gain current
map links. See `GIS_PHASE6_NAVIGATION.md`.

2026-11-30 Phase 6: the property explorer reads a selected housing unit's
paginated protected location revisions separately from the current marker
projection. The UI labels superseded records and never uses them as current
points. See `GIS_PHASE6_HISTORY.md`.

2026-11-30 Phase 6: the property explorer offers manual map selection,
correction and separate verification for authorized staff, including properties
without household links. The direct location API requires GIS add/change/view
and housing-unit view permissions; its expected-revision transaction check
protects correction history. See `GIS_PHASE6_PROPERTY_CAPTURE.md`.

2026-11-30 Phase 5: direct housing-location writes now require an expected
current revision ID (or null) and compare it while holding the housing-unit
transaction lock. This aligns the direct route with existing household map
capture, preserves revision history and rejects stale corrections with 409.
See `GIS_PHASE5_VERSION.md` for the client contract and native test limit.

2026-11-30 Phase 5: `gis.summary` computes physical-property and current-location
coverage with one PostgreSQL statement behind a route requiring housing-unit and
location read permissions. This result is internally consistent for that SQL
statement; separate paginated explorer reads remain a loaded view. See
`GIS_PHASE5_SUMMARY.md`. Native spatial acceptance is still pending.

2026-11-30 Phase 4: `GIS_PHASE4.md` describes the property explorer's composition
of existing protected housing, household-map and location-revision APIs. No
new spatial schema or backend service is introduced. Counts describe a loaded
client view; dedicated snapshot/aggregate contracts and native spatial acceptance
remain Phase 5 work. Boundary/geofence and source-approval gates are unchanged.

2026-11-30: Phase 3 responsive UI is authorized and implemented independently
of the pending official-boundary review. `RESPONSIVE_PHASE3.md` records its
online field workspace, keyboard/touch behavior and viewport tests. This does
not enable offline personal-data access, GPS or synchronization.

2026-11-29 scope update: the user supplied an offline-first PWA/GIS master
prompt, initially authorizing Phase 1 inspection/planning. The subsequent
"next" instruction authorized Phase 2 PWA/boundary foundation; see
`PWA_FOUNDATION.md` for the implemented public-shell cache boundary. Its single frontend,
backend, central database and trusted HTTPS LAN deployment target supersedes
the online-only/optional-offline descriptions below. Those sections describe
the earlier baseline, not an implemented offline architecture. See
`OFFLINE_GIS_PHASE1.md` for the proposed staged upgrade and `DECISIONS.md` for
the unresolved offline access and device-loss policies.

BIMS serves one barangay through an online application for authorized staff only
(user confirmed 2026-11-20). PostgreSQL/PostGIS is authoritative and private.
There is no approved resident portal. Offline operation is optional; hosting,
production security review and house-coordinate collection decisions remain open.

Verified workspace/tool snapshot on 2026-11-14:

| Item | Observed state |
|---|---|
| Repository | Only `README.md`; branch `feature/adrian-setup` |
| Git | 2.55.0.windows.2 |
| Node.js | v24.18.0 |
| npm | Present, but PowerShell blocks `npm.ps1`; use `npm.cmd` or approve policy change |
| Python | Launcher present but no Python runtime installed |
| PostgreSQL client | Located under PostgreSQL 18; version verification still required |
| Docker | Not found |
| QGIS | Not found on PATH |
| VS Code | Installed |

This inventory reflects command discovery, not an approved production stack.

## 2. System shape

```text
Authorized staff browsers over the internet
          |
     HTTPS/reverse proxy
          |
  +-------+-------------------+
  | BIMS modular monolith     |
  | React static application  |
  | Django/DRF API /api/v1/   |
  | Domain services + jobs    |
  +-------+-----------+-------+
          |           |
 PostgreSQL/PostGIS   Private attachment storage
          |
 Encrypted local + approved off-site backups

QGIS -> reviewed GeoJSON/staging import -> BIMS (not live production editing)
```

Application assets are bundled with the deployment. Licensed online map services
may be used; locally hosted tiles remain optional. The database binds to a
private interface/network and is never exposed to the public internet.

### Pre-capture extensibility increment

The synthetic foundation now includes versioned `FormDefinition`/`FormField`
records for proposed resident, household, housing, survey, and GIS fields. Drafts
are editable, active versions are immutable, and only new versions can change an
active contract. Residents accept extension values only from an active resident
form; values are validated against the stored types and choices. Fields marked
sensitive require separate read and write capabilities, and resident writes save
an append-oriented revision. These mechanisms do not approve a field, lawful
basis, vocabulary, or retention rule.

Residents, households, housing units, effective-dated memberships/occupancies,
and housing-location revisions use UUID internal keys and non-PII references.
Domain writes produce metadata-only audit events; resident values and coordinates
are not copied into the audit event payload. Resident revision snapshots do
contain profile data and therefore require strict restricted access in a later
review/export interface.

`DJANGO_ENABLE_GIS=true` selects GeoDjango/PostGIS and the housing-location
endpoints. It must remain false until host GDAL/GEOS libraries and the PostGIS
extension are verified. This is only a development readiness gate, not a fallback
that treats nonspatial storage as GIS.

## 3. Modular monolith boundaries

| Django app | Responsibility |
|---|---|
| `accounts` | Custom user, role/permission policy, sessions, account lifecycle |
| `audit` | Append-oriented security and business audit events |
| `profiling` | Residents, identity, verification, duplicate candidates |
| `households` | Households, housing units, memberships, surveys/classifications |
| `health` | Restricted declarations and support needs (separate authorization) |
| `gis` | Boundaries, verified locations, correction history, spatial queries |
| `appointments` | Services, schedules, capacity, appointments, status history |
| `cases` | Complaints, assignments, activities, evidence, restricted workflows |
| `analytics` | Defined aggregate queries/read models; no duplicate source of truth |
| `migration` | Staging, provenance, validation, reconciliation, import batches |
| `common` | Narrow shared primitives; not a dumping ground for domain logic |

Cross-domain changes use application services and database transactions. Views
handle transport concerns, serializers validate representations, services own
workflows, and models/constraints protect invariants. Domain apps must not query
restricted tables merely for UI convenience.

## 4. API conventions

- Root: `/api/v1/`; JSON with UTF-8; OpenAPI generated and validated.
- Session authentication for the same-origin staff UI; mutating requests require CSRF.
- Default deny permissions at endpoint and object/queryset level.
- List endpoints use pagination, allowlisted ordering/filtering, and bounded search.
- Errors use a stable envelope with code, message, field errors, and correlation ID.
- Dates are ISO 8601; instants are timezone-aware and stored in UTC; barangay display
  uses `Asia/Manila`. Date-only civil facts such as birthdates remain dates.
- Optimistic concurrency (`updated_at`/version or ETag) should protect high-conflict edits.
- Reference numbers are unique, non-sequential where practical, and contain no PII.
- Responses serialize only authorized fields; redaction in the browser is insufficient.

## 5. Authorization model

Roles are job-function bundles, not the source of truth. Permissions are named
capabilities (for example `profiling.view_resident`, `health.view_declaration`,
`cases.view_restricted_case`, `exports.export_resident_data`). Querysets are
scoped before serialization. Case assignment and sensitivity may add object-level
policy. Break-glass access, if approved, requires a reason, short duration,
notification, and prominent audit review.

The detailed proposed matrix belongs in `ROLE_PERMISSION_MATRIX.md` during the
architecture approval pass; role labels alone must not grant sensitive access.

## 6. Data and integrity

- UUID/internal keys plus separate human reference numbers.
- PostgreSQL constraints for uniqueness, valid time ranges, and compatible states.
- PostGIS `Point` locations use an approved SRID; retain original/source CRS metadata
  during import. Add GiST spatial indexes only to verified geometry columns queried.
- Historical tables are append-oriented/effective-dated. Corrections add superseding
  records or explicit audit history rather than silently erasing provenance.
- Attachments store metadata in PostgreSQL and bytes in private storage, with random
  server-side names, MIME/signature inspection, size limits, hashes, and malware
  scanning strategy. Downloads pass authorization and audit checks.
- Analytics query canonical tables using versioned metric definitions and effective dates.

## 7. Online staff deployment

The target is an HTTPS staff application behind managed ingress or a reverse
proxy, with private application processes, PostgreSQL/PostGIS and attachment
storage. Select hosting, domain, deployment region, operating environment,
monitoring, backups and recovery procedures before rollout. Current localhost
commands remain for development and are not a production deployment.

Internet staff access is authorized in scope; production requires a corresponding
threat model and verified access controls. Do not expose Django's development
server or PostgreSQL directly. Privileged remote administration needs a separately
controlled channel with appropriate authentication and logging.

## 8. Security and privacy architecture

- Environment-provided secrets, encrypted backups, least-privilege service accounts.
- HTTPS using valid production certificates; secure, HttpOnly,
  SameSite cookies; CSRF; CSP and other response headers.
- Rate-limit authentication and costly/export endpoints; alert on abuse patterns.
- Structured logs exclude sensitive payloads and use correlation IDs.
- Audit reads/exports of sensitive records as well as modifications.
- Separate privacy/legal approval is required for field collection, processing
  purpose/lawful basis, notices, sharing, retention, disposal, and incident response.

## 9. GIS workflow

The authorized Payahan map increment is documented in [GIS.md](GIS.md).
The property dashboard also loads a permission-gated registry breakdown from
recorded labels. HousingUnit stores an optional `purok_sitio` independently of
Household and Resident labels. Families use their active household's label.
These are separate live ORM counts, not a consistent snapshot or spatial
classification. Empty labels appear as Not recorded; official geographic
counts remain unavailable without reviewed boundary data.
Leaflet renders licensed real tile layers and an unchanged, provenance-bearing
HDX polygon labeled indicative. The user-supplied initial center is preserved
even though it lies outside the published polygon extent. Household links use
effective occupancies and existing PostGIS point revisions; the frontend keeps
database household locations explicitly separate from session-only profile
fixtures. Local licensed XYZ files can be served over the LAN. GIS saves remain
gated on verified native dependencies; online providers are optional basemaps,
not dependencies of local household storage.

1. Inventory paper map provenance, scale, date, authority, condition, and usage rights.
2. Scan at an archival quality and preserve the untouched master plus checksum.
3. Obtain approved control points from an authoritative source; select CRS with a GIS reviewer.
4. Georeference in QGIS and record transformation, residual/error metrics, and operator.
5. Digitize boundary/purok layers separately; validate topology and attributes.
6. Field-validate disputed features and house locations using the approved collection method.
7. Export reviewed GeoJSON to staging, validate CRS/schema, and approve before canonical import.
8. Serve licensed local base resources; label synthetic development layers prominently.

No paper-map feature becomes “official” merely through digitization.

## 10. Quality attributes and verification

- Automated tests at service, constraint, API authorization, component, and workflow levels.
- Restore drills prove backups; backup creation alone is not evidence.
- Online deployment acceptance tests HTTPS, authorization, session security,
  private database/storage access and recovery. Offline map checks are optional.
- Dependency assets are checked for accidental CDN/network calls.
- Load targets await record-volume/concurrency discovery; benchmark representative datasets.
- Accessibility checks combine automation and keyboard/screen-reader review.

## 11. Recommended implementation order

1. Approve requirements, vocabulary, data owners, decisions, and access model.
2. Establish toolchain, repository safeguards, CI, environment validation, custom user,
   audit foundation, and PostgreSQL/PostGIS migrations.
3. Implement profiling core in vertical slices: resident -> housing/household -> membership
   history -> survey, including permissions, tests, and migration staging.
4. Implement GIS provenance and optional verified locations after collection policy is approved.
5. Implement staff-only appointments and its approved capacity semantics.
6. Implement complaints only after legal workflow, confidentiality, and retention review.
7. Add versioned analytics from accepted definitions; do not create a parallel data store early.
8. Conduct migration rehearsal, privacy/security review, performance/accessibility testing,
   backup restoration, online deployment/access testing, training, and UAT before go-live.

## 12. Safe work before approval

Safe now: review these documents, name stakeholders, inventory data and paper maps
without ingesting personal data into source control, prototype synthetic schemas,
evaluate hardware/network constraints, and verify compatible dependency versions.

Requires approval: major scaffolding, finalized schemas, real-data migration,
coordinate collection, case workflow, retention automation, deployment topology,
production internet exposure controls, and production procurement.


2026-12-08 GIS frontend redesign: a compact header and four summary cards precede
a responsive directory/map/details workspace. Existing protected APIs and service
contracts are composed without backend changes. OSM is still the sole online
basemap; boundary provenance and pending official validation remain visible.
Offline form steps and expandable previews are presentation-only changes.
See GIS_WORKSPACE_REDESIGN.md.

2026-12-08 mobile field composition: App gates `/field/map` independently of viewport
size, then lazy-loads MobileFieldWorkspace. OfflineRecords supplies its guarded
unlocked copy through a render callback; useFieldLocationDraft shares the prior
one-shot draft controller. Public shell chunks remain cacheable, private API data
remains excluded. Existing LocationSync is unmounted on tabs/lock; manual upload
requests are now aborted on screen removal. See MOBILE_FIELD_WORKSPACE.md.

## 2026-12-09 - Frontend session and field integration

The session query consumes AbortSignal. Identity or health-workspace changes
cancel/remove private query cache entries before the next workspace renders;
workspace keys isolate account-owned component/provider state. Session signals
and identity changes cancel direct in-flight API work through shared controllers,
while preserving caller abort signals. A canceled CSRF read cannot start its
subsequent mutation. These guards cannot undo a request already committed by the
server; unconfirmed location commands retain UUIDs for safe explicit replay.
Domain HTTP 401 responses request identity revalidation; ordinary permission 403 responses do
not trigger recursive login checks. Session and offline-copy lifecycle signals
contain only opaque nonces. Storage-event delivery is best effort; periodic
and visibility checks remain. This is UI lifecycle protection, not authorization.

Encrypted preparation can be canceled before vault replacement. Envelope
comparison, PIN reservations, seven-day expiry, queue UUIDs and expected revisions
remain unchanged. Manual deletion/sign-out now require an application-level loss
acknowledgement. Conditional expiry avoids deleting a replacement envelope.

Housing directory search composes existing DRF search/is_active pagination.
Housing-to-field links use /field/map?property=<housing UUID>. Mobile conflict
comparison reads the existing protected current-location API, and explicit draft
discard reloads the property; no automatic rebase or merge is introduced.
Native/server contracts, offline projections and database schema are unchanged.

## DEP05 Railway cloud demonstration source (2026-12-13)

User authorizes source packaging and isolated validation for the academic demo.
The separate runtime profile, single-service Caddy/Gunicorn topology, private
volume gate, migration check and operator procedures are in
[DEP05_RAILWAY.md](DEP05_RAILWAY.md). Local deployment remains independent.
This does not establish cloud, device, privacy or production acceptance.

## 2026-12-19 - Batch 1.1 activation eligibility and acceptance

AccountAuthorization.initial_activation_pending (migration 0006) distinguishes
eligible provision/recovery-in-progress from review-required inactive accounts.
Deactivation and role-change disable clear it; both temporary issuance and token
recovery deny ineligible inactive targets under the existing administration lock.
No reactivation route or authorization migration. Owner-confirmed lifetime and
private handoff policy supersede the proposed Batch 1 wording. Resident error
focus uses a layout effect to close the observed DOM/passive-effect gap. See
ACCOUNT_SECURITY_BATCH1_1.md for source/evidence and isolated test infrastructure.

## 2026-12-20 - Account security Batch 1.2

Explicit AccountAuthorization inactive classification and shared lifecycle guards
separate pending initial activation from deactivation, role-change and historical
review. Controlled operational reactivation composes the existing administrator
advisory lock, current capability/session enforcement, shared MFA account/IP limits,
fresh-code replay protection and atomic success auditing/credential issuance.
System administrator lifecycle recovery remains separately reviewed.

For production auth/administration exception reports, the configured credential
filter suppresses all traceback locals and submitted forms, including copies in
framework frames outside endpoint decorators. Stack locations are retained; error
messages, custom logs and telemetry must remain credential-free independently.
No deployment setting, HTTPS policy or dependency changes. See
[ACCOUNT_SECURITY_BATCH1_2_FINAL.md](ACCOUNT_SECURITY_BATCH1_2_FINAL.md).

## 2026-12-20 - BIMS-B01.2-CLOSE denial audit transactions

Expected reactivation business denials now carry only a fixed category and an
optional already-verified User. The API catches that signal only after the
existing execute_service and nested mutation atomic blocks have rolled back,
then persists one accounts.admin.reactivate_denied event in a separate atomic
block. Success MFA/grants/password/lifecycle/revision/audits remain indivisible.
The current configuration does not enable ATOMIC_REQUESTS; do not wrap this
request in a new enclosing rollback boundary without reviewing audit durability.

Metadata is limited to category and target_attribution. Categories are
mfa_rejected, target_ineligible and target_unavailable. A missing/protected lookup
anchors the required audit target fields to the verified issuer, labeled issuer;
it never fabricates a target or saves the submitted target ID. Actor/correlation
use the existing authenticated request and audit context. Denial-audit write
failure rolls back its insert, logs a fixed credential-free operational message
and returns private/no-store 503. Other infrastructure failures are not denials.
No new audit model, retention policy, dependency, API payload or migration.

## Staff identity onboarding - BIMS-B02-IMPLEMENT

The approved staff workflow now separates identity creation, first operational-role
assignment and temporary credential issuance. User is canonical. Managed status is
AccountAuthorization existence, not role truthiness; role may be NULL only for the
staff_identity provisioning cohort. Existing rows receive compatibility origin
existing. Supported subsequent writers preserve origin. Migration 0008 checks the
role/origin combinations and NULL-role pending prohibition without changing 0001-0007.
Its first reverse operation refuses after any staff-origin or NULL-role use.

staff_identities owns atomic identity/first-role services. Both serialize through
the established administration lock, validate trusted actor/capability and lock
targets before mutation. First assignment and existing role change require canonical
decimal-string target revisions. Identity creation never assigns a role; assignment
never creates credentials. NULL-role deactivation and legacy group mutation deny.

Shared lifecycle Python/SQL predicates require assigned recognized roles for managed
authentication/recovery. New-origin activation-token issue/completion is unavailable
before first password change; existing token and administrator recovery remain.
An explicit validated managed session contract prevents NULL-role legacy/frontend
offline fallback. No operational endpoint/capability policy or legacy conversion is
introduced; managed operational isolation remains after mandatory password change.

Directory status/action predicates use SQL CASE/EXISTS before filters/counts/pages.
New initial_credential_eligible is distinct from ordinary temporary reissue/recovery.
First-role success audit is atomic with state; its bounded denial signal exits the
mutation transaction before one API writer records a separate durable audit. Audit
outage produces fixed private/no-store 503. Existing reactivation auditing is intact.

See [Batch 2 implementation/acceptance](STAFF_IDENTITY_BATCH2_ACCEPTANCE.md) for actual
test status, API contracts, migration limits and final provenance. No operational
migration or deployment is implied by implementation source or disposable validation.
