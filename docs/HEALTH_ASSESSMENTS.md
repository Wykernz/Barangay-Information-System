# Health assessments increment

`/api/v1/health/assessments/` supports list, create and retrieve with explicit
health-group access. Filter by person UUID or assessment date. Each dated record
contains optional pregnancy, family-planning, TB-screening and other-health
notes, maximum 2,000 characters each. Blank means not recorded. No diagnoses or
eligibility are inferred. Updates and deletion are disabled to preserve history.
Audit events contain identifiers and actions without health notes.

Generated migration `accounts/0002_healthassessment` already exists.
`/api/v1/health/subjects/?q=...` now provides a minimized, bounded (max 15)
resident lookup protected by `HealthAccessPermission` (2–100 char query, active
non-archived residents only, 8 minimal fields; health-only accounts remain
denied from `/api/v1/residents/`). `/api/v1/health/workspace/` reports
`capture_available: true`, and `frontend/src/HealthWorkspace.tsx` provides the
append-only capture and history workspace. Use synthetic data only.

Validation (2027-01-02): isolated PostgreSQL 16 health/access/staff-role suite
**109/109 passed** (10.41s); Ruff, `manage.py check`, OpenAPI validation,
Prettier, `tsc --noEmit`, `HealthWorkspace.test.tsx` (4/4),
`App.access.test.tsx` (20/20), and production `vite build` passed. Operational
privacy, retention, and clinical approvals remain pending before real-data use.
