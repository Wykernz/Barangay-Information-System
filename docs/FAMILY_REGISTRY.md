# Persistent household and family registry

Authorized by the user on 2026-11-29. Synthetic development only.

Households are stored in PostgreSQL through `/api/v1/households/`, like residents.
The routed household editor uses the persistent adapter; database household pages
use the transactional assignment/transfer/end and housing-move controls.
Saving unrelated household fields preserves existing water/sanitation codes.

Open **Families** to search families, filter by household, create or rename a
family, archive/restore it, inspect members, or change a member's family.
The same registry appears on household detail pages. Use **Refresh registry**
after another panel changes a household assignment. Errors remain visible and
failed writes do not produce a success notice or session-only replacement.

Families belong to one immutable household. Labels are unique within that
household ignoring letter case. No surname grouping, kinship or family head is
inferred. New households get an empty Family 1; existing records are not backfilled.
Archival retains membership links and history. DELETE is unavailable.

A family is an optional protected foreign key on a household membership segment.
`POST /api/v1/household-memberships/{id}/family/` accepts `family` (UUID or null)
and `effective_date`. It requires membership view/add/change and family view
permissions. The service locks records, validates the same household and active
family, closes the previous segment on the preceding day, and creates a new
segment retaining household, person, head flag, relationship and occupancy type.
Closed segments cannot change. Dates must be after the current segment starts
and on/before today in Asia/Manila. Initial membership creation can accept a
family directly. A transfer to a different household leaves the family unassigned.

Family writes are audited through the existing metadata-only domain audit hook.
Existing Barangay Administrators receive family view/add/change permissions on
migrate; generic administration still grants no additional health permissions.

Local startup and validation:

```powershell
.\scripts\python.cmd scripts/dev.py migrate
.\scripts\python.cmd scripts/check_family_api.py
.\scripts\python.cmd scripts/check_resident_api.py
Set-Location frontend
npm.cmd run typecheck
npx.cmd vitest run --configLoader runner --maxWorkers=1
npx.cmd vite build --configLoader runner
```

The API smoke checks create synthetic records inside transactions and roll them
all back. A separate pytest integration test uses the test database; the local
application role still cannot create that database. Browser acceptance and
production privacy/operational approval remain outstanding.

## Executed validation (2026-11-29)

- `scripts/dev.py migrate`: family schema applied successfully to local PostgreSQL.
- `scripts/check_migration_history.py`: applied history matches source.
- `scripts/check_family_api.py`: passed, with all synthetic writes rolled back.
- `scripts/check_resident_api.py`: passed, with all synthetic writes rolled back.
- `scripts/dev.py check`: passed; `makemigrations --check --dry-run`: no changes.
- `scripts/dev.py spectacular --validate --file <temporary path>`: passed.
- `python -m ruff check backend/households backend/audit/signals.py backend/config/urls.py`: passed.
- `npm.cmd run typecheck`: passed.
- `npx.cmd vitest run --configLoader runner --maxWorkers=1`: 31 files / 130 tests passed.
- `npx.cmd vite build --configLoader runner`: passed; existing large-chunk warning remains.
- Default npm test/build config loading encountered sandbox parent-directory access
  denial; the established runner config loader succeeded.
- `scripts/test_backend.py households/test_families.py --reuse-db -q`: blocked
  at test-database creation because the application role lacks CREATEDB.
- `scripts/dev.py check --deploy`: five expected development-configuration
  warnings (DEBUG, HTTPS redirect, HSTS and secure session/CSRF cookies).
- Browser visual/accessibility acceptance was not executed.
