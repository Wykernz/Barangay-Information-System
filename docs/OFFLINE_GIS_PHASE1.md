# Offline-first PWA/GIS upgrade: Phase 1 inspection and plan

Source: user master implementation prompt supplied 2026-11-29. Phase 1 only.
Progress: overall scope 36% estimated implementation coverage; inspection/plan
100%. Scoring and evidence: `IMPLEMENTATION_STATUS.md`.

## Inspected baseline and reusable functionality

- Branch `Main`, initial HEAD `65f5471`. No branch reset or record deletion.
- One Vite/React/TypeScript application, React Router, Axios session/CSRF client,
  TanStack Query, existing responsive navigation/styles, local branding assets.
- Django/DRF with strict read/write model permissions, custom staff accounts,
  separately authorized health workspace, private resident photos, audit events,
  versioned form definitions, explicit OpenAPI and environment configuration.
- PostgreSQL is authoritative. PostGIS/GeoDjango is already the selected spatial
  architecture behind `DJANGO_ENABLE_GIS`; this workstation's native runtime
  has not been verified. No second database or mobile application is needed.
- Physical property = existing `HousingUnit`. `HouseholdOccupancy` associates
  many households with a unit over time. A Family belongs to a Household;
  Resident joins it through effective-dated HouseholdMembership. Preserve all
  these identities and histories; do not add a duplicate Property model.
- `HousingLocation` stores optional point revisions with source/collection
  method/CRS/accuracy, verification personnel/time and supersession. Existing
  save service locks parent rows and checks expected occupancy/location IDs.
  It lacks a full offline version/idempotency/boundary-version contract.
- Database resident, household, housing and family registries; dated assignment,
  transfer/end/move services; aggregate overview; audit UI; printable supplied
  KP forms. Keep existing profiling flows and visual system.
- Leaflet, Esri hybrid adapter, configurable street/satellite/hybrid layers,
  failure states, source/license metadata, household-to-map links, manual pinning,
  unique housing-unit markers, explicit unmapped states and optional licensed
  local XYZ serving are reusable. Household-driven map data omits vacant units;
  selecting one shared-unit marker currently selects a household rather than a
  complete property/household/family/resident panel.
- The bundled Payahan polygon is explicitly indicative HDX data, not an official
  verified boundary. The frontend currently accepts `indicative` metadata only;
  future verified data needs a compatible versioned contract. Fit-to-boundary
  is an explicit action, not automatic initial fitting.
- No manifest/service worker/PWA plugin, IndexedDB/Dexie store, browser GPS,
  Turf-based uncertainty validation, offline session policy, durable operation
  queue or synchronization center was found. Session fixtures are not offline
  persistence. Existing source-date/license data is not official verification.
- Current npm scripts provide typecheck, tests, build and formatting. ESLint,
  Playwright/e2e scripts and CI workflows are absent. Tests use Vitest and
  pytest/pytest-django. Separate PostgreSQL test database provisioning is blocked
  by the application role's expected lack of CREATEDB.
- No production `infra/` deployment exists. `scripts/dev.py` and Vite bind to
  localhost and do not establish trusted HTTPS LAN deployment.

## Phase sequence and anticipated file changes

These paths describe future work, not files already created or approved phases.
Every phase must include its tests, decision/traceability updates, validation,
completion score and descriptive commit. Do not proceed to the next phase while
its prerequisite gate remains unresolved.

| Phase | Implementation and likely files | Exit evidence |
|---|---|---|
| 1 Inspection/plan | Update `AGENTS.md`, `docs/DECISIONS.md`, scope notes in SRS/architecture; add this plan, `IMPLEMENTATION_STATUS.md`, validation report; review and commit existing working changes | Inventoried relationships, reusable code, gaps, risks, command results and scored baseline; no dependencies/migrations |
| 2 Boundary/PWA foundation | `frontend/vite.config.ts`, `frontend/package.json`/lock; proposed `frontend/src/pwa/`, manifest/icons and update UI; `frontend/public/maps/` metadata contract; boundary API/model design | Installable shell, offline fallback, controlled updates, zero sensitive API caching, boundary unavailable/unverified/verified states; approved data source required to claim official coverage |
| 3 Responsive interface | Existing workspace/profiling/GIS styles; proposed `frontend/src/features/field/`; reusable connection/status controls | Desktop and narrow-screen workflows, keyboard/touch checks, no unrelated redesign; physical-device test record required for mobile completion |
| 4 GIS/layers/dashboard | `GeographicMap.tsx`, `MapPage.tsx`, map API adapter; proposed GIS statistics/layer modules | Property-level markers including vacant units, shared-property panel, source-backed layers, fit/mask/cluster/filter controls, distinct authoritative counts and missing-data handling |
| 5 Backend/database | `backend/gis/{models,serializers,services,views}.py`, migrations, `backend/households/map_views.py`, `backend/config/urls.py`; proposed boundary/version/verification and health endpoints | Reviewed additive migrations, Polygon/MultiPolygon validation, optional coordinates, version conflicts, permission/audit/transaction tests on PostgreSQL/PostGIS; no record backfill that invents facts |
| 6 Registry integration | Existing housing/profiling/family/detail components, shared property-location section and GIS API adapter | Same saved property reachable from registry/map, complete authorized associated records, location metadata/actions, no session-only operational writes |
| 7 GPS/geofencing | Proposed `frontend/src/features/gis/gps.ts` and boundary evaluator; authoritative `backend/gis` service/actions | Permission denial/timeout/recapture tests; approved accuracy/tolerance configuration; INSIDE/OUTSIDE/NEAR_BOUNDARY/UNKNOWN; uncertain records flagged, never automatically deleted; explicit boundary-version revalidation |
| 8 Offline stores/maps | Proposed `frontend/src/offline/` schema, scoped download service and offline session guards; reviewed boundary/layer packages | Approved data allowlist, device access/expiry/loss policy, authorized offline search/field capture, persistence across restart/update, licensed fallback layers, logout handling that protects pending work |
| 9 Sync/conflicts | Proposed `frontend/src/features/sync/`, durable queue and server sync service/endpoints/migrations | Unique operation IDs, idempotent retries, record-version conflicts, transactional validation, rejection visibility, manual/active-session auto-sync and explicit conflict review; no silent overwrite |
| 10 Security/deployment/acceptance | Proposed `infra/`, health/readiness checks, CI/lint/e2e configuration, operations/backup/restore/mobile acceptance docs | Trusted HTTPS LAN clients, private database/storage, production processes, tested restore, device/accessibility/security acceptance and stakeholder sign-offs |

Phases 4 and 5 must be coordinated: frontend contracts can be specified and
tested with explicit synthetic stubs in Phase 4, but database dashboard/marker
acceptance waits for authoritative APIs in Phase 5. Do not publish synthetic
statistics or mark Phase 4 operationally verified before that integration.

## Risks and decisions to resolve before dependent implementation

1. The new target supersedes online-only descriptions. Retain one deployment,
   one codebase and central database; select actual host, LAN naming, certificate
   trust and allowed origins before installation. No development server exposure.
2. Offline storage increases exposure if a phone is lost or shared. Define record
   minimization, device enrollment, offline expiry/unlock, encryption/key custody,
   revocation limitations, logout and unsynchronized-record handling before
   downloading personal records. Do not silently wipe pending work on updates.
3. No verified official boundary or purok dataset has been supplied. Name a
   source/verification owner, licensing and version process. Keep indicative and
   unknown states; calculated measurements must remain separate from legal area.
4. Verify GDAL/GEOS/PostGIS and isolated database tests before spatial migration
   acceptance. Retain migration history, protected references and existing data.
5. Sync needs server-enforced operation idempotency and record versions. Existing
   location revision checks are a useful base, not a complete sync engine.
6. Decide accuracy/tolerance values with field/GIS owners. GPS, boundary status
   and residency classification remain distinct; no invented survey precision.
7. Offline map licensing/storage budgets and provider failure behavior need
   review. Do not bulk-download commercial/public tiles without permission.
8. Health/case data must remain excluded from generic offline downloads. Existing
   explicit server capabilities remain authoritative for all upload/download paths.
9. Full test-database and native-GIS checks, actual Android testing, accessibility,
   HTTPS LAN access and backup restoration are mandatory acceptance gaps.

## This phase's changes and operating commands

No dependencies installed, no database migrations created/applied, no new PWA,
offline storage, GPS or synchronization behavior enabled. Existing local source
changes are reviewed separately from the upgrade plan. Backup/editor fragments
remain local; environment files, data and credentials are never committed.

Continue local development with `docs/RUNNING.md`. Reproducible command results
and unavailable checks are recorded in `VALIDATION_2026-11-29.md`. Localhost
development is not proof of LAN/mobile/PWA or production readiness.
