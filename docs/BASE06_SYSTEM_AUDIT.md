# BIMS comprehensive development audit — BASE-06

Date: **2026-12-13, Asia/Manila**. Branch: `feature/categorized-navigation`.
Inspected HEAD: `634c92605ca785e456202c28f25939302264fb11`, **plus the current
uncommitted/untracked source**, including SEC-01/01B, resident design and lifecycle
scripts. This is an audit/planning handoff, not an implementation or deployment.

## Executive assessment

BIMS has a substantial staff registry, GIS, encrypted field queue and local
development foundation. It is **not functionally complete across the SRS and is
not production-ready**. The reported **77.5% is the ten-phase offline/GIS upgrade
score**, not a whole-BIMS score. Appointments, cases and general migration staging
are missing; health capture has backend primitives but no operational UI. Social
assistance and editable administration/settings are not approved production
workflows merely because navigation or explanatory pages exist.

Prior accepted evidence: **616 backend tests**, **466 frontend tests**, and
**18 platform-specific lifecycle cases (9 Windows + 9 Debian)**. BASE-06 did not
rerun those suites or obtain new live/device acceptance. It inspected their test
source and reports and performed new static/document consistency checks only.
Existing lint/format, schema-runner, manifest and deployment findings remain.

Deliverables:

- [Requirement summary matrix](REQUIREMENTS_COMPLETION_MATRIX.md) and
  [full CSV](REQUIREMENTS_COMPLETION_MATRIX.csv): every one of **58 SRS IDs**, plus
  **18 clearly distinguished extension/scope IDs**, with all 13 requested
  evidence/path/test/gap/risk/dependency/task/acceptance/approval fields.
- [Master execution roadmap](DEVELOPMENT_COMPLETION_ROADMAP.md): dependency-aware
  tasks, priorities, affected subsystems, tests, exit criteria and authorization
  gates. It does not authorize those tasks.
- [UI/action inventory](BASE06_UI_WORKFLOW_AUDIT.md).
- [Inspected-file inventory](BASE06_INSPECTION_INVENTORY.csv): documentation,
  source, migrations, tests and configuration metadata. No environment/private
  configuration content was read or exported.

Recommended first implementation: **B06-REG-01**, an isolated regression and
small fix for the already-approved one-open-membership invariant. Frontend
Retry-After work can proceed independently after its own authorization.

## Authority and requirement interpretation

SRS and ERD are explicitly drafts. They record intended system requirements, not
blanket permission for real-data use or every later module. Dated user approvals
in DECISIONS and specific handoffs authorize current slices. BASE-06 authorizes
only inspection/documentation. The matrix preserves that distinction:

- Approved current slices: staff sessions/roles, core persisted registry and
  relationship services, family registry, supplied KP PDF packet, existing dated
  health assessment API, native GIS/capture/evidence slices, dedicated field UI,
  seven-day PIN-encrypted copy, explicit foreground location queue/sync and local
  recovery/lifecycle work.
- Requirements needing decisions: household heads/co-heads, detailed survey
  observations/vocabularies, duplicate resolution, archive/restore semantics,
  export/disclosure policy, appointment capacity, case/legal/evidence rules,
  beneficiary data and editable administration scope, production/device/privacy
  operations.
- Explicitly excluded/unapproved: public portal/booking, payments, relief
  operations, automatic certificate issuance/fees and background uploads. Do not
  add them to fill a progress percentage.
- The 2026-11-29 offline-first central staff PWA/LAN HTTPS decision supersedes
  older optional-offline/online-only sentences in SRS and architecture. OSM-only
  rendering supersedes historical multi-provider UI plans. An indicative outline
  is not an authoritative boundary. Planner activation is not legal/field approval.
- OPN-006 is **partly resolved**: the 2026-11-24 service workflow approves one open
  household membership per resident and one open housing assignment per household;
  head/co-head rules remain unresolved. Do not re-open the settled invariant or
  falsely mark the whole decision closed.
- Health access is explicit. `assign_staff_role` deliberately adds Health
  Administrators to the specifically approved barangay bundle, documented in
  HEALTH_ACCESS; this is not generic superuser access or a newly discovered leak.

## Source-based module assessment

Tests listed here were inspected, not freshly executed in this audit. Migration
presence and route existence do not establish a complete operator workflow.

| Module | Actual implementation and integration | Acceptance/missing behavior and primary tasks |
|---|---|---|
| 1 Authentication/authorization | `accounts.User` from migration 0001; session/CSRF views, settings, StrictModelPermissions, explicit health groups and database-backed GIS capabilities; App/session lifecycle guards. `accounts/tests.py`, test_staff_roles/test_access and App.access tests cover boundaries. | Live HTTPS session/device acceptance; full role/action/object matrix, account revocation and security event coverage. SEC-01/02, QA-02. |
| 2 Dashboard | `common/overview.py` derives resident, household, family, housing, age, water/sanitation, quality and recorded-location totals; Dashboard.tsx reads protected aggregates. Tests: common/tests, Dashboard.test. No separate dashboard model is needed. | Not full appointment/case/program dashboard; age 75+ policy pending; several queries/whole-population loops; not an atomic snapshot of separate endpoints. GOV-03, REP-01, PERF-02. |
| 3 Residents | Resident/ResidentRevision, typed fields, legacy-compatible migration chain, private validated photos, serializer/domain snapshots, CRUD/verify/duplicate-check APIs; current details/forms and archive/restore UI. Profiling tests, profile-field tests and resident browser harness. | API permits absent/null new birthdate although UI requires it; all-page loading/local table pagination; raw archive flag versus relationship history; metadata lost-update contract; authoritative duplicate-review integration. REG-02/03/04/05/06/07, UI-01. |
| 4 Households | Separate Household, Membership and Occupancy; dated assignment/end/transfer/move services, server permissions and historical-field validation; persistent shared Profiling editor/relationship controls. Tests: household tests/workflows/families. | Future-open/backdated one-open check gap and inconsistent stable-parent locks; raw active flag has no equivalent archive transition; head rules unresolved. REG-01/02/08; pagination REG-05/06. |
| 5 Families | Family migration/model with immutable household and case-insensitive household-label uniqueness; API, dated reassignment and FamilyRegistry create/rename/archive/restore/member links. New households receive Family 1. | Full-page family/member/household loading; archive/current membership and concurrency acceptance; do not infer kinship or head. Existing tests test_families/FamilyRegistry; REG-01/02/06, QA-02. |
| 6 Housing units | Existing lifecycle service **already** locks housing rows, blocks archive with current/future occupancy, preserves history, guards deletion with occupancy/GIS history, requires permissions/audits and rejects raw is_active transitions. Metadata edit and lifecycle UI; directory already server-paged. Tests test_lifecycle, GIS housing lifecycle and HousingRegistry/editor tests. | Unused-row hard delete remains permitted and needs policy reconciliation; direct-occupant/race/verification/lifecycle acceptance; metadata last-write-wins; buildingUse is not persisted and property_type is a different field. HSG-01/02, REG-07, OFF-01. |
| 7 Barangay forms | PrintableForms maps **27** KP entries (including 20-A and 20-B) to supplied blank PDFs, with search, open, download and print; Form 9 is one two-page PDF. Separate FormDefinition/FormField planner API is not certificate issuance. | Source fidelity/print/device acceptance and asset rights review; no issuance/population/fees/legal workflow authorization. PrintableForms tests assert 27 entries. UI-01, SEC-04; issuance stays out of scope. |
| 8 GIS/property mapping | HousingLocation point revisions; guarded boundary/activation/validation models and migrations 0001–0004; services, serializers, protected endpoints, property explorer, history/verification and explicit geographic-status UI. Numerous native and frontend GIS tests. | Official geometry/license/policy/scope/grants and populated-upgrade/metric/concurrency/live acceptance. All-page property loading and lifecycle-aware queue decisions. GIS-01/02/03, PERF-02, OFF-01. |
| 9 Household mapping | `households/map_views.py` maps effective occupancy to physical housing; permissions, paginated server directory, location source/accuracy, ambiguity for multiple occupancies and staff capture bridge. MapPage/HouseholdLocation and tests. | Per-household occupancy/location queries; first current location selected if duplicate legacy revisions exist; browser all-page callers and physical multi-household/map navigation acceptance. REG-05/06, PERF-02, QA-02. |
| 10 Mobile field operations | Dedicated /field/map, online protected property selection, GPS/manual proposal, review and explicit local queue; Field workspace prepares copies and exposes sync. Synthetic browser coverage at multiple widths. | Actual Android/iPhone trust, install, GPS, backgrounding and field procedure; offline property identification remains intentionally limited to approved references. QA-02, OFF-03. |
| 11 Offline/synchronization | AES-GCM IndexedDB envelope, PBKDF2-SHA-256 600000 iterations, 8–16 digit PIN, five-failure erasure, seven-day expiry, owner reconciliation and visibility lock; stable UUID/expected-location queue, manual foreground retry and per-property conflict blocking. Many vault/queue/sync tests. | No housing lifecycle epoch; archive/restore behavior needs approval; no specific Retry-After UX; physical multi-device/storage-pressure/clock/device-loss/reconnect acceptance. OFF-01/02/03, GOV-02, QA-02. |
| 12 Health | HealthAssessment migration/model, create/list/retrieve only, bounded optional dated notes, explicit group permission, future-date validation and creation audit. Health-only middleware denies general registry access. | HealthWorkspace only confirms access; API returns capture_available=false. No approved minimal person picker or capture UI; production privacy/correction/retention policy pending. HEA-01/02. Tests are not proof of a clinical production workflow. |
| 13 Social assistance | Routed ModuleReadiness screen; no beneficiary/enrollment/eligibility model, migration, service or endpoint. | Requires official source, verification/minimization/counting rules and explicit implementation scope. Do not infer 4Ps membership from household data. GOV-01; no invented implementation milestone. |
| 14 Reports/analytics | Protected overview and GIS recorded-label breakdown; Reports downloads six aggregate metrics as browser CSV. GIS breakdown uses repeatable-read when it owns transaction and reports actual snapshot consistency. | Dedicated export permission/audit absent; detailed reports, suppressed small cells and future-domain totals need approval. SEC-03, GOV-03, REP-01. common/GIS snapshot and Reports tests exist. |
| 15 Audit/activity | AuditEvent identifiers/actor/time/correlation, domain signals and explicit services; read-only metadata-free API; server paging/date/staff/action filters, safe deep links, cancellation and stale-feed clearing in ActivityLog. | Auth views have no explicit login/logout/failure events; exports/sensitive reads not comprehensively audited; GIS-specific DB protections are not all-audit immutability. SEC-01/03/04. Audit and 13-case frontend evidence exists. |
| 16 Staff administration | User/groups/permissions and hidden-password CLI creation/role assignment with validation and auditable role changes; inactive login rejection. No registered general staff API or UI. | An authorized deactivation/revocation/password/privileged procedure must be completed. A general administration GUI requires a separate scope decision. SEC-02, GOV-01. |
| 17 System settings | WorkspaceSettings provides record/offline/device/access guidance and links. Runtime settings come from private environment. | No editable settings model/API. Informational page is valid for current scope; configuration GUI/business controls are not silently required or approved. GOV-01 if needed; UI-01 for content consistency. |
| 18 Import/export | Narrow safe synthetic seed_demo command, draft-only boundary import and aggregate CSV; conceptual ERD includes staging entities. | No general ImportBatch/StagingRecord/reconciliation/promotion domain. Seed_demo is not a migration tool. DAT-01/02, SEC-03; operational import/cutover approval required. |
| 19 Security/privacy | Default-deny model APIs, explicit sensitive domains, secure-cookie/no-store controls, validated private JPEG storage, authenticated restricted Redis limiter, exception isolation and security checks. | Named privacy/retention/incident owners, production least privilege, dependency/license review, ingress/body/resource limits, monitoring/custody and disclosure decisions. GOV-02, SEC-02/03/04, OPS-03. No fresh CVE claim is made. |
| 20 Performance/scalability | Server pagination defaults 50; housing and activity directories request pages; SQL GIS coverage and snapshot projections exist. | Other loaders drain pages; overview loops over population, household map has N+1 work, family UI repeatedly scans loaded memberships. No approved load budgets or representative acceptance. PERF-01/02, REG-05/06. |
| 21 Deployment/maintenance | Working Windows+Debian development environment, private Caddy static demo, pinned native launcher, isolated PostGIS/Redis checks and lifecycle locks. Synthetic DB/spatial/media recovery tools. | No approved supervised production deployment or full encrypted coordinated BIMS recovery. Schema runner lacks isolated Redis configuration; manifest MIME unresolved, lint/format findings, HSTS/redirect warnings; no .github workflow directory found. OPS-01..04, QA-01, REL-01. |
| 22 Appointments (SRS) | Only draft requirements/conceptual ERD and unused demo/catalog declarations. Installed apps, migrations, API router and staff routes contain no appointment domain. | APT-001..006 not delivered. Capacity/hours/resource/transition decision then authorized complete vertical slice. APT-01/02; public booking excluded. |
| 23 Cases (SRS) | Only draft requirements/conceptual ERD and supplied blank KP forms. No Complaint/CaseParty/CaseActivity/evidence domain or API. | CAS-001..006 not delivered. Legal/party/access/retention/attachment rules before implementation; do not invent deadlines. CAS-01/02. |

## Functional defects, policy gaps and operational risks

P0 below denotes a release gate, not evidence of an active compromise. Source
findings are explicitly distinguished from runtime reproductions and owner gaps.

| Finding | Evidence / confidence | Consequence and next action |
|---|---|---|
| F01 One-open membership coverage / P1 | `households/services.py:assign_resident` checks open rows only with valid_from <= proposed effective_date; model has date/type checks but no open-membership uniqueness. Current workflow tests cover a second ordinary current assignment, not the future-open/backdated case. **Static code-path finding; isolated DB reproducer pending.** | A later open segment can escape admission review; use REG-01 to reproduce and reject invalid transitions consistently. No automatic repair of existing records. |
| F02 Active participant/archive enforcement / P1 | Serializer-filtered residents/households/families can become stale; assign locks a resident but does not re-check its archived state; transfer does not share the same stable-parent lock. Resident/household flags are ordinary PATCH fields. Profiling.remove closes local relationship state while persisted archive is a flag change. | Re-read under locks and decide server block-versus-explicit-close policy; do not assume a UI relationship change persisted. REG-01/02. |
| F03 New birthdate boundary / P1 | Resident model birth_date is nullable/blank and serializer validates future dates without create-only requiredness; UI requires it for new records. **Static contract mismatch, not a new live request test.** | Direct clients can bypass UI requiredness; REG-03 preserves legitimate legacy nulls while enforcing new-profile contract. |
| F04 Housing lifecycle / P1 policy/acceptance | Archive/restore/delete guards and tests already exist. Unused units can still be physically deleted; restore changes active flag without changing a lifecycle revision. | Do not report guards absent or call all deletion unsafe. Resolve unused-record policy, race/verification coverage and lifecycle semantics; HSG-01/OFF-01. |
| F05 Offline archive/restore / P1 decision | PendingLocationCommand contains operation_id, housing_unit and expected_location, not a housing lifecycle token. record_housing_location checks matching UUID replay before active state; new commands check current is_active and location revision. | Exact committed replay is not a fresh write. A new old command after restore can pass unchanged expected_location; whether to permit it needs a policy/contract decision. OFF-01; no silent discard/rebase. |
| F06 Rate-limit UX / P1 | Server returns 429/Retry-After; generic adapter has a 429 sentence, but api.ts has no shared cooldown; locationRetry only retries network/502/503/504 and stops on 429. SEC01 documents retained queue. | Current data safety is preserved, but staff receive poor wait guidance. OFF-02 must cover readiness/session/CSRF/upload and never auto-upload. |
| F07 Bounded lists / P1 | residentApi.loadResidents, householdApi loaders, FamilyRegistry.all and gis/properties.readPages drain pages; Profiling slices locally. HousingRegistry already sends page/search/status. | Do not add cosmetic pagination or regress the already-paged housing screen. REG-05/06 then measured PERF-02. |
| F08 Large datasets / P1 | Overview iterates birthdates/household sizes; household_map_row queries per household; household location reads .first() when duplicate current revisions exist. No approved targets. | Establish budgets and query/latency evidence; return review state for ambiguity rather than arbitrary point. PERF-01/02. |
| F09 Export/security-event audit / P1 | Reports downloads a Blob from overview data; there is no export request/audit. Login/logout views call auth helpers without explicit events; domain audit signals do not cover them. | Approve dedicated export/event contracts, avoid PII in audit, and test failures/permissions. SEC-01/03. |
| F10 Metadata concurrency / P2/decision | ResidentRevision preserves snapshots but metadata writes have no expected version; housing editor's existing handoff explicitly acknowledges last-write-wins. | Decide where optimistic conflict checks are required; do not claim history prevents lost updates. REG-07. |
| F11 Ingress trust / P0 release | BASE-04 actual probe: Caddy replaces tested spoofed XFF and forces HTTPS; Vite preserves supplied XFF/XFP. Trusted rate-limit proxies remain empty. | Keep Vite loopback-only. Do not enable trusted proxy networks until chosen production path sanitizes headers and is explicitly approved. OPS-03. |
| F12 Manifest MIME / P1 delivery | Prior BASE-04 HTTPS manifest was 200, valid JSON, but no Content-Type observed; sw.js was JavaScript. No fresh probe made in BASE-06. | Explicit application/manifest+json and real browser/worker acceptance; no storage deletion. OPS-02. |
| F13 Standalone schema runner / P1 | --schema invokes check --deploy with an isolated config lacking Redis URL; E902 previously stopped it. Secure native read-only OpenAPI validation passed separately. | Configure isolated security dependencies rather than bypassing checks or using live secrets. OPS-01. |
| F14 Lint/format / P2 | Prior BASE-04: 10 GIS Ruff findings in multi_device_acceptance.py/validation_api.py/test_validation_api.py and 72 frontend files needing formatting; no lint/test:e2e scripts. | Scoped maintenance separate from functional changes. QA-01. Not newly executed counts. |
| F15 Native migrations/recovery / P1 release | Published GIS 0002 retained, state-only 0003 and irreversible hardening 0004 with fixed search paths; fresh/empty upgrade tests exist. Populated operational upgrade and full recovery remain pending. | Preserve published files; rehearse populated synthetic upgrades/backup recovery before any operational migration. GIS-03, OPS-04. |
| F16 Production hardening/recovery / P0 | Development uses runserver/WSL/admin database role and a private internal-CA demo. Existing W004/W008; production host/roles/supervision/backup custody/objectives not accepted. | Do not deploy development configuration. OPS-03/04 with privacy/operations approvals. |
| F17 Missing authoritative datasets / external | Boundary policy/scope/grants not operationally accepted; hazard manifest currently has zero layers. Renderer/tests and boundary services exist. | Source acquisition and review, not invented data or weakened permissions. GIS-01/02/04. |
| F18 Device/privacy/accessibility / P0 release | Android/iOS records explicitly pending. Desktop synthetic harness cannot enforce OS screen lock, immediate disconnected revocation, browser eviction prevention or hostile clock rollback. | Managed-device/privacy response and actual device/assistive-tech acceptance. GOV-02, QA-02/03, OFF-03. |
| F19 Stale documents/scaffolds / P2 | ERD lists unimplemented entities; old health/native/offline reports describe superseded states; ModuleReadiness has unused family/forms descriptions despite current routes overriding them. | Use actual router/source and dated precedence; do not mistake unreachable stale copy for current missing family/KP functionality. GOV-01/QA-01. |

## Completion reconciliation

Original method: ten upgrade phases, each four equally weighted checkpoints;
each checkpoint can earn 0, 0.5 or 1. This yields denominator **40**, not a new
weighted sum of the 76 audit rows. The original rows are in
IMPLEMENTATION_STATUS.md under “Weighted completion”.

| Original phase | Retained credit | Residual scope |
|---|---|---|
| 1 Inspection/planning | 4/4 | Original scoped planning accepted |
| 2 Boundary/PWA foundation | 3.5/4 | Official boundary data/review |
| 3 Responsive UI | 4/4 | Synthetic implementation credit; physical acceptance separate |
| 4 GIS dashboard | 3/4 | Official layers/authoritative metrics |
| 5 Models/APIs | 3/4 | Official data/operational contract acceptance |
| 6 Registry integration | 3.5/4 | Physical capture/verification acceptance |
| 7 GPS/geofencing | 3/4 | Official boundary/tolerance/operational evidence |
| 8 Offline data/maps | 2/4 | Managed devices/reviewed data/native device evidence |
| 9 Synchronization | 3/4 | Multi-device/network/operational acceptance |
| 10 Security/QA/deployment | 2/4 | Devices/accessibility/rollout/recovery |

**4 + 3.5 + 4 + 3 + 3 + 3.5 + 3 + 2 + 3 + 2 = 31.**
**31 / 40 × 100 = 77.5%.** Earlier **78.75% = 31.5/40** used a numerator 0.5
higher than those rows. The historical correction is **−1.25 percentage points**;
it removes no code or accepted work. BASE-06 retains **77.5%, change from current
baseline 0**. Original weights are unchanged, and no fresh checkpoint acceptance
has occurred. Findings do not silently rescore historically credited slices;
affected acceptance owners should review them when the corresponding task closes.

No approved weighting spans all SRS domains and production gates. Therefore
**whole-system functional completion and production readiness are not quantified**.
Do not infer “22.5% effort left” or “77.5% production-ready.” Row status counts
are lookup statistics, not completion percentages.

## Execution, checks and preservation

The audit enumerated/read repository documentation and source/test/configuration
text, indexed Python classes/functions and checked their AST syntax without
importing Django, loading private environments or connecting to infrastructure.
It traced the router, installed apps, model/migration chains, key service and
serializer paths, frontend route/action/loader/error handling, tests and dated
acceptance reports. Inventory labels distinguish read/indexed material from
manually traced critical paths; absence claims are based on router/app/migration
and source searches, not merely missing screenshots.

New checks: exact SRS-ID coverage, required CSV columns/status values, referenced
source/test paths, roadmap task references/dependencies, original score arithmetic,
local documentation links, Python source parsing and unchanged-source fingerprints.
Final results are recorded in the status handoff. Missing `.github` and initially
guessed housing helper filenames were resolved through actual file inventory;
housing uses HousingRegistry/HousingLifecycleControls, not the nonexistent guessed
api.ts/lifecycle.ts files. Those failed reads are not implementation evidence.

No operational tests, live API calls, service restarts, migrations, record changes,
private-config reads/edits, security-policy changes, application edits, builds,
dependency installation, commits/pushes/merges/branch switches or discards were
performed. Existing frontend/backend/artifact/editor/backup work was preserved.
The runtime and physical-device evidence remains the earlier dated baseline,
not a new BASE-06 acceptance run.

## Decisions requiring approval

Product/business: exact production capture dictionary, head/co-head replacement,
archive/restore and unused housing delete semantics, lifecycle-aware queued-command
policy, metadata conflict policy, survey resumption, beneficiary scope and the
minimum authorized account/settings interface. Appointment owner: services,
hours/resources/capacity/transitions. Legal/case owner: jurisdiction, transitions,
party access, deadlines if applicable, evidence/custody and retention. Privacy/data
owners: processing/notices/PIA, health purpose, export formats, disclosure/staleness,
75+ band, retention/device-loss and migration reconciliation. GIS/data owners:
authoritative licensed datasets, CRS/accuracy/tolerance/scope and separate approval/
activation. Operations/security: volume/concurrency budgets, production topology,
privilege/ingress trust, certificates, backup objectives/custody and supported
devices. Release owner: pilot/UAT/training/support and explicit rollout authority.

Only the affected task waits for its decision. Registry history regression,
frontend 429 UX and isolated schema-runner repair need not wait for case rules,
an assistance registry or authoritative geography. See the roadmap's parallel lanes.
