# B01.1 — persisted housing building use

User-authorized local increment, 2026-12-27; PRO-014. This is descriptive
building use, independent of property type, occupancy, residency, zoning or
permit approval. No managed-account isolation or offline projection changes.

## Stored vocabulary and migration

Exact values: `Not recorded`, `Residential`, `Commercial`, `Mixed-Use`,
`Institutional`, `Other`. The existing frontend `BUILDING_USE_OPTIONS` is
unchanged; the backend tuple is checked against it by a focused regression.

`HousingUnit.building_use` is non-null text (maximum 20), with model default
`Not recorded`, model choices and `housing_building_use_valid` SQL check.
Migration `households/0005_housingunit_building_use` depends on `0004` and adds
the field/default followed by the constraint. Existing records become
`Not recorded`; no classification inference, identifier rewrite, relationship
cleanup or custom data migration. Reverse migration drops the new field/check;
classification data would be lost on reversal, so reversal is not a retention
or production rollback policy. No operational migration was executed.

## API compatibility

`/api/v1/housing-units/` and detail responses include `building_use`.
POST omission defaults to `Not recorded`; PATCH omission preserves the stored
value. Explicit values must match the vocabulary (empty/null/unknown rejected).
GET list supports exact `building_use` filtering, composed with search,
pagination and `is_active`. Invalid filter choices return validation errors.
Existing model permissions, lifecycle actions, locking and auditing still apply.
Legacy clients omitting the field continue working. This does not guarantee
mixed-version backend deployment before the database migration is reviewed.

## Frontend

Housing registration defaults to `Not recorded`; the existing shared options
populate registration and metadata editing. Editing sends changed fields only.
Details/directory show building use separately from property type. Directory
filtering is server-side and resets the page; cancellation/error/refresh behavior
is retained. The shared housing adapter maps to `buildingUse`; property API
types retain `building_use`. Optional response typing/fallback tolerates older
responses without inferring a value.

Offline preparation still selects only the previously approved fields; housing
offline copies retain IDs/references only. Location commands, revision UUIDs,
coordinates, verification and household occupancy are unchanged. Existing
synthetic profiling previews continue using their established vocabulary.

## Validation and review boundary

Focused PostgreSQL/PostGIS tests cover defaults, all options, API/SQL rejection,
read/write restrictions, round trips/omission, filtering, existing-record and
occupancy preservation through migration, and unchanged location/occupancy on
metadata updates. Frontend tests cover registration, changed-field edits,
confirmed save/reopen/reload, property type independence and server filtering.
Existing housing lifecycle, GIS and offline regressions are included.

Actual executed commands, outcomes, failures, timings, complete diff and final
status are recorded in the external `BIMS-B01.1-IMPLEMENTATION-REPORT.md`.
No commit, push, merge, deployment, production DB connection or production
migration is authorized/performed. Engineering review is the next gate;
synthetic acceptance is not release/physical-device/production acceptance.

### Executed local B01.1 acceptance

- Final isolated PostgreSQL/PostGIS backend group: 78 passed in 5.69s.
- Housing/GIS/offline frontend group: 239 passed across 30 files in 20.02s.
- TypeScript check and production build passed; Vite build 5.13s.
- Fresh isolated migration consistency, Django ordinary check and OpenAPI passed.
- Deploy check retained existing security.W004 and security.W008 warnings.
- Targeted Ruff lint/format, Prettier check and git diff --check passed.
- Initial new backend tests: 7 failed, 45 passed, 1 teardown error. Corrected
  multipart-vs-JSON fixtures and rollback migration test (no protected-table flush).
  Corrected backend rerun: 52 passed in 3.48s before final compatibility expansion.
- Initial frontend sandbox startup was blocked; elevated run had 50 passed,
  1 ambiguous Not recorded query failure (fixed). Two test-only TypeScript errors
  and four new-test Ruff line-length findings were corrected before final passes.

Recommendation: ready for engineering review of B01.1 locally, not release or
production acceptance. No commit or operational migration has been performed.