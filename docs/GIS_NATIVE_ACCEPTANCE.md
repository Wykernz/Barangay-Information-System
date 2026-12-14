# Native GIS acceptance

Date: 2026-12-08

## Environment

- Debian 13 WSL
- Python 3.13.5
- Django 5.2.19
- PostgreSQL 18.7
- PostGIS 3.7.0
- GDAL 3.13.3
- GEOS 3.15.1
- PROJ 9.9.0

## Validation results

- All 32 application migrations applied successfully.
- All 367 backend regression tests passed.
- Zero failures and zero skipped tests.
- Backend regression execution time: 8.62 seconds.
- All four GIS GET action routes verified.
- Migration model-state consistency verified.
- SQL security source checks passed.
- PostgreSQL stopped after testing.

## Implemented corrections

- Fixed GIS SQL function search paths.
- Qualified application relations and spatial functions.
- Added protected audit-table truncate prevention.
- Normalized Django GIS migration state.
- Corrected non-finite decimal rejection tests.
- Corrected single-element HTTP method tuples.

## Remaining acceptance requirements

- Compatibility with previously applied migration 0002.
- Restricted database runtime-role acceptance.
- Direct SQL numeric rejection acceptance.
- Migration reversal acceptance.
- Geographic measurement and validation services.
- Boundary version revalidation.
- Official barangay boundary approval.
- Physical Android and iOS acceptance.
- Production deployment and backup restoration.

## Progress

Previous: 76.25 percent (30.5/40).
Current: 76.25 percent (30.5/40).
Change: 0 percentage points.

Native regression acceptance does not independently
complete the remaining weighted feature checkpoints.

The isolated database contains synthetic test data.
No production database migration was authorized or performed.

## Corrective migration compatibility acceptance

Date: 2026-12-08

The published migration 0002 was restored byte-for-byte.
Migration 0003 normalizes Django model state without database
operations. Migration 0004 replaces ten existing GIS functions
with hardened invoker functions and fixed search paths, and
adds audit-table truncation protection.

Migration 0004 is intentionally irreversible to prevent an
ordinary rollback from silently weakening database protections.

Acceptance results:

- Fresh installation: all 33 migrations applied.
- Upgrade from original migration 0002: passed.
- Ten hardened SQL functions verified in both databases.
- Fourteen enabled protection triggers verified in both databases.
- Django system checks: passed.
- Static GIS regression: 163 passed.
- Full native backend regression: 367 passed in 18.54 seconds.
- Ruff and whitespace checks: passed.
- Disposable PostgreSQL cluster stopped successfully.
- Existing development databases were not modified.

Remaining limitations: populated-database upgrade acceptance,
restricted runtime-role security, production deployment,
authoritative geographic measurements, official boundary
verification, and physical-device acceptance remain pending.

## Standalone multi-device synchronization acceptance

The native runner supports a dedicated multi-device acceptance mode
for Linux or WSL with PostgreSQL, PostGIS, and the project's backend
Python dependencies installed.

From the repository root in Linux or WSL:

    umask 077
    export POSTGRES_BIN=$(pg_config --bindir)
    export BIMS_ISOLATED_CONCURRENCY=1
    python scripts/test_backend_native.py --multi-device

Use the Python interpreter belonging to the prepared backend environment.

The runner creates a fresh PostgreSQL cluster under the ignored local
test-clusters directory. It verifies database identity and the actual
cluster data directory before initializing the disposable schema.

The scenarios use committed synthetic fixtures and independent
database connections without pytest transactional teardown.

Expected result: five native concurrency scenarios pass, followed
by successful isolated cluster shutdown.

All five scenarios passed on 2026-12-09 in the disposable native
acceptance workspace. The verified runner was subsequently integrated
into the repository and syntax-validated.

The integrated runner has not been independently rerun from its new
repository location.

This acceptance does not authorize production migrations, deployment,
or execution against an operational database.
