# Native GIS Application Startup Validation

**Date:** 2026-12-08 (Asia/Manila)
**Branch:** feature/geographic-validation
**Status:** Application startup verified; native migration acceptance pending.

## 1. Objective

Establish an isolated native GIS development environment and verify that the Barangay Information Management System initializes successfully with GIS enabled and disabled.

This checkpoint does not authorize production deployment, official geographic classification or database migration execution.

## 2. Development environment

| Component | Version |
|---|---|
| Operating system | Debian 13.5 under WSL 2 |
| PostgreSQL | 18.7 |
| PostGIS | 3.7.0 |
| Python | 3.13.5 |
| Django | 5.2.19 |
| GDAL | 3.13.3 |
| GEOS | 3.15.1 |
| PROJ | 9.9.0 |
| Psycopg | 3.3.9 |

The Linux repository and Python virtual environment are isolated from the existing Windows development environment.

Backend dependencies were installed from the existing requirements.lock without changing dependency versions.

The installed native library versions exceed parts of the previously reviewed Django compatibility matrix. Successful smoke tests do not establish complete compatibility or production support.

## 3. Native infrastructure validation

The following synthetic checks passed:

- GDAL library import.
- GEOS library import.
- EPSG:4326 point construction.
- EPSG:4326 to EPSG:3857 coordinate transformation and reverse transformation.
- PostGIS point construction.
- Geographic distance measurement.
- Synthetic polygon containment.
- Geographic distance from a point to a polygon boundary.

PostgreSQL was initialized in a dedicated disposable cluster using SCRAM authentication, a private Unix socket and a loopback-only listener.

PostGIS was installed in the synthetic bis_gis_test database.

The cluster was stopped after infrastructure validation. No BIS application migrations were applied.

## 4. Application startup defect

Native Django initialization initially failed with:

    django.core.exceptions.ImproperlyConfigured:
    Application labels aren't unique, duplicates: gis

The configuration registered both django.contrib.gis and the local gis application.

Both applications used the same default application label.

The local gis label is referenced by existing migrations, model relationships, content types and permission checks. Renaming it would introduce unnecessary compatibility risks.

## 5. Configuration correction

Updated backend/config/settings.py to register only the local gis application when GIS is enabled.

GeoDjango spatial libraries and the PostGIS database backend remain available.

The existing local application label, database naming, migration dependencies, permissions and API contracts are preserved.

No dependency, model, migration or database schema changes were introduced.

## 6. Application startup verification

Both application startup modes passed.

| Verification | Result |
|---|---|
| GIS-enabled Django initialization | Passed |
| Non-GIS Django initialization | Passed |
| Unique application labels | Passed |
| PostGIS backend selection | Passed |
| Standard PostgreSQL backend selection | Passed |
| GIS business model registration | Passed |
| Synthetic spatial point construction | Passed |
| Django system checks | Passed |
| No database connection during startup probes | Passed |

The GIS-enabled application registered five BIS business models and two unmanaged PostGIS metadata models.

## 7. Automated regression coverage

Added backend/config/test_gis_startup.py.

Independent subprocesses verify GIS-enabled and non-GIS initialization without sharing Django application registry state.

The native GIS regression test runs when DJANGO_ENABLE_GIS is explicitly enabled.

Executed result:

    2 passed in 2.88s

Python compilation, Ruff linting, Ruff formatting and Git whitespace checks passed.

## 8. Remaining acceptance requirements

The following remain outstanding:

- Native Django database integration.
- Migration-state consistency verification.
- Migration SQL security review and hardening.
- Explicit approval for disposable database migration execution.
- Native database integrity and concurrency tests.
- Restricted nonowner database role acceptance.
- Authenticated actor binding and geographic scope authorization.
- Authoritative geographic uncertainty validation.
- Boundary version revalidation.
- Official barangay boundary approval.
- Physical mobile device acceptance.
- Private HTTPS deployment and backup/restore acceptance.

The startup correction does not resolve these requirements.

## 9. Implementation progress

Previous progress: 76.25% (30.5/40).

Current progress: 76.25% (30.5/40).

Change: 0 percentage points.

This checkpoint removes an infrastructure and application startup blocker without completing an additional weighted implementation checkpoint.

Historical application evidence consists of 302 frontend tests and 274 backend tests previously passing, plus two newly executed startup regression tests.

The previous full application suites were not rerun for this checkpoint.

The 49 previously skipped native GIS tests remain pending.

## 10. Next implementation stage

Connect Django to the isolated PostGIS test database using explicitly scoped temporary environment variables.

Verify database identity before executing database queries.

Collect and review migration SQL, resolve outstanding security issues and obtain separate migration execution approval before applying application migrations.

Do not connect the native acceptance workflow to the existing Windows development database or production data.
