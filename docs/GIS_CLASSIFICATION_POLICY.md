# Geographic classification policy checkpoint

2026-12-07. P7.3 application-level decision policy only.

`backend/gis/classification.py` uses the standard library only. It neither
imports native GIS nor reads boundaries, coordinates, databases or browser data.
The future trusted adapter must supply strict interior containment and finite
nonnegative distance in metres to the complete boundary, including all holes and
MultiPolygon components. This checkpoint performs no spatial calculations and
does not validate those geometry types or establish PostGIS compatibility.

The contract records algorithm `geographic-uncertainty/1` and the supplied
tolerance on each immutable result. Inputs use int, float or Decimal metric
numbers; strings and booleans are rejected. `validate_accuracy` rejects negative
and nonfinite new input, accepts zero and permits missing accuracy. The classifier
handles invalid legacy accuracy or measurements as UNKNOWN. It does not change
existing API input validation or capture workflows.

Reason precedence is deterministic:

| Condition | Classification | Reason |
|---|---|---|
| Boundary unavailable | UNKNOWN | MISSING_BOUNDARY |
| Boundary not explicitly approved | UNKNOWN | UNAPPROVED_BOUNDARY |
| Accuracy missing | UNKNOWN | MISSING_ACCURACY |
| Accuracy invalid | UNKNOWN | INVALID_ACCURACY |
| Measurement missing/invalid, including nonboolean containment | UNKNOWN | INVALID_MEASUREMENT |
| Distance zero | UNCERTAIN | ON_BOUNDARY |
| Distance <= radius | UNCERTAIN | TOUCHES_OR_CROSSES_BOUNDARY |
| Radius < distance <= radius + tolerance | UNCERTAIN | WITHIN_TOLERANCE |
| Greater clearance with interior center | INSIDE | INTERIOR_CLEARANCE |
| Greater clearance with exterior center | OUTSIDE | EXTERIOR_CLEARANCE |

Tolerance is a mandatory finite nonnegative metre value, not a hidden constant.
Invalid tolerance raises ValueError even if boundary information is unavailable.
It expands the uncertain band only, including equality; it never expands INSIDE
or OUTSIDE. Decimal string normalization and exact rational comparison avoid
rounding the radius-plus-tolerance threshold. No relative epsilon is added.
Zero tolerance implements exact supplied-value comparison, not a declaration of
zero measurement error. Production tolerance, numerical error budget and adapter
metric/CRS policy still require review. Test tolerances are synthetic examples.
GPS accuracy describes estimated uncertainty, not guaranteed physical accuracy.

Boundary booleans describe trusted adapter context, not security authorization.
Only approved boundary versions may eventually be activated. Approval and
activation require explicit separate permissions. Validation evidence must be
protected from unauthorized edits/deletion; location, active-boundary and
applicable algorithm versions must all participate in staleness checks. None of
those persistence or permission workflows are implemented by this pure module.
Geographic classification is independent of staff verification, residency and
ownership. Indicative Payahan geometry is never treated as approved. Existing
offline synchronization, expected revisions and operation UUID idempotency are
unchanged. No models, endpoints or migrations are introduced.

The synthetic tests cover all four classifications, crossing/touching, zero
radius inside/outside/on boundary, unavailable/unapproved boundary, missing and
invalid accuracy, invalid measurements, explicit tolerance edges, reason
precedence and algorithm version. A fresh subprocess blocks Django and common
GIS/database imports and runs the policy with DJANGO_ENABLE_GIS=false.

Progress remains 30.5/40 = 76.25% (change 0 points). P7.3 retains zero weighted
credit because its checkpoint requires authoritative uncertainty validation;
the decision component alone has no native adapter, approved geometry or
integration acceptance. P7.4 remains outstanding. Native runtime, official GIS
approval, physical mobile, HTTPS LAN and production acceptance remain separate.

## Validation commands

From the repository root in PowerShell:

```powershell
.\scripts\python.cmd -m ruff format backend/gis/classification.py backend/gis/test_classification.py
.\scripts\python.cmd -m ruff check backend
$env:DJANGO_ENABLE_GIS='false'
.\scripts\python.cmd scripts/test_backend.py gis/test_classification.py -q -p no:cacheprovider
.\scripts\python.cmd scripts/test_backend_isolated.py -q
.\scripts\python.cmd -m ruff format --check backend
.\scripts\python.cmd -m ruff format --check backend/gis/classification.py backend/gis/test_classification.py
git diff --check
```

The existing isolated runner creates a disposable synthetic test cluster and
stops it after regression; it never opens bims_dev. Its test database setup may
apply existing migrations internally; no application migration file is added and
no migrate command is run against an existing database. No elevated Windows
administrator operation or native installation is part of this checkpoint.
Frontend build/browser checks are not rerun because no frontend/API behavior
changes. Full-check results are recorded in IMPLEMENTATION_STATUS.md.

Executed results: focused 60 passed in 0.44s; isolated full regression 203 passed,
8 native GIS skipped in 52.60s. Ruff lint passed; full backend formatting failed
on seven pre-existing files; changed-file formatting passed. Whitespace check
passed with Windows line-ending notices. No failed test cases.
