# GIS interface finalization trace (2026-12-08)

## 2027-01-02 Optional modules — Surveys & Utilities (PRO-009/010) + Social Assistance (SCOPE-004)

- `PRO-009/010`: `backend/surveys/` (`HouseholdSurveyObservation`, migration
  `0001_initial`, `/api/v1/survey-observations/`, separate `verify` action) and
  `frontend/src/features/surveys/` wired at `/surveys` in `Workspace.tsx`.
- `SCOPE-004`: `backend/assistance/` (`AssistanceProgram`, `ProgramEnrollment`,
  `ProgramEnrollmentHistory`, migration `0001_initial`,
  `/api/v1/assistance-programs/`, `/api/v1/assistance-enrollments/`) and
  `frontend/src/features/assistance/` replacing the `/social-assistance`
  placeholder in `Workspace.tsx`.
- Evidence: Ruff `check .` (**0 errors**), `manage.py check`,
  `spectacular --validate` (**0 warnings, 0 errors**), isolated PostgreSQL 16
  (`assistance/test_assistance.py` 2/2, `surveys/test_surveys.py` 3/3),
  frontend Prettier, `tsc --noEmit`, Vitest (`SurveysPage.test.tsx` 1/1,
  `SocialAssistancePage.test.tsx` 1/1, `a11y.phases.test.tsx` 7/7 = **9/9**),
  and production `vite build` (8.50s). Wired both backend tests into
  `.github/workflows/ci.yml`.

## 2027-01-02 Phase G prep — GIS pre-import validator & runbook (B06-GIS-01..04)

- `scripts/check_gis_datasets.py`, `scripts/test_gis_datasets.py` (12/12
  passed; 20/20 combined with `test_caddy_configs.py` + `test_schema_runner.py`),
  `docs/GIS_OPERATIONS_RUNBOOK.md`, and `.github/workflows/ci.yml` entry.
- Verified against repository `frontend/public/maps/payahan.geojson`
  (`status=indicative`, not official approval) and
  `frontend/public/maps/hazards/manifest.json` (`0` layers). Official GIS
  datasets, tolerances, and live PostGIS capability grants remain external.

## 2027-01-02 Phase H engineering prep (B06-OPS-02, B06-QA-01, B06-OPS-04, B06-QA-03)

- `B06-OPS-02`: `infra/Caddyfile.example`, `infra/Caddyfile.demo.example`, and
  `scripts/test_caddy_configs.py` (3/3 passed alongside `test_schema_runner.py`
  5/5 = **8/8 passed**).
- `B06-QA-01`: `.github/workflows/ci.yml` and import-sort/fixture-lint cleanup
  in `bootstrap_system_admin.py`, `test_bootstrap_concurrency.py`,
  `test_bootstrap_system_admin.py`, `profiling/registry_filters.py`, and
  `profiling/views.py`. `ruff check .` across `backend/`: **0 errors**.
- `B06-OPS-04`: `scripts/check_coordinated_recovery.py` passed on disposable
  PostgreSQL 16 (**9 tables** + **2 private media files** backed up,
  checksum-verified, tampered hash rejected, restored, and matched in 37s).
- `B06-QA-03`: explicit `type="button"` / `aria-hidden` icons in `Reports.tsx`,
  `:focus-visible` + `min-height: 44px` CSS baselines in `health.css`,
  `migration.css`, `appointments.css`, and `cases.css`,
  `frontend/src/a11y.phases.test.tsx` (5/5) + `Reports.test.tsx` (3/3)
  (**8/8 passed**), `vite build` (8.26s), and `docs/ACCESSIBILITY_ACCEPTANCE.md`
  checklist (manual sign-off pending).

## 2027-01-02 Phase F overview, audited exports & migration staging (B06-REP-01, B06-SEC-03, B06-DAT-01/02)

- `ANA-001..003`, `PRO-013`, `IAM-008`: `backend/common/overview.py` adds
  permission-gated `appointments_summary`, explicitly case-group-gated
  `cases_summary`, and `POST /api/v1/reports/summary-export/` with formula
  neutralization, `private, no-store` headers, and `reports.summary_export`
  auditing; `frontend/src/pages/Reports.tsx` uses the server-audited endpoint.
- `MIG-001..003`: `backend/migration_staging/` (`ImportBatch`, `StagingRecord`,
  `DataQualityIssue`, migration `0001_initial`, transactional services, API
  routes at `/api/v1/migration-batches/`), plus
  `frontend/src/features/migration/` wired at `/migration` in `Workspace.tsx`.
  Added `ImportBatchStatusEnum` and `DataQualityIssueStatusEnum` overrides in
  `config/settings.py` and UUID path parameter annotation for clean OpenAPI.
- Evidence: isolated PostgreSQL 16 (`common/tests.py` 5/5,
  `migration_staging/test_migration_staging.py` 4/4,
  `appointments/test_appointments.py` 3/3, `cases/test_cases.py` 2/2):
  **14/14 passed** (24.02s). Ruff lint/format, `manage.py check`, and
  `spectacular --validate`: **0 warnings, 0 errors**. Frontend `tsc --noEmit`,
  `Reports.test.tsx` (3/3), `Dashboard.test.tsx` (5/5),
  `MigrationPage.test.tsx` (1/1), and production `vite build` (10.29s) passed.

## 2027-01-02 Phase E health capture UI (B06-HEA-01/02, PRO-011, IAM-004)

- `backend/accounts/health_records.py`, `backend/accounts/health_views.py`,
  `backend/config/urls.py`: added `/api/v1/health/subjects/` minimized resident
  lookup (8 fields, 2–100 char query, active/non-archived only, cap 15 with
  `truncated`), enriched `HealthAssessmentSerializer` read-only labels
  (`person_reference`, `person_name`, `created_by_username`), and flipped
  `capture_available` to `True`.
- `frontend/src/features/health/api.ts`, `health.css`,
  `frontend/src/HealthWorkspace.tsx`: implemented explicit health-access gate,
  minimized subject lookup, append-only dated assessment capture (CSRF + POST,
  2000-char counters, local date validation, `429` draft preservation), and
  filterable assessment history with expandable note details.
- Evidence: isolated PostgreSQL 16 (`test_health_views.py`,
  `test_health_records.py`, `test_health_assessment_api.py`,
  `test_health_access_hardening.py`, `test_health_subjects.py`,
  `test_access.py`, `test_staff_roles.py`): **109/109 passed** (10.41s).
  Ruff lint/format, `manage.py check`, and `spectacular --validate`: 0 issues.
  Frontend Prettier, `tsc --noEmit`, `HealthWorkspace.test.tsx` (4/4) +
  `App.access.test.tsx` (20/20), and production `vite build` (15.78s) passed.

## 2027-01-02 Phase D ready engineering bundle (B06-OFF-02, B06-SEC-01, B06-OPS-01)

- `B06-OFF-02` (`IAM-007`, `NFR-SEC-001`): `frontend/src/rateLimit.ts`,
  `pwa/connection.ts` (`checkServerStatus`), `pwa/locationRetry.ts`, `App.tsx`
  (`Login`), `features/field/FieldWorkspace.tsx` (`LocationSync`), and error
  adapters in `residentApi.ts`, `householdApi.ts`, `profiling/api.ts`,
  `appointments/api.ts`, and `cases/api.ts`. Evidence: `tsc --noEmit`,
  `vite build` (15.60s), `rateLimit.test.ts` (22/22), `connection.test.ts`
  (11/11), `locationRetry.test.ts` (4/4), `App.rateLimit.test.tsx` (2/2),
  `App.access.test.tsx` (20/20), `LocationSync.test.tsx` (10/10),
  `profiling/api.test.ts` (6/6), `AppointmentsPage.test.tsx` (2/2),
  `CasesPage.test.tsx` (2/2).
- `B06-SEC-01` (`IAM-006`, `NFR-SEC-001`): `backend/accounts/views.py`
  (`accounts.login_succeeded`, `accounts.login_failed`, `accounts.logout`),
  `backend/accounts/admin_event_catalog.py`, `backend/accounts/test_auth_audit.py`.
  Evidence on isolated PostgreSQL 16: `test_auth_audit.py` (8/8),
  `accounts/tests.py` (11/11), `test_administration_read_security.py` (56/56),
  `test_account_reactivation.py` (56/56); `manage.py check` and
  `spectacular --validate` passed with 0 issues.
- `B06-OPS-01` (`NFR-MNT-001`): `scripts/test_backend_native.py`
  (`configure_schema_redis`) and `scripts/test_schema_runner.py` (5/5 passed).
  Ruff lint and format checks passed on all touched Python files.

## 2026-12-29 Phase C restricted complaints & cases (CAS-001..006) + UI polish

- Polished `AppointmentsPage.tsx` with theme-native `appointments.css` using
  BIMS Ash & Pencil `theme.css` tokens (light and dark mode).
- `CAS-005` / `IAM-004`: `CaseAccessPermission` requires explicit membership in
  `Case Officers` or `Case Administrators` (never implied by `is_superuser`,
  `is_staff`, or `Barangay Administrators`); `HealthWorkerIsolationMiddleware`
  blocks health-only accounts.
- `CAS-001..003`, `CAS-006`: configurable `CaseCategory`, `ComplaintCase`
  (opaque `CAS-...` reference), append-only `CaseActivity`, transactional
  assignment/note/transition workflow (`REGISTERED` -> `ASSIGNED`/`IN_REVIEW` ->
  `RESOLVED`/`WITHDRAWN`/`REFERRED` -> `CLOSED`) with required disposition notes
  and zero invented legal deadlines or retention deletion.
- `CAS-004`: `CaseAttachment` stored under `PRIVATE_MEDIA_ROOT` with random UUID
  filenames, validated size (<= 10 MiB) and extensions (`.pdf`, `.png`, `.jpg`,
  `.jpeg`, `.txt`), served via authenticated `Cache-Control: private, no-store`
  download endpoint with metadata-minimized audit logging.
- Evidence: isolated PostgreSQL 16 `cases/test_cases.py` +
  `appointments/test_appointments.py` (5/5 passed), Ruff, `manage.py check`,
  OpenAPI validation (0 warnings/0 errors), frontend `tsc --noEmit`,
  `AppointmentsPage.test.tsx` + `CasesPage.test.tsx`, Prettier, and Vite build.

## 2026-12-29 Phase B staff appointments (APT-001..006)

- `APT-001`: configurable `AppointmentService`, `ServiceOperatingHour`, and
  `ServiceClosure` models/APIs/UI with DB check constraints and zero invented
  service catalogs or default operating hours.
- `APT-002..005`: transactional `schedule_appointment`, `transition_appointment`,
  and `reschedule_appointment` services locking the service row
  (`select_for_update`), preventing overlapping slot conflicts against
  `capacity_per_slot` (HTTP 409), enforcing allowed transitions and required
  rejection/cancellation reasons, generating opaque `APT-...` references, and
  recording append-only `AppointmentStatusHistory` plus metadata-minimized
  `AuditEvent` entries.
- `APT-006`: staff-only REST APIs protected by `StrictModelPermissions` and
  `HealthWorkerIsolationMiddleware` (no public booking, no hard delete).
- Evidence: `backend/appointments/test_appointments.py` on isolated
  PostgreSQL 16 (migration `0001_initial`), Ruff, `manage.py check`, OpenAPI
  validation, frontend `tsc --noEmit`, `AppointmentsPage.test.tsx`, Prettier,
  and production Vite build. Live deployment, role-matrix assignment, and
  stakeholder operating-hour configuration remain pending.

## 2026-12-11 Windows editor diagnostics

NFR-MNT: shared Pylance search paths resolve backend apps and existing optional
fallback dependency source without suppressing diagnostics or changing native
runtime configuration. All 16 reported imports passed source-resolution checks;
`urls.py` passed syntax validation without database access. Three MD034 reference
URLs in `FOUNDATION_PROGRESS.md` now use Markdown links. Editor recovery and
environment boundaries are documented in `DEVELOPMENT_WORKFLOW.md`. Completion
remains 77.5%, change zero; no application behavior or acceptance credit added.

## 2026-12-11 offline remediation integration preparation

IAM-002/003/007, GIS-002/004/007/008, NFR-SEC-001 and NFR-ACC-001:
reviewed the same eleven-file offline remediation increment for a new PR to
official `Main`, with no backend/API/schema or offline projection changes.
Fresh validation: frontend 442/442 (70 files, one worker, 15-second test timeout),
native 492/492, concurrency 5/5, migration-state/OpenAPI, TypeScript, external
build, formatting/whitespace and all five synthetic browser modes passed.
The earlier default-timeout frontend run had four timeouts and 438 passes;
the final complete rerun changed no assertions/source and ran without competing
browser/backend checks. Checkpoint preserves all branch tips and both stashes;
`renz` is excluded. Stop before merging the new PR. Completion stays 77.5%,
change zero; operational/physical-device/official-data acceptance remains open.
See `OFFLINE_DIAGNOSIS_2026-12-10.md` for exact commands and remaining limits.

## 2026-12-10 offline diagnosis maintenance

NFR-SEC-001, IAM-002/003/007, GIS-002/004/007/008 and NFR-ACC-001:
`OfflineRecords` distinguishes pending metadata from absent storage, rejects
stale reads and retries after foreground/connectivity transitions. Five new
regressions cover three reproduced metadata defects and field App/poller
composition. Field readiness uses one poller; App content sits in the menu;
explicit button contrast and map attribution clearance have seven-width browser
assertions. Existing expiry, PIN, ownership, authorization, replay and manual
sync contracts remain. Final frontend 442/442, native 492/492, concurrency 5/5,
TypeScript/build/formatting and all five production-browser modes passed.
See [OFFLINE_DIAGNOSIS_2026-12-10.md](OFFLINE_DIAGNOSIS_2026-12-10.md).
Weighted scope remains 77.5% (31/40), change zero. Original incident attribution,
physical-device, official GIS and operational acceptance remain unresolved.

## 2026-12-10 consolidated source and acceptance

IAM-002/003/004/006, PRO-001..010/012, GIS-001..008 and NFR-SEC/MNT/ACC: the
Windows target contains the ancestral native GIS implementation and subsequent
registry/offline/session/synchronization increments. The protected boundary
status endpoint and UI distinguish approved server metadata from the indicative
outline. An OpenAPI geometry annotation defect was corrected and tested.
Final frontend 437/437 and native PostGIS 492/492 passed; five concurrency and
five startup-guard cases passed separately. Schema/migration checks and five
production-browser modes passed. HSTS/redirect, real-device/HTTPS/official-data,
privacy and production acceptance remain open. No operational migration/import.
Existing weighted rows total **31/40 = 77.5%**, correcting the 78.75% historical
headline by −1.25 points. See CONSOLIDATION_REPORT.md and DEVELOPMENT_WORKFLOW.md.

## 2026-12-10 audit frontend lifecycle

IAM-003/004/006 and NFR-SEC-001/NFR-ACC-001: Activity Log cancels obsolete reads,
hides cached events after feed failure and resets filters/page/validation. Links
are limited to valid UUIDs for core registry routes; health and case targets do
not gain links or inferred access. Tests verify stale-feed recovery, cancellation,
filters/pagination and link restrictions: 13 passed. Server projection, permissions,
private metadata and export contracts remain unchanged. See AUDIT_FRONTEND_HANDOFF.md
for production-browser evidence. Completion remains 78.75%, change zero.

## 2026-12-10 GIS snapshot presentation

GIS-006 and ANA-001/003: `frontend/src/features/gis/PropertyExplorer.tsx`
describes the protected breakdown's actual `snapshot_consistent` value and
scope. Component tests cover true and false responses. This completes the
presentation of the existing database contract, while cross-endpoint
atomicity and official spatial metrics remain open. Score unchanged at 78.75%.
Focused property tests 19/19 and full frontend tests 434/434 passed; the
production build passed. The Edge property browser check timed out during
`Page.enable` before loading the dashboard and remains unverified in this run.


## 2026-12-10 housing metadata editor

PRO-004/005 and GIS-003, NFR-SEC-001/NFR-ACC-001: edit existing physical housing
metadata using only changed supported fields, preserving identities and relation/
location workflows. Unknown property types are not inferred. Tests cover CSRF,
permission denial, cancellation, retained drafts, unknown values, successful
profile updates and partial occupancy-read access. Affected frontend regression:
20 tests / three files passed. TypeScript and production build passed. Expanded
production-browser detail/editor coverage and limitations are recorded in
HOUSING_EDITOR_HANDOFF.md. No backend API/schema change or production acceptance;
overall completion unchanged at 78.75% (31.5/40).

## 2026-12-10 GIS recorded breakdown snapshot

GIS-006 and ANA-001/003: `backend/gis/dashboard.py` uses a read-only
repeatable-read transaction for the protected recorded-label breakdown when
it owns the transaction, and reports the actual snapshot guarantee. The
frontend contract allows true or false. Native test
`backend/gis/test_dashboard_snapshot.py` proves an independent concurrent
write is excluded from the in-flight response while visible afterward.
Official boundary/spatial metrics and cross-endpoint atomicity remain open;
P4.4 stays partial and the overall score remains 78.75%.


## 2026-12-10 portable synthetic PostGIS recovery

NFR-AVL/BCK and P10.4: `scripts/check_backup_recovery.py` and
`scripts/test_backend_isolated.py` now run without Windows-only PostgreSQL
executable names. The synthetic PostGIS recovery command passed all recorded
checks in a disposable Debian cluster, including restored spatial indexes,
constraints and corrupted backup refusal. This improves repeatability of an
existing partial checkpoint; production recovery acceptance and the 78.75%
implementation score are unchanged.


## 2026-12-09 frontend deadline integration

PRO-001/004/005/006, GIS-003, NFR-SEC-001/NFR-ACC-001: registry refresh and
failure recovery; linked housing labels; parent summary updates after family and
housing actions; cancellation across CSRF/mutation; existing property choices;
direct family selection; unavailable relationship summaries; report cache guards;
accurate staff settings and narrow-screen printable forms. Full frontend 405
tests passed, plus four new integration cases and affected presentation checks
(409 distinct cases across separate runs). TypeScript/build/format passed.
See FRONTEND_DEADLINE_HANDOFF.md for browser evidence and remaining acceptance.
No backend or reporting contract changes; weighted completion unchanged at 78.75%.

## 2026-12-09 native backend regression closure

PRO-004/005, ANA-001 and the existing backend contracts: the committed source
and boundary fixture passed **487/487 native backend tests** in a disposable
PostgreSQL/PostGIS cluster. `common/tests.py` passed **3/3**, including the
family count and family-view permission case. The runner stopped its cluster.
The first full copy omitted the committed GeoJSON fixture and failed that one
file lookup; the complete copy passed. Physical and operational acceptance
remain pending. Weighted tracker stays 78.75% (31.5/40).
See `NATIVE_BACKEND_REGRESSION_2026-12-10.md` for the exact isolation and
command evidence.


## 2026-12-09 synthetic media recovery hardening

NFR-AVL/BCK: `scripts/check_media_recovery.py` now stages validated private
media archives before publishing a complete restored directory. The synthetic
check covers valid hash equality and rejection of existing destinations,
traversal, duplicate names, file collisions, special entries and corrupt CRCs.
This improves existing P10.4 evidence without production backup acceptance;
the 78.75% tracker is unchanged.


## 2026-12-09 family overview continuation

PRO-004/005 and ANA-001: `backend/common/overview.py` now returns
`registered_families` as the active Family count in active Households, gated by
`households.view_family`. `frontend/src/pages/Dashboard.tsx` displays and links
the count, or labels it unavailable for older/unauthorized responses.
`backend/common/tests.py` checks filtering and permission denial;
`frontend/src/pages/Dashboard.test.tsx` checks rendering. The live count is
not a consistent cross-module snapshot. Frontend 390/390, build, backend
Ruff/compile/Django check passed; new backend DB assertions await a native
runner because WSL is denied and Windows `initdb` cannot create its restricted
token here (error 87).
4Ps remains unavailable. Tracker
unchanged at 78.75% (31.5/40).


User-approved frontend scope: GIS-001..008, PRO-006..009, IAM-003,
NFR-ACC/NFR-SEC. See GIS_INTERFACE_FINALIZATION.md for the full change inventory.
Shared Leaflet rendering now permits only configured OpenStreetMap street tiles;
legacy alternative-provider configuration cannot activate imagery. Local boundary,
clustering, GPS/manual drafts, protected relationships/history and registry links
remain. Primary coverage counts properties with current recorded locations once
per property, including rejected/review records; mapped markers remain a separate
usable-coordinate metric. Missing aggregates stay unavailable. New validation
labels remain unconnected to absent authoritative APIs and never infer residency.
Offline context/navigation and synchronization states preserve encrypted storage,
PIN/expiry/lock, operation UUID and expected-revision contracts.

Evidence: 309 frontend tests / 57 files pass; typecheck, build and full frontend
format checks pass. Seven-width property/responsive/offline geographic browser
checks pass, plus synthetic encrypted queue/conflict/retry/lock and service-worker
private-cache/offline resource checks. Screenshots and exact commands are in the
handoff. No backend/native/physical-device approval implied. Weighted status stays
76.25% (30.5/40), change 0 points; authoritative/physical gates remain pending.

# Requirements Traceability (Initial Structure)

2026-12-14 NFR-ACC/NFR-MNT motion refinement: the dashboard's distribution
bars interpolate their scale rather than width, selected cards use brief
transform feedback, and sidebar changes use a consistent drawer easing curve.
Reduced-motion overrides disable the transitions. No data, navigation or
workflow behavior changes.

2026-12-14 NFR-ACC/NFR-MNT soft-surface refinement: `frontend/src/styles/theme.css`
adds softer light/dark canvas and surface tokens, shared rounded panels, subdued
shadows, brief transform/color feedback, and reduced-motion handling. Pointer
hover feedback uses transforms so it does not reflow adjacent content. Existing
Payahan palette, routes, workflows, APIs, permissions and theme toggle are
preserved. This presentation-only increment does not change phase acceptance.

2026-12-07 NFR-ACC/NFR-MNT Payahan visual redesign: restyled the existing React
shell and shared UI with navy/teal design tokens, a light-first theme toggle,
responsive collapsible navigation, and themed forms, tables, dashboard cards,
and GIS controls. Existing routes remain those in `frontend/src/Workspace.tsx`:
overview, field and location sync, health, resident/household/family/housing
registries, GIS/property explorer, setup-only services/forms, reports, audit,
and settings. Existing API calls, permissions, data, and action callbacks are
preserved; overview metrics remain sourced from the existing endpoint and
unavailable values remain unavailable. PWA install/offline identity now displays
Payahan. No backend, schema, API, or dependency changes.
2026-12-07 native GIS gate preparation (GIS-001/004/008, NFR-SEC, P7.3/P7.4):
scripts/inspect_gis_archive.py reads bounded ZIP/PE metadata without extraction;
scripts/gis_acceptance_plan.py renders the 15 approval-gated stages without an
executor. scripts/test_gis_preflight.py: 18 static tests pass. Exact runtime,
provenance/dependency and migration source-review findings in GIS_NATIVE_ENVIRONMENT.
No native acceptance or geometry execution; existing 49 native skips remain
historical. No completion credit: 76.25% (30.5/40), change 0 points. Approval
needed for an isolated host/package set and subsequent native execution/migrations.

2026-12-07 GIS-001/002/004/008, IAM-003/006, P7.3/P7.4 source schema checkpoint:
four additive models in gis/boundary_models.py, migration 0002 and SQL companions
define protected FKs, checks/indexes/capabilities, immutable history, approved-only
selection and deferred audit/history guards. See GIS_SCHEMA_SOURCE_CHECKPOINT.md.
121 focused passed/41 native skipped; full backend results in IMPLEMENTATION_STATUS.
Forty-one new native tests are prepared, not passed. Independent source/rollback-unit
and PostgreSQL scalar checks do not validate GIS model state or trigger execution.
No migration applied, production geometry/tolerance supplied or weighted credit
awarded. Overall remains 76.25% (30.5/40), change 0; P7.3/P7.4 native gates remain.

2026-12-07 P7.3/P7.4, GIS-001/002/004/008, IAM-003/006 preparation:
GIS_PERSISTENCE_DESIGN.md gives concrete proposed models, constraints/indexes,
permissions, locking/audit/idempotency, migration/rollback and native acceptance
matrix. `gis/validation_contracts.py` and `test_validation_contracts.py` add 52
synthetic tests for approval metadata eligibility, evidence replay consistency
and location/boundary/selection/algorithm/metric/tolerance context staleness.
Focused including accepted classification: 112 passed; isolated backend: 255
passed, 8 native GIS skipped. Database immutability/permissions/audit/concurrency
and PostGIS geometry remain unimplemented, not represented as passing tests.
No new weighted credit: 76.25% (30.5/40), change 0 points. P7.3/P7.4 remain 0.

2026-12-07 P7.3 pure decision policy: `backend/gis/classification.py` and
`test_classification.py` implement supplied-metric uncertainty decisions with
explicit reasons, algorithm version and caller-selected conservative tolerance.
See GIS_CLASSIFICATION_POLICY.md for contracts and acceptance limits. Synthetic
tests do not establish native PostGIS, Polygon/MultiPolygon or official boundary
acceptance. P7.3 remains 0 weighted credit pending authoritative adapter/integration;
P7.4 remains 0. Overall stays 76.25% (30.5/40), change 0 points.

2026-12-07 P7.3/P7.4 audit and proposal: GIS_VALIDATION_PROPOSAL.md records
the missing authoritative uncertainty/version workflow, proposed schema/API and
acceptance cases. These numbered checkpoints are defined in IMPLEMENTATION_STATUS;
this document previously described them without numbered acceptance contracts.
No implementation credit added. Current regression: frontend 302 passed;
backend 143 passed, 8 native GIS skipped. Native and official GIS gates remain.

2026-12-07 offline geographic map milestone
(P7.2/P8.3/P8.4/P10.2, GIS-002/GIS-007, NFR-SEC):

`OfflineCaptureMap.tsx` loads the geographic renderer
only after an explicit staff action and retains
`OfflineLocationPreview.tsx` during loading or failure.

`OfflineGeographicMap.tsx` reuses the existing
`GeographicMap.tsx` renderer and validated Payahan
boundary contract without an external tile provider.

`OfflineRecords.tsx` integrates manual geographic
selection with the existing encrypted capture form.
Manual selection clears stale GPS accuracy and source,
invalidates pending GPS callbacks and does not queue
a location automatically.

The existing service-worker public-shell allowlist
precaches the boundary and emitted application assets.
No private API response, resident record or external
map tile is added to the shell cache.

Verification evidence:
- `OfflineGeographicMap.test.tsx`: 16 tests.
- `OfflineCaptureMap.test.tsx`: 12 tests.
- `OfflineGeographicIntegration.test.tsx`: 8 tests.
- `OfflineCaptureMapFailure.test.tsx`: 1 test.
- `scripts/offline_geographic_browser_checks.mjs`:
  12 synthetic Chromium geographic checks.
- Full frontend regression: 302/302 tests passed.
- All four synthetic Chromium browser modes passed.
- TypeScript and production build passed.

Browser coverage includes offline cached resources,
lazy rendering, GPS accuracy visualization, zoom,
panning, manual selection, 320px/390px layouts,
observed external-resource exclusion, session locking,
missing-boundary fallback and resource recovery.

P7.2 moves 0.5 -> 1. Phase 7 reaches 2/4.
P8.3, P8.4 and P10.2 retain partial credit.

Overall implementation: 76% (30.5/40), exact 76.25%,
up 1.25 percentage points from 75%.

Official boundary verification, authoritative uncertainty
classification, boundary version revalidation, additional
reviewed offline layers, native PostGIS and physical
mobile acceptance remain outstanding.

2026-12-06 P8.2/NFR-SEC offline PIN hardening: `offlineVault.ts` now reserves
each unlock attempt atomically before key derivation and erases the envelope
on the fifth failed PIN; successful unlock only resets the same envelope.
`OfflineRecords.tsx` removes stale unlock UI immediately. Focused tests and
the synthetic Chromium five-attempt/IndexedDB-erasure flow passed. P8.2
remains 0.5 until managed device-screen-lock and physical iPhone/Android
acceptance; overall remains 75% (30/40).

2026-12-06 P8.4/P9.2 offline correction revision: `offlineRevisions.ts` reads
the protected current-location pages, scopes valid unique revision UUIDs to
prepared housing units, and stores no current coordinates. The offline form
uses that ID as `expected_location` and warns when revision metadata was
unavailable; the server still returns 409 for stale corrections. Synthetic
pagination/duplicate/denial tests and the offline browser payload check pass.
P8.4 and P9.2 remain partial without native PostGIS/phone acceptance and
offline house-map preview; overall remains 75% (30/40).

2026-12-05 P8.4/P7.2 offline capture continuation: the unlocked offline
housing-unit form can propose a one-time device position with reported
accuracy, denial/timeout/invalid feedback, and stale/background callback
guards. Staff must review and explicitly queue with app PIN. A manual edit
clears device provenance and accuracy. Synthetic component tests cover the
unsaved draft, explicit queue, manual edit and late callback. P8.4 stays 0.5
without an offline house-map preview and physical-device acceptance; P7.2
also remains 0.5. Overall stays 75% (30/40).

2026-12-05 P9.3 bounded retry continuation: an explicit sync-screen action
retries one queued operation up to three times in the foreground after
readiness and same-owner checks, preserving UUID and expected revision.
Transient 502/503/504 or transport failure may retry; 409, denial, expiry and
screen lock stop. Unit tests cover stable payload, retry limit and abort; a
synthetic browser run covers a transient 503, same-operation resend, conflict
handling and expiry/revocation. P9.3 remains 0.5 without an approved
background/unattended sync design, so overall stays 75% (30/40).

2026-12-05 P3.4/P9.1/P9.3/P9.4 sync center: `/field/sync` exposes protected
queue review, database reachability and ordered manual batch upload. The
encrypted queue survives an offline app restart. A 503/no readiness response
blocks upload without removing commands. A 409 stops the batch, preserves
later commands and compares the queued point/revision with the protected
current server point; staff can explicitly retry or discard. Synthetic Edge
coverage exercises these paths. Credits: P3.4 1, P9.1 1, P9.3 0.5, P9.4 1;
overall 75% (30/40). Background retry, native PostGIS and physical phones
remain unaccepted.

2026-12-05 P8.4/P9.1 manual encrypted queue: `offlineVault.ts` stores optional
housing-unit references and location commands in the PIN-protected seven-day
snapshot. `OfflineRecords.tsx` collects typed WGS84 coordinates while offline;
`PropertyExplorer.tsx` can queue its reviewed pin; `FieldWorkspace.tsx`
revalidates staff session/owner and uploads one command at a time. The existing
operation UUID and expected revision survive retries. Confirmed success removes
the command; 409 or failure leaves it for review. Synthetic Edge collection,
upload, expiry and revocation passed. P8.4/P9.1 each gain 0.5; overall 70%
(28/40). Offline map preview, automatic retry, detailed queued-conflict UI,
native PostGIS and physical-device acceptance remain open.

2026-12-05 P8.2/P9.1 decision and hardening: the user approved the existing
seven-day encrypted app-PIN policy for queued housing coordinates and
housing-unit IDs. The durable queue is still absent (P9.1 0). The offline
vault now conditionally updates the original encrypted envelope so a delayed
PIN operation cannot restore or reveal a copy removed by sign-out or owner
reconciliation. This strengthens P8.2 without new credit; 68% overall.

2026-12-05 P10.2 backend acceptance: the full non-GIS backend suite now runs
against a fresh isolated loopback PostgreSQL cluster instead of the configured
role without `CREATEDB`. The stale resident-transfer test argument was aligned
with the existing service/view contract. The run passed 143 tests and skipped
eight native GIS tests; this removes the former test-database blocker but does
not establish PostGIS, deployment or phone acceptance. P10.2 stays partial.

2026-12-05 P10.4 private LAN scaffold: `infra/Caddyfile.example` binds one
operator-selected private interface, serves the built PWA/static assets and
proxies unchanged `/api` requests to loopback Django. The preflight requires
a matching HTTPS host, private bind and existing absolute cert/key/build paths;
synthetic tests reject public or loopback binds and missing files. Caddy and a
production WSGI server are not installed; no host, certificate, firewall,
backup or live deployment is approved. P10.4 remains partial.

2026-12-05 P9.1/P9.2 prerequisite: `locationCommand.ts` validates a queued
housing-point command against the existing WGS84/field limits and sends its
stable operation UUID plus expected revision to the protected direct API. It
never stores coordinates or retries a 409. Synthetic tests cover payload,
invalid values and conflict propagation. The offline coordinate policy is
pending, so P9.1 remains absent and P9.2 partial; no score change.

2026-12-05 P10.2/P8.2 synthetic browser verification: four Edge flows pass
when the test process can use the local DevTools socket. The encrypted offline
flow now verifies immediate foreground expiry and IndexedDB removal alongside
revocation. Restricted sandbox runs previously timed out before page load;
physical phones, trusted HTTPS LAN and native PostGIS acceptance remain open.

2026-12-05 P8.2/NFR-SEC mobile expiry hardening: the offline view purges as
soon as it returns from background, rejects a PIN unlock that crossed a
background transition, and checks expiry again after slow cryptographic work.
Synthetic tests cover expiry during decrypt and backgrounded unlock. This
strengthens existing partial credit without native device acceptance.

2026-12-05 P8.1/P8.2/P10.3 mobile access continuation: secure-context and
Web Crypto gating protects explicit offline-copy preparation; the PWA status
distinguishes browser-trusted HTTPS from localhost development and untrusted
origins. The login, staff workspace and full-screen property map honor phone
safe-area insets. Synthetic tests cover origin classification. Native iPhone
and Android, certificate trust, private-LAN, offline expiry, and revocation
acceptance remain open; no extra checkpoint credit is claimed.

2026-12-04 P9.2/GIS-004: protected direct housing-location creation accepts an
optional operation UUID and returns the original revision on identical retry;
changed payloads or actors receive 409. The frontend request helper can forward
a stable ID for a future queue. No queue or automatic retry is enabled. Pure
matching tests and a native PostGIS integration case cover the contract, though
the latter cannot run locally. Overall moves 66% -> 68% (26.5 -> 27/40),
Phase 9 13% -> 25%; P9.2 is partial.

2026-12-04 P8.2/P10.3 decision: the user approved a seven-day maximum for
offline resident/household data, expiry clearing, and revocation on the next
connection; both iPhone and Android require physical acceptance. The unlock
method is an app PIN plus a managed phone screen lock. Staff can explicitly
prepare an AES-GCM encrypted, seven-day, read-only resident/household list;
offline collection and sync remain absent. `IOS_ACCEPTANCE.md` documents the
iPhone run; Apple standalone metadata supports installation. Official boundary
data and HTTPS LAN target remain unavailable. Overall moves 64% -> 66%
(25.5 -> 26.5/40): P8.1 0 -> 0.5 and P8.2 0 -> 0.5. P3.4 remains partial
because the sync center is absent.

2026-12-04 P3.3/GIS UI performance: the two GIS workspace routes now load on
navigation, with a loading status while their code arrives. The production
entry JavaScript falls from about 738 kB to 536 kB minified in the local build.
This improves initial parsing but does not add offline map data or checkpoint
credit; overall remains 64% (25.5/40).

2026-12-04 P9.4 continuation: verification 409 conflicts now use the same
protected comparison and explicit refresh as correction conflicts. Synthetic
tests assert no automatic retry. P9.4 stays partial because an offline queue,
merge policy and sync center remain absent; overall stays 64%.

2026-12-04 P9.4 partial: online property-location 409 conflicts now show the
protected current revision beside the proposed point, preserve denied and
duplicate states, and require explicit discard/refresh. Synthetic tests cover
filtering, comparison and no auto retry. Offline queue, merge and sync center
remain absent. Overall 63% -> 64%; Phase 9 0% -> 13%.

2026-12-03 P7.1/GIS-002: one-time browser GPS handling now covers permission
denial, timeout, invalid coordinates, stale callbacks and immediate browser
exceptions in synthetic property-editor tests. Device acceptance and policy
for acceptable survey accuracy remain separate gates. P7.1 reaches
implementation credit; overall 61% -> 63%, Phase 7 25% -> 38%.

2026-12-03 GIS-002/P5.2 hardening: direct housing-location inputs now reject
NaN, infinities and coordinates outside WGS84 numeric ranges. Ten synthetic
pure-function cases pass. Direct serializer/native GIS integration remains
unavailable because GDAL is not installed; existing household route already
checks non-finite values. No new completion credit is claimed.

2026-12-03 P10.4 partial: opt-in trusted HTTPS proxy handling and a static
private-LAN configuration preflight have four synthetic unit tests. Android
Chrome physical acceptance steps are in `ANDROID_ACCEPTANCE.md`; synthetic
responsive/property browser checks pass. No production deployment, certificate,
backup/restore or physical-device sign-off is claimed.

2026-12-02 GIS-002/P6.4/P7.2 clarification: property editor now supports
known-coordinate entry and map preview, blocks save when edited inputs differ
from the preview, and preserves manual versus browser collection method.
Synthetic frontend tests cover invalid coordinates, explicit preview and
unverified save. No real house coordinates were added.

2026-12-02 P5.4 partial: authenticated `/api/v1/readiness/` checks the primary
database without record disclosure. Frontend connection checks now use it;
synthetic backend unit tests cover authentication, success and sanitized 503,
while frontend tests cover network/503 failure. Offline health and sync remain
open. The repository Python launcher passed three focused backend tests, Ruff,
OpenAPI validation and migration drift; the broad pytest run still needs a
working isolated test database.

2026-12-02 field status correction: the workspace accurately links the
online property GPS draft to GIS permissions and keeps offline collection and
synchronization unavailable. This corrects user guidance without new credit.

2026-12-02 Phase 7 P7.2/GIS-002: a temporary circle previews the browser GPS
accuracy around the proposed property point. Manual point changes clear its
provenance; synthetic property-editor tests cover the preview state.

2026-12-02 Phase 7 P7.1/GIS-002: the property editor may propose one browser
position with reported accuracy for review before the existing unverified save.
Permission denial, timeout, invalid coordinates and stale callbacks leave the
draft unchanged. No geofence or official accuracy acceptance is inferred.

2026-11-30 Phase 6 continuation: GIS-003/P6.2 now connect selected property
families to deep-linked family records and back to household maps. Database
resident profiles link only current effective-dated household memberships to
the map; historical and sample records do not claim current positions. See
`GIS_PHASE6_NAVIGATION.md`; overall 56% -> 58%, Phase 6 75% -> 88%.

2026-11-30 Phase 6 continuation: GIS-002/GIS-004 and P6.3 now expose
permission-protected property location revision history with provenance,
verification and supersession labels in the selected property panel. Old points
remain history, never map markers; failed reads are unavailable. See
`GIS_PHASE6_HISTORY.md`; overall 55% -> 56%, Phase 6 63% -> 75%.

2026-11-30 Phase 6 (next-phase authorization): GIS-002/GIS-003/GIS-004 and P6.4
gain manual property map capture/correction and separate verification, including
housing units with no household link. The direct API requires explicit GIS
add/change/view and housing-unit view permissions; expected revision conflicts
remain 409. GPS display remains view-only; offline capture is pending. See
`GIS_PHASE6_PROPERTY_CAPTURE.md`; overall 54% -> 55%, Phase 6 50% -> 63%.

2026-11-30 Phase 5 continuation: GIS-004 direct location writes now require an
expected current revision UUID or null. The service compares it under the
housing-unit lock before appending a correction; stale saves return 409.
Household map writes already supplied the token. See `GIS_PHASE5_VERSION.md`;
overall completion 53% -> 54%, Phase 5 50% -> 63%.

2026-11-30 Phase 5 continuation: GIS-006 database property-location coverage is
now displayed in a separate protected explorer section. Failed or denied summary
reads stay unavailable while independently loaded directory records remain.
See `GIS_PHASE5_SUMMARY_UI.md`; overall completion remains 53%, Phase 5 50%.

2026-11-30 Phase 5 continuation: GIS-006 has a permission-protected property
location coverage aggregate from one PostgreSQL statement. It counts distinct
physical properties and treats multiple current revisions as review, without
inferring vacancy or boundary jurisdiction. This partial GIS statistic does not
complete authoritative cross-domain reporting. See `GIS_PHASE5_SUMMARY.md`;
overall completion remains 53%, Phase 5 remains 50%.

2026-11-30 Phase 5 continuation: GIS-002/GIS-004 direct location creation now
rejects inactive housing units and ambiguous multiple-current-revision history
without overwriting a revision. The synthetic PostGIS regression test awaits an
isolated native GIS test database. See `GIS_PHASE5_DIRECT_LOCATION.md`; overall
completion remains 53% and Phase 5 remains 50%.

2026-11-30 Phase 5 continuation: GIS-004 location history/verification was
hardened with a shared housing-unit lock and post-lock revision check. A stale
or repeated verification returns 409. The synthetic PostGIS test is written but
cannot run on this host without an isolated native GIS test database. See
`GIS_PHASE5_VERIFICATION.md`; overall score remains 53%, Phase 5 remains 50%.

2026-11-30 Phase 5 (next-phase authorization): P5.2 reaches implementation credit with a strictly permissioned, paginated current HousingLocation endpoint at `/api/v1/housing-locations/current/`. The property explorer reads this contract; historic revisions remain on the existing API. See `GIS_PHASE5.md`. Native spatial and database integration acceptance remain pending; overall progress 51% -> 53%, Phase 5 50%.

2026-11-30 Phase 4 (user next-phase authorization): P4.3 implemented in the
`/gis/properties` explorer, using existing HousingUnit, household-map and paginated
location APIs. Physical properties without household links remain listed;
markers and summaries deduplicate by immutable IDs. Clustering, visual outside
shading, fullscreen, view-only one-shot device positioning, stored classification/
verification filters and separately protected family/resident details are provided.
P4.2/P4.4 remain partial: no official/purok/road/footprint datasets, geofence
statistics, dedicated GIS snapshot contract or native spatial acceptance. Unknown
coverage is not zero. Existing household location-entry workflows are preserved.
See `GIS_PHASE4.md`; overall progress 49% -> 51%, Phase 4 75%.

2026-11-30 Phase 3 (user next-phase authorization): P3.1..P3.3 implemented in
`StaffNavigation.tsx`, scoped workspace/responsive CSS, contained family-table
scrolling and touch-sized registry/form/GIS controls. P3.4 remains partial:
`FieldWorkspace.tsx` reads the protected database overview and links existing
registries; GPS/offline/sync remain unavailable. Health-only routing is tested
at `/field`; no server permissions change. Browser checks cover synthetic staff
routes at 320/390/768/1280px, including the resident form portal. Physical mobile
acceptance remains unexecuted. See `RESPONSIVE_PHASE3.md`; score 44% -> 49%
overall, Phase 3 88%. Official boundary review remains pending independently.

2026-11-29 Phase 2 (user authorized next phase): P2.1/P2.2/P2.4 implemented in
`frontend/src/pwa`, `frontend/build/pwa.ts`, manifest/icons and `main.tsx`.
Browser checks verify installability, offline shell, uncached APIs, waiting
updates, unsaved-form and pending-storage preservation, natural activation and
fallback. `common.PrivateApiCacheMiddleware` adds API no-store HTTP policy.
`boundary.ts` implements the versioned Polygon/MultiPolygon provenance contract;
map rendering/fitting honors its status. P2.3 stays partial: no reviewed official
boundary supplied, no coordinates or legal measurements invented. See
`PWA_FOUNDATION.md` and `VALIDATION_PHASE2.md`. Score: 36% -> 44% overall;
Phase 2 88% pending official data review, not production/device acceptance.

2026-11-29 master-prompt upgrade: offline-first PWA/GIS/LAN scope and Phase 1-only
authorization are recorded in `DECISIONS.md` and `OFFLINE_GIS_PHASE1.md`. Stable
checkpoint IDs P1.1 through P10.4, evidence and implementation scores are in
`IMPLEMENTATION_STATUS.md`; first baseline 14.5/40 credits = 36% rounded. This
upgrade tracker does not replace broader BIMS domain acceptance. Test results
and blockers are in `VALIDATION_2026-11-29.md`. Every later increment must update
both its traceability and percentage before handoff.

Status values: Draft, Approved, Implemented, Verified, Deferred.

| Requirement group | Source | Design location | Planned verification | Status |
|---|---|---|---|---|
| Person Profile form layout based on supplied image | User reference image 2026-11-21 | `ResidentProfileLayout.tsx`; person-profile dialog variant; `personProfile.css` | Desktop/mobile browser screenshots with synthetic API stubs; overflow, footer reachability, generated/blank values and Escape checks; existing form regression suite | Implemented; native dialog behavior and approved data contract retained |
| Expanded resident identity/contact/residency fields and private profile photo | User field list 2026-11-21; PRO-001..003, NFR-SEC/PRI | Resident model/serializer; protected photo action; profiling form/store; `docs/RESIDENT_PROFILING.md` | Read-only IDs/date/age; validation; photo limits/access; persistence and form tests | Implemented; 111 frontend and 87 non-database backend tests passed, PostgreSQL rollback smoke passed; full backend suite blocked by test-database privileges; local relationships remain session only |
| Minimum resident entry requirements and actionable overview errors | User clarification 2026-11-23; PRO-001..003, ANA-001..003 | `frontend/src/features/profiling/Profiling.tsx`, `frontend/src/pages/Dashboard.tsx`; `docs/DECISIONS.md` | New resident requires first/last name and valid birthdate; optional unknown fields do not block saves; existing unknown birthdates remain editable; overview errors identify auth/network/server class | Implemented; Django checks and migration consistency pass; synthetic resident create/update/verify/overview API smoke passed with rollback. Existing port 8000 process still needs restart to load current route table; named `baranggay_admin` account is not provisioned in this database |
| Staff Overview operational analytics | User approval 2026-11-24; ANA-001..003, PRO-002/008/009 | `backend/common/overview.py`; `frontend/src/pages/Dashboard.tsx`; `docs/DECISIONS.md` | Approved age bands and explicit 75+ pending group; as-of household sizes; controlled water/sanitation labels; missing/unverified indicators; permission-gated aggregates only | Implemented; live PostgreSQL rollback smoke, Django checks, Ruff, 121 frontend tests, typecheck, and production build passed |
| Household assignment history workflows | User approval 2026-11-24; PRO-004..007 | `backend/households/services.py`; household workflow actions; `frontend/src/features/gis/HouseholdAssignments.tsx`; `scripts/check_resident_api.py`; `docs/DECISIONS.md` | Atomic assign/transfer/end/move, inclusive non-overlapping periods, server permissions, immutable history, generic-create bypass blocked; database household UI has no session fallback | Implemented; rollback smoke, static/schema checks, 125 frontend tests, typecheck, and production build passed |
| Individually printable KP forms | User-supplied `KP-FORM-NEW.docx` and clarification 2026-11-24; NFR-ACC/MNT | `frontend/public/forms/kp`; `frontend/src/features/forms/PrintableForms.tsx`; `docs/DECISIONS.md` | Exact Word-to-PDF source rendering; searchable KP 1–25 catalog including 20-A/20-B; one form per route/file; two-page Form 9 remains complete; download/print actions | Implemented; all 27 assets present/non-empty, 128 frontend tests, typecheck, touched-file formatting, and production build passed |
| Human-reviewed resident duplicate candidates | PRO-012 | `profiling.services.find_resident_duplicate_candidates`; `ResidentViewSet.duplicate_check`; `scripts/check_resident_api.py` | Exact first/last names with optional birthdate matching; view+add permission; no auto-merge; access audit omits search values | Implemented; endpoint smoke verified in local synthetic transaction with all changes rolled back; fuzzy name variants are not matched and UI integration remains pending |
| Healthcare admin restricted to Health; barangay admin explicitly allowed both workspaces | User authorization 2026-11-21; IAM-003/004/006 | `accounts/access.py`; staff role service/commands; `docs/HEALTH_ACCESS.md` | Direct API denial, conflicting roles, group assignment, session routing and password handling tests | Authorized implementation; specific account names pending |
| Hybrid imagery and matching labels | User approval 2026-11-20 | `map_config.py`; `EsriHybrid.ts`; `docs/GIS.md` | Credential fallback/default tests; layer alignment/credits; switching; audit/build; actual imagery/labels HTTP 200 with localhost referrer | Implemented; publishing to verified user fork authorized; provider origin restrictions apply |
| Online authorized-staff-only deployment replaces offline/LAN-first target | User confirmation 2026-11-20 | SRS GIS-007/NFR-AVL-001; Architecture sections 1/2/7; DEC-004/010/012 | Future production HTTPS, authorization, private-network and recovery validation | Scope confirmed; hosting/deployment not yet implemented |
| House Directions action | User request 2026-11-20 | `Directions.tsx`; household details; map sidebar; `docs/GIS.md` | Saved-coordinate URL, missing/rejected/invalid locations, no external request on render, both entry points | Implemented for review; Google Maps opens externally; requires saved location and internet |
| House-number entry and source-backed flood/fire overlays | User clarification 2026-11-20; PRO-004/005; GIS-009 | `docs/GIS.md`; HousingUnit.house_number; frontend GIS layer controls | Number validation/server permissions; shared-house persistence; manifest/geometry/legend validation and toggles | Commit/push authorized; hazard sources and database drift resolution pending |
| GIS Payahan increment: center, providers, sourced boundary, location revisions, household/map navigation, unmapped state, offline layers | User request 2026-11-20; GIS-001..008 | `docs/GIS.md`; `backend/gis`; `frontend/src/features/gis` | 24 backend checks passed, 2 native integration tests skipped; 68 frontend tests passed; boundary extraction and provider requests checked | Implemented; live PostGIS validation, official boundary sign-off, licensed high-resolution satellite and offline assets remain pending |
| IAM-001..008 | Project brief | Architecture sections 3, 5, 8; ERD Security | Model/migration, permission, session, audit, export tests | Draft |
| PRO-001..013 | Project brief | Architecture sections 2-3, 6; ERD Profiling; `backend/profiling`, `backend/households`; frontend `planner` | Unit, constraints, API, duplicate, count, authorization tests | Draft; extension/model scaffold only |
| APT-001..006 | Project brief | ERD Appointments | Service, transition, concurrency/conflict, API tests | Draft |
| CAS-001..006 | Project brief | Architecture sections 5, 8; ERD Cases | Confidentiality, assignment, workflow, attachment, audit tests | Draft |
| GIS-001..008 | Project brief | Architecture sections 2, 6, 9; ERD GIS; `backend/gis` | Geometry/CRS validation, authorization, history, offline map tests | Draft; native runtime verification blocked |
| ANA-001..003 | Project brief | Architecture section 6 | Metric fixture, effective-date, permission, suppression tests | Draft |
| MIG-001..003 | Existing mixed records | ERD Migration | Repeatability, validation, transaction rollback, audit tests | Draft |
| NFR-SEC/PRI | Project brief | Architecture sections 5, 8 | Threat review, automated security tests, privacy approval evidence | Draft |
| NFR-AVL/BCK | Unreliable internet | Architecture sections 7, 10 | Internet-disconnected workflow and backup restore exercises | Draft |
| NFR-ACC | UI/UX brief | SRS 5 | Automated checks plus keyboard/screen-reader review | Draft |
| NFR-MNT/DAT | Architecture brief | Architecture sections 3, 6 | Lint/type/schema checks, migration and deletion tests | Draft |
| NFR-LIC | Offline GIS requirement | Architecture sections 7, 9 | Asset inventory, license review, network-call scan | Draft |

During implementation, expand each group to one row per requirement with owner,
acceptance criterion, implementation references, test IDs/results, and approval.
No requirement becomes `Verified` without executed evidence.

2026-11-20 PRO-014 (user approved): Building use categories are implemented in
`buildingUses.ts`, shared housing fields, profiling form/list/details, household
observations and the unmapped directory. Existing values remain Not recorded.
Frontend tests exercise each category's save/reopen flow, occupancy preservation
and filters; backend persistence and browser acceptance remain outstanding.

2026-11-20 PRO-004..009 / NFR-ACC: user approved automatic Family 1 for each
synthetic household and one Water source field in household forms/details.
Initial fixture memberships use Family 1; household creation is idempotent on
edit, and the first additional family brings the count to two. Tests cover these
defaults, explicit family unassignment, new-person context and water-value
preservation. See `HOUSEHOLD_UI.md`; no backend/data migration is included.

2026-11-19 household usability increment (user authorized): PRO-004..008 and
NFR-ACC are implemented in the synthetic preview through household family cards,
explicit person selection, contextual registration and focused member actions.
`model.test.ts` and `components/presentation.test.tsx` cover family/head/history
invariants, two families, transfer, cancellation/removal and registration into a
selected family. Typecheck, production build and all 49 frontend tests pass;
browser/accessibility acceptance and backend persistence remain outstanding.
See `HOUSEHOLD_UI.md`.

2026-11-19 NFR-ACC / NFR-MNT / ANA-002 presentation: user-authorized staff UI
refresh implemented through `professional.css`, navigation and overview markup.
Existing workflow tests, typecheck and production build pass; visual and assistive
technology acceptance remain outstanding. See `UI_REFRESH.md`.


2026-11-19 PRO-002 / ANA-001..002: user-approved age bands implemented in ageGroups.ts, overview, profile/household summaries and filters; 75+ classification pending.

PRO-002 / NFR-ACC (2026-11-19): user authorized duplicate birthdate control removal and typed year; BirthdateInput.test.tsx covers required, leap-date and future-date validation.
2026-11-22 UI makeover increment: the staff overview uses the authorized
database aggregate endpoint for registered people, verified residents,
active households, active housing units, current occupancy, demographics,
and mapped units when GIS is enabled. Family, 4Ps, and audit summaries remain
unavailable until their source workflows and permissions are approved.

2026-11-22 GIS UI increment (GIS-001..008): linked housing-unit map coverage,
directory search and active-status filtering are derived from the existing
database map response. A recorded housing-unit purok filter and protected
registry breakdown were added 2026-12-04; geographic purok classification
still requires an approved boundary layer. Existing household-to-map and marker-to-household navigation is
covered by `navigation.test.tsx`.

2026-11-22 Household registry increment (PRO-004..009): database-only household
directory uses server pagination, status/location filters, and links to detail
and GIS. The existing Household API provides active-household and current member
counts; family/head/purok and household-family aggregates are unavailable and
remain marked as such. Route and pagination behavior is covered by
`navigation.test.tsx` and `api.test.ts`.

2026-11-22 Housing registry increment (PRO-006..007, GIS-005): the Housing
Units route now reads and creates actual HousingUnit records, displays only
fields available in the current API, and summarizes effective HouseholdOccupancy
records with links to available household and map views. Unsupported preview
attributes remain unavailable; occupancy history remains preserved.

2026-11-22 reporting/accountability UI: Reports reads the authorized overview
aggregate and exports aggregate-only CSV. A read-only audit endpoint and
filterable Activity Log expose action/record identifiers to staff with explicit
audit-view permission, without returning event metadata. Family and 4Ps counts
and geographic purok summaries still require approved source data and definitions.

2026-12-04 GIS dashboard increment (GIS-005..008, PRO-006..009): housing units
have an optional staff-recorded purok label with an additive migration. A
protected API counts all properties by classification and their own recorded
purok, active households and families by household purok, and non-archived
resident profiles by their own purok. The property map filters its loaded units
by recorded property purok. Blank labels remain Not recorded. These live
queries do not form an atomic snapshot or infer geographic membership. Native
PostGIS integration and official geofence metrics remain pending.

2026-11-22 community-record continuation: the staff Residents route excludes
session-only samples while retaining existing database create/edit support.
Household registry adds a database-backed create action without auto-assigning
members or housing. Families, Social Assistance, and Barangay Forms navigation
leads to setup-only scaffolds that identify missing authoritative models,
verification, templates, and approvals; no synthetic operational records are
shown.
Database resident tabs show personal/residency data, API-backed memberships and
audit history, explicit family unavailability, and a link to the independently
authorized Health workspace.

2026-11-29 PRO-004..008 / IAM-003/006: user authorized persistent family registry
and household storage. `households.Family`, protected optional membership family
links, unique labels, immutable household association, atomic dated reassignment,
archival, family APIs and the database Families route are implemented. Database
household pages use persistent member/occupancy controls. New households receive
empty Family 1 without backfilling existing records. See `FAMILY_REGISTRY.md`.
Migration applied locally. Family/resident PostgreSQL rollback checks pass;
Django checks, migration consistency, OpenAPI validation, Ruff and frontend
TypeScript pass. Separate pytest DB setup remains blocked by CREATEDB privileges.

2026-12-08 user-approved frontend GIS redesign traces GIS-002/003/004/007/008,
PRO-004/005, IAM-003 and NFR-ACC-001. Map-first directory/map/details composition,
four loaded-data cards, authorized action labels and touch offline capture reuse
existing contracts. See GIS_WORKSPACE_REDESIGN.md for scope, evidence and limits.
No backend change or additional production acceptance is claimed.

2026-12-08 GIS-002/003/004/007/008, IAM-003, NFR-ACC-001: user-approved dedicated
`/field/map` route composes protected property APIs, shared GPS/manual draft logic,
the PIN/expiry/visibility-guarded offline copy and existing manual sync/conflict
review. Frontend/component/browser evidence and remaining native/phone gates are
recorded in MOBILE_FIELD_WORKSPACE.md. Screen size is not an authorization rule.

## Native GIS startup checkpoint (2026-12-08)

GIS-001..008 / NFR-MNT / NFR-DAT:

Native GIS infrastructure and Django application startup
have passed synthetic validation.

Implementation references:

- `backend/config/settings.py`
- `backend/config/test_gis_startup.py`
- `docs/GIS_NATIVE_STARTUP.md`

Executed regression evidence: two startup tests passed.
Both Django system-check modes reported no issues.

This evidence covers initialization only.
Native persistence, migration integrity, geographic
classification and official boundary acceptance remain pending.

No requirement is promoted to fully verified by this checkpoint.

## Native GIS regression acceptance (2026-12-08)

GIS-001..008 / NFR-MNT / NFR-DAT:

All 367 backend tests passed against the isolated native
PostgreSQL/PostGIS environment. All 32 migrations applied.

See `GIS_NATIVE_ACCEPTANCE.md`.

Authoritative geographic measurement, boundary revalidation,
restricted runtime-role acceptance and physical-device
acceptance remain outstanding.

### Native migration compatibility evidence — 2026-12-08

Fresh installation and historical empty-schema upgrade passed
with 33 migrations, ten hardened SQL functions, fourteen
enabled protection triggers, and 367 passing backend tests.

This evidence supports GIS persistence and database integrity.
It does not establish authoritative geographic classification,
official boundary validity, or physical-device acceptance.

### Geographic measurement evidence — 2026-12-08

Native PostGIS measurement adapter implemented and tested.
Twenty measurement tests and 387 full backend tests passed.

This provides partial implementation evidence for P7.3.
Boundary approval, persisted classification evidence,
authorization, and version revalidation remain outstanding.

No additional weighted checkpoint credit is claimed.

### Boundary lifecycle acceptance — 2026-12-08

Boundary lifecycle services passed 17 focused native tests
and the full regression of 404 backend tests.

This supports boundary management and geographic validation
implementation. It does not establish official boundary
accuracy, authoritative classification persistence, or
complete production authorization.

No additional weighted checkpoint credit is claimed.

### Geographic validation service acceptance — 2026-12-08

Native PostGIS acceptance verifies geographic classification,
evidence persistence, authorization, operation replay,
transactional audit rollback, boundary replacement,
reactivation, and deactivation.

Focused acceptance: 23 passed.
Full backend regression: 427 passed.

Supports P7.3 geographic uncertainty validation and P7.4
version revalidation at the service layer.

API integration, consistent freshness reads, location
replacement acceptance, trusted fallback policy, and full
authorization acceptance remain outstanding.

No additional weighted checkpoint credit is claimed yet.


## Accelerated offline workflow acceptance (2026-12-09)

Protected geographic validation and version revalidation
are integrated into desktop and mobile field workflows.

Independent property synchronization retains conflicted
encrypted operations while allowing unrelated selected
properties to continue within the current batch.

Same-property blocking applies within that batch.
No automatic overwrite, rebase or background upload
is authorized.

Foreground synchronization retains session, ownership,
PIN, expiry, expected revision and operation identity
safeguards.

Final automated regression evidence:

- Frontend: 345 passing tests.
- Native backend: 460 passing tests.
- Combined: 805 passing tests across two separate runs.
- TypeScript and production frontend build passed.
- Synthetic relational, spatial and private media recovery passed.

Physical-device, multi-device concurrency, operational
security, official geographic data and production
rollout acceptance remain outstanding.

Weighted implementation completion: 78.75% (31.5/40).

## 2026-12-09 - Multi-device synchronization evidence

Implemented encrypted persistent conflict metadata, property-specific
upload blocking, independent property continuation, and conditional
offline snapshot writes.

Implementation evidence:

- frontend/src/pwa/offlineVault.ts
- frontend/src/pwa/locationBatchSync.ts
- frontend/src/features/field/FieldWorkspace.tsx

Automated acceptance evidence:

- frontend/src/pwa/locationBatchSync.test.ts
- frontend/src/pwa/locationConflictGuard.test.ts
- frontend/src/pwa/offlineVaultPersistence.test.ts
- frontend/src/features/field/LocationSync.test.tsx
- backend/gis/multi_device_acceptance.py
- scripts/test_backend_native.py

Five native concurrency scenarios passed using independent database
connections and synthetic records.

Existing location revision protections remain enabled.

No automatic conflict overwrite, automatic rebase, or background
upload was introduced.

Physical mobile and operational network acceptance remain pending.

## 2026-12-09 - Explicit sync lock

NFR-SEC-001 / approved offline PIN access: LocationSync offers a manual lock
that clears decrypted details and aborts foreground work without deleting
commands. LocationSync.test.tsx covers lock during pending unlock and upload,
including late completion. Physical-device acceptance remains pending.

## 2026-12-09 - Accelerated frontend integration evidence

| Requirements | Implemented behavior | Executed evidence | Limits |
| --- | --- | --- | --- |
| IAM-002/003/004/007, NFR-SEC-001 | Account cache isolation; cancellation-aware session/owner reconciliation; authentication signal revalidation; encrypted view invalidation; explicit removal/sign-out loss acknowledgement | App.access.test.tsx, api.lifecycle.test.ts, lifecycle.test.ts, OfflinePreparation.test.tsx, OfflineRecords.test.tsx, OfflineQueueSecurity.test.tsx, offlineVaultPersistence.test.ts | Server authorization preserved; physical and operational review pending |
| PRO-004/005/006, GIS-003, NFR-ACC-001 | Server-wide housing search/status and pagination, related-record links, housing-to-selected field/map navigation, explicit retry/unavailable states | HousingRegistry.test.tsx, MobileFieldWorkspace.test.tsx, existing navigation tests; desktop property browser checks | No inferred occupancy, head, family or offline relationship projection |
| GIS-002/004, NFR-SEC-001 | Mobile 409 comparison, explicit discard/reload, immediate offline upload abort, same UUID/revision retention, conditional expiry | LocationSync.test.tsx, MobileFieldWorkspace.test.tsx, vault persistence/security tests | No auto-rebase, overwrite, background upload or production acceptance |
| ANA-001/003, GIS-006 | Record-location count labels distinguish overview coverage from usable/verified spatial coverage | Dashboard.test.tsx, Reports.test.tsx, existing protected server aggregate | Overview counts remain separately queried, not an atomic snapshot |
| NFR-ACC-001, GIS-007/008 | Capture controls precede validation details in existing mobile sheet | Real Edge field checks at 320/360/390/412/768/1024/1440px; 16 mobile component tests after fix | Synthetic browser APIs, not physical phone or official GIS acceptance |

Final consolidated frontend regression: 390 passed / 65 files, including the
control-order and shared API cancellation fixes. Production build and
touched-file formatting passed. Five Chromium modes cover responsive shell,
mobile field, property GIS, encrypted offline lifecycle and PWA shell/cache.
The offline harness verifies PR-17 conflict persistence, blocking and explicit
discard before retry rather than attempting to bypass the conflict guard. No requirement
is promoted to complete production acceptance. Weighted upgrade completion stays
78.75% (31.5/40), change 0 percentage points. See IMPLEMENTATION_STATUS.md.

## 2026-12-09 — Runtime demonstration evidence

IAM-002/003 and NFR-SEC-001: live unauthenticated session/GIS denial, CSRF cookie
and rejection probes passed. Explicit local-CA HTTPS chain/hostname verification
passed; default Windows/device trust and live authenticated acceptance remain open.
GIS-002/004 and offline security: all five production-build Edge modes passed;
expiry purge assertion now waits for actual IndexedDB completion. Native regression
passed 460 tests in an isolated PostgreSQL 18/PostGIS cluster. Frontend passed
390 tests, TypeScript and build. This does not establish physical acceptance.
Separate private static demo ingress validated, not launched. Completion stays
78.75%, change zero. See DEMO_READINESS_2026-12-09.md for commands and limitations.
Native concurrency additionally reran successfully: 5/5 isolated scenarios;
physical-device acceptance remains pending.

## 2026-12-09 — Synthetic dataset preparation

PRO-001/002/004/005/006 and GIS-002/008, NFR-SEC-001/NFR-MNT-001:
seed_demo composes existing resident revisions and household assignment/movement
services in a pinned isolated PostgreSQL transaction, defaulting to rollback.
Fixed synthetic namespace conflicts stop; no operational data is reset or updated.
Twenty-six new acceptance cases cover counts, relationships, revisions/audit,
dry-run/failure rollback, preservation, duplicate and database/actor refusal.
Relevant native household/profiling regression: 92 passed. No real contacts,
health/4Ps data, geographic coordinates, boundary activation or verification.
No running demo invocation or production/physical acceptance. Tracker unchanged
at 78.75%. See SYNTHETIC_DEMO_DATA.md for source, commands and remaining prerequisites.

## 2026-12-12 — REG-02A.3 resident profile details

User-approved resident details redesign traces to PRO-001..003/006/011,
IAM-004 and NFR-ACC-001/NFR-MNT-001. `ResidentProfileDetails.tsx`, scoped
`residentDetails.css` and `Profiling.tsx` preserve existing protected reads,
fields, dated relationships and household/GIS/health links, with compact identity,
visible archive state, header actions and accessible section navigation.
Restore uses existing archival persistence; forms and security contracts stay
unchanged. Profiling regression: 73/73, including four new focused tests.
Synthetic Edge desktop/mobile checks and production build pass. See
IMPLEMENTATION_STATUS.md for commands, failed iterations and limits. Design
acceptance remains pending; no production or weighted completion credit added.

## SEC-01B — native Redis acceptance (2026-12-13)

IAM-002/003/004/007 and NFR-SEC-001: approved local Redis infrastructure now
supports the existing fail-closed backend without changing policy values, CSRF,
authentication or health permissions. `backend/common/test_rate_limits_redis.py`
adds ten actual Redis tests: Lua/concurrency/expiry/Retry-After, independent
budgets, ACLs, noeviction, outage/recovery, AOF restart, synthetic authenticated
reads and GIS replay/revision preservation (GIS-004, PRO-006). Full isolated native
backend regression: 616 passed; final focused minimal-ACL run: 10 passed.
Live localhost/Vite CSRF is 200. HTTPS gateway and final authenticated browser
acceptance remain outstanding; no production/mobile/offline acceptance credit.
See `backend/SEC01B.md` for exact commands, files and operational limitations.

## BASE-04 - development recovery (2026-12-13)

IAM-002/003/004/007, NFR-SEC-001 and NFR-MNT-001: recover the existing native
development services without schema/domain/security-policy changes. Guarded
`scripts/bims-dev.ps1` and `scripts/native_dev_service.py` prevent duplicate app
starts and stop only recognized processes. Saved explicit allowed hosts reload
on coordinated restart. Direct/Vite/HTTPS CSRF is 200, unauthenticated protected
reads remain 403 and private/no-store. Caddy header sanitization is observed;
Vite stays loopback-only; trusted rate-limit proxies remain empty.

Current source: 616 isolated backend tests and 466 frontend tests pass; build,
OpenAPI and synthetic resident/mobile-field browser checks pass. Existing lint,
format and standalone schema-runner prerequisite findings remain documented.
No operational data/migration/Git mutation. Physical-device, live authorized
session and protected route acceptance remain open. Weighted completion unchanged
at the latest SEC-01B 77.5% baseline; see [BASE04_RECOVERY.md](BASE04_RECOVERY.md).

## BASE-04.1 - lifecycle locking (2026-12-13)

NFR-MNT-001 and preservation of NFR-SEC-001: user-authorized bounded exclusive
workflow/native lock acquisition, clear busy/timeout messages and reliable handle
cleanup. Status remains serialized to avoid reporting an in-progress coordinated
transition as settled. Acceptance uses isolated processes and fake service
adapters; preserve ownership guards and do not modify operational DB/Redis or
restart healthy services. See BASE04_LIFECYCLE_RELIABILITY.md for final evidence.

Final evidence: 9 Windows and 9 Debian isolated cases pass, covering actual
exclusive-lock ordering, busy timeouts, failure cleanup, owner-exit recovery and
unknown-process refusal. Ruff lint/format and whitespace checks pass; live
read-only status succeeds. No operational service changes or DB/Redis/API writes;
overall completion remains 77.5%, delta zero. Platform-opposite skips are expected.

## BASE-06 - complete-system audit and roadmap (2026-12-13)

All 58 SRS functional/nonfunctional IDs are covered in
[REQUIREMENTS_COMPLETION_MATRIX.md](REQUIREMENTS_COMPLETION_MATRIX.md) and its
[full 13-column CSV](REQUIREMENTS_COMPLETION_MATRIX.csv). Eighteen EXT-/SCOPE-
rows distinguish dated additional approvals from proposed/unapproved workflows.
Each row records implementation/source/test evidence, gaps, risk, dependencies,
task IDs and acceptance criteria; these statuses do not award upgrade credit.

[BASE06_SYSTEM_AUDIT.md](BASE06_SYSTEM_AUDIT.md) assesses all requested modules
and missing appointment/case domains, actual lifecycle/pagination behavior,
security/privacy/scale/operations and the 31/40 arithmetic. The
[master roadmap](DEVELOPMENT_COMPLETION_ROADMAP.md) contains 45 uniquely identified,
dependency-aware tasks with scope, tests, affected systems, gates and status.
The [UI inventory](BASE06_UI_WORKFLOW_AUDIT.md) preserves existing Ash & Pencil,
Residents/GIS features and distinguishes implemented actions from placeholders.
Source/document inventory: BASE06_INSPECTION_INVENTORY.csv.

BASE-06 is documentation and static audit only. Earlier 616 backend / 466 frontend
/ 18 lifecycle results were inspected, not rerun. No live/device acceptance or
production completion is claimed. Completion stays 77.5%, change zero.
# B06-REG-01 acceptance follow-up — 2026-12-13

Parallel manual family-regression follow-up: latest isolated full backend result
is **787 passed in 75.78s**, including the unchanged reported family fixture and
current parallel profiling work. The admission guard on same-household family
reassignment was an unintended earlier regression; the scoped correction is
already present, while assignment/transfer admission safeguards remain. No
additional application edit or protected profiling-file edit was required.

PRO-004/PRO-006 and EXT-FAM-001 membership service/API evidence:
`backend/households/services.py`, `backend/households/views.py`,
`backend/households/test_membership_integrity.py` and
`backend/households/test_membership_concurrency.py`. Complete history validation,
date-independent open membership checks, fresh participant admission validation,
resident-first row locking and locked direct PATCH preserve period integrity.
Historical/ambiguous state is refused without cleanup; same-household family
eligibility and existing authorization remain compatible.

Acceptance: 57 new cases (ten real PostgreSQL concurrency cases), 179 related
regressions passed, full shared-worktree backend 717 passed, existing native GIS
concurrency 5/5 passed. Django checks/migration-state/OpenAPI and targeted Ruff
passed, with existing deploy warnings and unrelated lint findings documented in
[the dedicated report](B06_REG01_MEMBERSHIP_INTEGRITY.md). PRO-006 remains partial
pending B06-REG-02 archive/lifecycle decisions. Permanent database backstop requires
separate review and approval; no operational migrations or data edits occurred.
Offline/GIS score remains 77.5% (31/40), delta 0; no production acceptance inferred.

## DEP05 cloud demonstration packaging (2026-12-13)

NFR-SEC-001 and IAM-002/IAM-003: separate Railway deployment settings preserve
server authorization, session/CSRF/secure-cookie controls and restricted Redis.
Deployment packaging uses existing GIS-002/GIS-004 and PRO-001 contracts without
schema or domain changes. Evidence: Dockerfile, .dockerignore, railway.json,
infra/railway, backend/config/railway_settings.py, common/test_railway.py and
scripts/check_railway_caddy.py. Operator mapping, tests, rollout/rollback and
unverified cloud gates: [DEP05_RAILWAY.md](DEP05_RAILWAY.md). No completion credit
or real-data/production acceptance; original upgrade remains 77.5%, delta zero.

DEP05 independent-review follow-up preserves NFR-SEC-001/IAM-002/IAM-003:
`backend/common/deployment_health.py` is Railway-only and loopback-only, with Caddy
external denial; normal API authentication, CSRF and counter protections are retained.
Explicit host/secret/restricted-password checks, process-group cleanup and context/LF
regressions: 140 targeted tests passed. Full evidence and open cloud/image gates in
[DEP05_RAILWAY.md](DEP05_RAILWAY.md). Completion stays 77.5%, delta zero.

## 2026-12-14 - Consolidated recovery validation

PRO-001/NFR-DAT-001/NFR-MNT-001: controlled directory-response tests in
frontend/src/demo/store.test.tsx reproduce loss of a confirmed resident create
and edit. The provider retains only writes newer than that request; a later
explicit refresh still replaces old rows. Existing failure/unmount safeguards
remain tested. Both resident registration test files now assert the generated
route in addition to their existing detail assertions. No server contract changes.

NFR-ACC-001/NFR-MNT-001: property browser checks record real viewport/element
bounds and assert the existing 1280px details row and 1440px details column.
Retained harness corrections cover actual grouping controls, current button
labels, native resident dialog and accessible flex navigation. No UI redesign.

Fresh checks and remaining limits are recorded in REPOSITORY_SYNC_2026-12-14.md.
This increment awards no completion credit and does not close B06-REG-02A.5.4
or implement OPS02. Publication requires a separate approval.

## 2026-12-14 - Final recovery acceptance

Confirmed resident create/edit state survives an older
in-flight directory response. Two controlled regressions
cover this behavior. A later explicit refresh remains
authoritative.

Housing directory grid, heading, search and table width
constraints are corrected. Table scrolling remains
available. Responsive browser acceptance passes all
seven tested widths.

GIS property browser acceptance verifies intended
desktop geometry and nearby marker grouping behavior.

Recorded backend, frontend and six browser acceptance
suites passed during recovery. These synthetic results
do not replace physical-device or deployment acceptance.

No additional requirement completion credit is awarded.
The original offline/GIS tracker remains 31/40 (77.5%).

## 2026-12-18 - Account security Batch 1

IAM-002/003/006/007, NFR-SEC-001 and NFR-ACC-001: user-authorized temporary
password issuance, persistent first-login restriction, password validators,
transactional session invalidation, MFA preservation, accessible change form and
offline exclusion. See ACCOUNT_SECURITY_BATCH1.md for implementation and actual
validation. No operational access migration, lost-MFA recovery or publishing.

## 2026-12-19 - Account security Batch 1.1

IAM-002/003/005/006/007 and NFR-SEC-001/NFR-ACC-001: owner-approved persistent
activation eligibility prevents temporary and token recovery from overriding
administrative deactivation; additive accounts/0006, strict directory state and
server checks retain managed isolation. The resident error focus now runs before
paint, with a controlled regression preserving existing state/accessibility tests.
Owner approved 24-hour default (60 seconds..7 days), one-minute disclosure and
direct private handoff to the verified holder. Isolated Redis and synthetic real-
browser acceptance were separately authorized. Evidence, exact references, source
checkpoint, remaining limits and final outcomes: ACCOUNT_SECURITY_BATCH1_1.md.
No operational access, publishing or completion rescoring.

## 2026-12-20 - Account security Batch 1.2 final acceptance

IAM-002/003/005/006/007, NFR-SEC-001 and NFR-ACC-001: accumulated migration 0007
classifies inactive managed accounts explicitly; shared lifecycle guards deny
inconsistent authentication/recovery. Controlled reactivation requires verified
administrator review and fresh unused operation MFA under existing shared budgets,
removes exceptional grants, invalidates credentials/sessions, and atomically audits
success with temporary mandatory-change issuance. Administrator role separation
is retained. No operational migration or Batch 2 approval.

Production credential-path exception reports now suppress all stack-local copies
and form data, with synthetic text/HTML/default-filter and real HTTP audit-failure
regressions. The existing real-browser harness adds controlled-reactivation and
private-disclosure acceptance. Denial auditing remains an owner/lead policy decision;
no new policy was introduced. Evidence and remaining limits:
[ACCOUNT_SECURITY_BATCH1_2_FINAL.md](ACCOUNT_SECURITY_BATCH1_2_FINAL.md).
Original offline/GIS completion stays 31/40 (77.5%), delta zero.

## 2026-12-20 - BIMS-B01.2-CLOSE approved denied-attempt auditing

IAM-006/007, IAM-002/003/005 and NFR-SEC-001: the approved closeout work order
supersedes the earlier denial-audit gate. Meaningful authenticated/authorized
reactivation business denials create one existing-infrastructure AuditEvent after
mutation rollback. Fixed categories, verified actor/target attribution, issuer
fallback without submitted identifiers, fail-closed audit outages, unchanged
malformed/CSRF/unauthorized/rate behavior and success atomicity have focused tests.
Standalone concurrency adds success/denial accounting without fixture redesign.
Browser acceptance reads the actual persisted events and checks exact sanitized
metadata, actor/correlation/target validity and absence of rate-denial events.

Evidence, exact commands, current checkpoint inventory/message and remaining
limits are in the closeout section of ACCOUNT_SECURITY_BATCH1_2_FINAL.md.
No schema migration or retention policy change; last-administrator consistency
is explicitly deferred to Batch 3/operational preflight. Offline/GIS completion
remains 31/40 (77.5%), delta zero. No staging/commit/push/merge/deploy is authorized.

## 2026-12-20 - BIMS-B02-DESIGN (proposal, no implementation)

IAM-001/002/003/004/005/006/007, NFR-SEC-001/PRI-001/ACC-001/MNT-001:
[STAFF_IDENTITY_BATCH2_DESIGN.md](STAFF_IDENTITY_BATCH2_DESIGN.md) maps inspected
source constraints to a proposed managed unassigned identity, separate first
role assignment, initial temporary credentials, mandatory change and preserved
review/session/audit boundaries. Acceptance cases B02-01..B02-18 are planned,
not executed or requirement completion credit. The design explicitly separates
legacy unmanaged users, nullable managed roles and the operational-access gate.

A proposed origin/nullable-role migration, API compatibility/revision contracts,
new-cohort credential protocol, legacy writer boundaries, cancellation policy,
denial auditing and Step E scope await owner/technical-lead review (D1-D7).
No source, migration, dependency, deployed account or operational data change.
No Batch 3/4, commit, push, merge or deployment. Original offline/GIS remains
31/40 (77.5%), delta zero; design is not production or functional acceptance.

## 2026-12-21 - BIMS-B02-IMPLEMENT (validation in progress)

The explicit implementation instruction resolves D1-D7 and the five corrections.
IAM-001/003/006 map to atomic identity creation/first assignment and verified audits;
IAM-002/005/007 to role/lifecycle/credential/token/revision/race and migration boundaries;
IAM-004 to preserved explicit sensitive grants and operational isolation;
NFR-SEC-001/PRI-001 to strict validation, bounded post-rollback denial audits,
redaction/private disclosure and managed/session/private-cache guards;
NFR-ACC-001 to separate labelled forms, confirmation/focus/conflict/filter states;
NFR-MNT-001 to isolated suites, migration worker, schema, build/browser and provenance.

[The B02-01 through B02-18 matrix](STAFF_IDENTITY_BATCH2_ACCEPTANCE.md) names concrete
test locations and honestly marks final-source acceptance pending. Existing historical
test counts are not new evidence. No operational endpoint integration, administrator
provisioning, deployment or unrelated offline/GIS completion is credited. Original
offline/GIS remains **31/40 = 77.5%**, delta **0 percentage points**.

Final B02 disposition: B02-01..B02-17 passed within approved synthetic A-D acceptance;
B02-18 tooling passed (1496 backend + 326 subtests, 576 frontend, 21 standalone races,
both schema modes, Ruff/typecheck/build/format and real HTTP browser). B02-18 final
provenance/independent native cleanup remain blocked or unexecuted after the tool
approval service usage-limit failure. Final repository/status and tracked/untracked
whitespace checks passed using available repository-only operations. The authoritative
final addendum in STAFF_IDENTITY_BATCH2_ACCEPTANCE.md gives exact evidence and limits.
No unrelated operational, production, Batch 3/4 or offline/GIS completion is credited.

## Batch 2 final closeout - 2026-12-21

B02-01 through B02-17: passed within approved synthetic local
A-D scope.

B02-18: passed within the defined local verification scope.
Final source/build/runner fingerprints, five acceptance snapshot
comparisons, tracked/untracked inventory checks and targeted
independent native/Windows cleanup checks passed.

Evidence: docs/STAFF_IDENTITY_BATCH2_ACCEPTANCE.md and retained
ignored local acceptance manifests/snapshots.

No production, physical-device, trusted HTTPS or operational
endpoint acceptance is inferred from these results.
No unrelated requirements receive completion credit.

## Batch 3 final closeout - 2026-12-21

IAM-001/003/006: dedicated administrator identity creation,
trusted MFA enrollment, separate credential issuance and
transactional accountability.

IAM-002/005/007: lifecycle eligibility, canonical revisions,
fresh MFA, replay protection, mandatory password replacement,
session boundaries and last usable administrator protection.

IAM-004: preserved role separation, exceptional-grant
boundaries and managed operational isolation.

NFR-SEC-001/PRI-001: strict validation, bounded denial audits,
private credential disclosure, rollback and cancellation
safeguards.

NFR-ACC-001: dedicated administrator directory, explicit
review and confirmation, conflict and eligibility states.
Full administration redesign and human UAT remain pending.

NFR-MNT-001: additive migration, reverse guard, dedicated
regression/concurrency coverage, schema/build validation,
source provenance and targeted cleanup.

Evidence: ADMINISTRATOR_PROVISIONING_BATCH3_ACCEPTANCE.md.

These mappings record scoped implementation and synthetic
acceptance evidence, not complete requirement certification.

No production, physical-device, trusted HTTPS or operational
endpoint acceptance is inferred. No additional offline/GIS
completion credit is awarded.

## 2026-12-27 - B01.1 persisted housing building use

PRO-014 / PRO-004 / NFR-SEC-001 / NFR-MNT-001: HousingUnit.building_use,
HousingUnitSerializer and HousingUnitViewSet persist/filter the unchanged approved
vocabulary. Migration 0005 adds a defaulted field and SQL check, preserving existing
identities/relations without inference. HousingRegistry/HousingDetailsEditor and
shared adapters provide create/edit/read/filter compatibility. Focused tests:
households/test_building_use.py, HousingRegistry.test.tsx, HousingDetailsEditor.test.tsx
and householdApi.test.ts. Execution evidence/failures/timings are in the external
BIMS-B01.1-IMPLEMENTATION-REPORT.md; design/API details in B01_1_BUILDING_USE.md.
No operational migration or production/physical/offline acceptance is inferred.
Offline/GIS completion remains 31/40 = 77.5%, delta zero.
