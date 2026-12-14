# Native backend regression — 2026-12-10

The committed backend at `3b8383d` passed **487/487** tests in a disposable
PostgreSQL 18/PostGIS cluster under Debian WSL. This includes **3/3** tests in
`backend/common/tests.py` for the permission-gated family count. The runner
stopped its isolated cluster after each invocation. No operational database,
resident data, migrations or production services were touched.

The source was copied from committed Git content into a disposable directory;
the committed `frontend/public/maps/payahan.geojson` fixture was included.
The first full run omitted that fixture and passed 486 tests, with one fixture
lookup failure. The complete rerun passed all 487 tests in 30.02 seconds.

Commands from the disposable source directory:

```powershell
# Under Debian WSL, after copying committed source and fixture
POSTGRES_BIN=/usr/lib/postgresql/18/bin /home/Adrian/bis-gis/.venv/bin/python scripts/test_backend_native.py common/tests.py -q --tb=short
POSTGRES_BIN=/usr/lib/postgresql/18/bin /home/Adrian/bis-gis/.venv/bin/python scripts/test_backend_native.py -q --tb=short
```

The first command passed 3/3 in 3.71 seconds. The second passed 487/487 in
30.02 seconds. This is backend regression evidence, not physical Android/iOS,
trusted LAN, official boundary, live demonstration or production recovery
acceptance. The ten-phase implementation score remains **78.75% (31.5/40),
change 0 percentage points**.
