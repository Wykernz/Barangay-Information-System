# Phase 5 verification consistency increment

Date: 2026-11-30 (Asia/Manila). Overall implementation remains **53% (21/40)**; Phase 5 remains **50% (2/4)**. This hardens an existing partial checkpoint and does not complete native spatial acceptance.

Location verification now runs in `gis.services.verify_housing_location` inside a transaction. It locks the same housing unit that correction creation locks, then reloads and locks the target revision. A superseded or already verified/rejected revision returns HTTP 409. The view retains its explicit change permission. Revision coordinates, provenance, and history are unchanged.

A synthetic PostGIS integration test exercises correction followed by stale verification, successful current verification, and repeated verification. This test awaits a provisioned isolated PostGIS/GDAL/GEOS test environment; the standard test database cannot be created here. No schema or migration changed.

Validation: `.\scripts\python.cmd -m ruff check backend`, `.\scripts\python.cmd scripts/dev.py check`, `.\scripts\python.cmd scripts/dev.py makemigrations --check --dry-run`, and `.\scripts\python.cmd scripts/dev.py spectacular --validate --file ..\.local\phase5-verification-schema.yml` passed. `.\scripts\python.cmd scripts/test_backend.py -q -m 'not django_db' --ignore=common/tests.py --ignore=audit/tests.py --basetemp=../.local/pytest-gis-phase5-verify` passed: 112 tests, 12 deselected. Existing frontend and browser behavior were unaffected; no frontend files changed.
