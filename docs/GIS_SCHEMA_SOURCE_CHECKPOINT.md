# Additive GIS schema source checkpoint

2026-12-07, Asia/Manila. Source implementation only, based on reviewed 3adb014.
**Migration 0002 has not been executed. Authoritative GIS is not operational.**

## Implemented source

`backend/gis/boundary_models.py` defines BoundaryVersion, BoundarySelection,
BoundaryActivation and LocationGeographicValidation. gis/models.py reexports
them for Django discovery. The HousingLocation class body and all existing
location/verification/offline services are unchanged. No frontend/API added.

The four models have explicit UUIDs, protected actor/domain foreign keys,
scope/version and operation/revision uniqueness, policy/tolerance snapshots,
approval-state and classification/reason checks, finite numeric bounds with
explicit nullable states and history lookup indexes. Generic permissions are
view-only; custom register/approve/reject/activate/revalidate capabilities are
defined without assignments. No production tolerance, scope or geometry seed.

`0002_boundary_validation_evidence.py` adds only these four tables and depends
on GIS 0001, audit 0001 and the custom user migration. Its frozen SQL companions
must ship alongside the Python migration:

- `0002_boundary_validation_evidence.sql`: geometry type/SRID/dimension/validity
  CHECK; point-range and canonical XDR EWKB SHA256 verification; explicit JSON
  provenance/policy/diagnostic validation; boundary payload immutability and
  one-way approval; approved-only same-scope selection; exact deferred activation
  history; locked current-location/boundary/policy/accuracy snapshots; v1 reason
  consistency on stored metrics; append-only history; deferred matching domain
  audit with server-stamped transaction identity; protection against audit
  mutation and GIS table truncation.
- `0002_boundary_validation_evidence.reverse.sql`: removes only the migration's
  own guards after the Python reverse guard succeeds. No CASCADE or data deletion.

The atomic reverse guard locks all four new tables in ACCESS EXCLUSIVE mode and
raises IrreversibleError if any contains rows, before removing guards or dropping
tables. With evidence present, disable the new workflows instead of destructive
reverse migration. No reverse was executed here.

SQL actor checks require active accounts with an explicitly assigned custom
capability, through direct/group membership in this repository's actual Django
auth tables. Health-only accounts are excluded. Superuser status alone is not an
explicit grant for these new SQL transitions. This is defense in depth, not
authentication: a future trusted service must bind the authenticated actor and
scope. A database owner or compromised shared runtime credential can impersonate
an actor or remove guards. Separate runtime/migration ownership and grants remain
unconfigured and require deployment review; no runtime privileges were granted.

Lock order is selection, boundary, unit, location, evidence/history. Existing
location-only writes never acquire selection. Deferred checks require explicit
record_event action/actor/target/operation metadata in the same transaction:
gis.boundary.register/approve/reject, gis.boundary.activate and
gis.location.validate. New models have no generic post_save signals: save without
the required matching audit fails at deferred constraint checking. No new write
services or routes are provided in this checkpoint.

Metric inputs are supplied evidence, not database-computed geospatial distances.
The trigger checks their internal consistency, not their physical truth. Native
adapter, Polygon/MultiPolygon/hole distance acceptance and official boundary
approval remain pending. No indicative Payahan geometry is read or approved.

## PostgreSQL semantics and limits

A CHECK passes on NULL, so approval/input states use explicit IS NULL/IS NOT NULL
branches. PostgreSQL numeric NaN sorts above finite numbers: the closed-lower /
open-upper metric bounds reject NaN, infinities and negatives, matching the
numeric(40,20) integer range. Nullable metrics have explicit null alternatives.
Cross-table approval/scope/snapshot/history checks are triggers, not ordinary
CHECK constraints. Native geometry constraints are unexecuted source.

PostgreSQL coerces numeric(40,20) before row triggers and can round extra scale.
Model validation rejects excess decimal precision for evidence; the future write
service must call full_clean before save and normalize exactly. Direct ORM/raw
SQL can bypass model validation and original precision cannot be recovered after
typmod conversion. Stored classification consistency is checked against stored
values, but the design's stronger raw-input exactness guarantee is not a database
guarantee. Restricted runtime writes and native service acceptance remain gates.

References checked during implementation:
[PostgreSQL CHECK semantics](https://www.postgresql.org/docs/18/ddl-constraints.html),
[numeric special values/coercion](https://www.postgresql.org/docs/18/datatype-numeric.html),
[PostGIS EWKB](https://postgis.net/docs/ST_AsEWKB.html).

## Checks and native blocker

Native startup was attempted with explicit synthetic, unused database settings,
DJANGO_ENABLE_GIS=true and django.setup(). It failed before database connection:
`ImproperlyConfigured: Could not find the GDAL library` (gdal310 through gdal301).
No .env credentials or configured development database were used by that probe.
No GIS replacement/stub, extension installation or security bypass was used.

Migration source was transcribed from model AST without importing GIS. Independent
tests compare all fields/options and frozen helper definitions, verify additive
operation order and exercise the real Python rollback guard with mocked cursor
results. These do not replace MigrationAutodetector or SQL execution. Native-only
model-state comparison is prepared and skipped. Actual makemigrations/state
validation, sqlmigrate, forward/reverse trigger execution, privilege checks and
spatial acceptance remain blocked by missing GDAL/GEOS/PostGIS. No claim that the
unexecuted trigger SQL has passed a PostgreSQL/PostGIS execution parser.

Prepared native tests cover invalid approval/metadata, unapproved/out-of-scope
activation, immutable boundary/history, metric NaN/infinity/negative values,
reason/snapshot mismatches, protected references, duplicate UUIDs, audit rollback
and immutability, explicit actor capability rejection, guarded reversal and
native migration-state drift. Forty-one tests are marked native-only. Synthetic
geometry and measurement fixtures are not official data or native distance tests.

The independently executable PostgreSQL scalar tests use only SELECT expressions
in the existing disposable non-GIS test cluster: NULL, NaN, infinities and numeric
coercion. They create no GIS tables and execute no new migration. Native tests
must later run only in an explicitly approved disposable PostGIS environment.

## Executed commands and results

From repository root, except frontend commands:

```powershell
.\scripts\python.cmd -m ruff check backend
.\scripts\python.cmd -m ruff format --check backend/gis/boundary_models.py backend/gis/models.py backend/gis/test_boundary_integrity.py backend/gis/test_schema_source.py backend/gis/test_postgresql_values.py
.\scripts\python.cmd -m ruff check --isolated --select E,F,I --line-length 100 backend/gis/migrations/0002_boundary_validation_evidence.py
.\scripts\python.cmd -m ruff format --isolated --line-length 100 --check backend/gis/migrations/0002_boundary_validation_evidence.py
$env:DJANGO_ENABLE_GIS='false'
.\scripts\python.cmd scripts/test_backend.py gis/test_schema_source.py gis/test_boundary_integrity.py gis/test_classification.py gis/test_validation_contracts.py -q -p no:cacheprovider
.\scripts\python.cmd scripts/test_backend_isolated.py -q
.\scripts\python.cmd -m ruff format --check backend
git diff --check
# Native startup-only probe (failed at missing GDAL, before DB access):
.\scripts\python.cmd -c "import os; os.environ.update(DJANGO_SETTINGS_MODULE='config.settings', DJANGO_ENABLE_GIS='true', DJANGO_SECRET_KEY='synthetic-source-inspection', POSTGRES_DB='unconnected_synthetic', POSTGRES_USER='unconnected', POSTGRES_PASSWORD='not-used'); import django; django.setup()"
# From frontend:
npm.cmd test -- --run
```

Formatting commands were also run with --write (ruff format) on changed/new
Python files, and migration import sorting with ruff --fix. An ignored local AST
transcription helper produced the migration source; it did not import native GIS
or execute DDL. The startup probe used scripts/python.cmd -c with synthetic
environment variables and django.setup(); its exact native blocker is above.

Focused final run: **121 passed, 41 native skipped**, 0.69 seconds. Full non-GIS
backend results are recorded in IMPLEMENTATION_STATUS.md. The first source run
passed 274 tests with 48 native skips before the transaction-stamp test was added;
the final suite includes 8 existing plus 41 new native tests.
Final full regression: **274 passed, 49 native skipped in 29.92s**.
The disposable synthetic cluster stopped afterward. Ruff lint and changed-file
formatting passed; migration separately linted despite repository migration
exclusion. Full-backend formatting still flags seven pre-existing files:
accounts/health_records.py, accounts/models.py, accounts/roles.py,
accounts/test_access.py, accounts/tests.py, common/tests.py, manage.py.
No unrelated formatting changes were made. Whitespace check passed with Windows
line-ending notices. Frontend regression: **302 passed** across 57 files (23.94s).
No frontend build, browser/mobile or production acceptance was rerun.

## Handoff and next gate

No existing database was accessed/migrated by new schema code. No HousingLocation
data was changed, no classifications backfilled, no staff verification rewritten,
and no capability membership or production configuration set. Existing test
migrations run only in the isolated non-GIS cluster. The new migration was not
applied, including in that cluster.

Progress remains **76.25% (30.5/40), change 0 points**. P7.3/P7.4 authoritative and
native acceptance remain pending. Review source/SQL, then separately authorize
an approved native runtime and disposable migration acceptance. After real native
validation, implement scoped transaction services using the existing policy;
do not expose these models as operational APIs before those gates. Stop here.
