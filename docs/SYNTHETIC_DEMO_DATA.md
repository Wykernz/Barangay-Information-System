# Synthetic demonstration generator

`seed_demo` prepares one fixed, clearly fictional dataset using existing models
and services. It has **not** been invoked against the running demonstration
database, even in dry-run mode. Application/database migrations are unnecessary.

| Added records | Count |
| --- | ---: |
| Registered persons | 60 |
| Resident classification | 50 |
| Non-resident classification | 10 |
| Households | 15 |
| Families | 20 |
| Physical housing units | 12 |
| Current household memberships | 50 |
| Current household-to-housing assignments | 15 |
| Resident creation revisions | 60 |
| Housing locations | 0 |

The first three housing units each accommodate two households; the remaining nine
each accommodate one. The first five households each have two families and the
remaining ten have one. All families have members. All 50 resident-classified
persons have one open membership; the ten non-residents have none. Effective dates
are the command's current barangay-local date. Head flags remain false: unresolved
head eligibility is not inferred. Family groups do not assert biological ties.

Names/labels begin `SYNTHETIC-DEMO-V1`. UUIDs are deterministic within that fixed
namespace, independent of birthdates; normal random display references remain.
Birthdates vary across ages, with supported sex, civil status, residency status,
water, sanitation and property choices. No actual address, geographic subdivision,
contact, photo, health or beneficiary details are supplied. All resident records
are unverified; properties remain unmapped for later authorized capture.
No optional coordinate generation is implemented. No boundary or validation policy
is created, activated or changed.

## Domain behavior and safety

- `save_resident_profile` creates each resident and its revision/base contract.
- Direct household creation explicitly creates its initial family once, mirroring
  the household API's behavior. Five second families produce 20 total. The command
  does not call the API and then accidentally add another initial family.
- `assign_resident` and `move_household` establish dated relationships. Normal
  saves preserve existing audit signals; the explicitly selected actor is bound
  to the audit context and restored afterward. Model validation runs inside the
  encompassing transaction.
- Default execution performs the entire operation then rolls back. `--apply` is
  required to commit. Exceptions roll back the entire increment, including
  revisions, new base contract, relationships and audit events. PostgreSQL sequence
  counters may advance during a dry-run; gaps are normal and are never reset.
- A transaction-scoped PostgreSQL advisory lock serializes seed invocations.
  Any existing demo prefix (case insensitive) or reserved deterministic UUID
  rejects execution, including a complete previous run, partial imports or renamed
  seeded rows. No reset, resume, deletion or overwrite option exists.
- The existing actor must be active and possess the explicitly listed model
  capabilities in `seed_demo.PERMISSIONS`. No account, role, password or permission
  is created or elevated. Existing superuser permission semantics are unchanged.
- Only loopback PostgreSQL is eligible. Configured host, port, database and user
  must match the server. Both an explicit `BIMS_ALLOW_SYNTHETIC_DEMO=1` opt-in and
  a reviewed identity file are mandatory. Exact cluster identifier, data directory,
  database OID and connection identity must match. Eligible database names are
  `bis_gis_test` on port 55432 or the isolated runner's `test_bims_test_base` on a
  non-operational port. Other names, missing identity and mismatches fail closed.
- The operator must independently confirm that the pinned environment is isolated
  and synthetic. A name or identity manifest cannot establish lawful contents or
  transform an operational database into a safe demonstration environment.
- Cluster identity reads require access to `pg_control_system()` and
  `data_directory`. Missing access rejects the command; do not silently remove
  checks or automatically grant additional database rights.
- Success output contains aggregate counts only. Dry-run and failure create no
  persistent seed audit event. Existing records/base contracts are not rewritten;
  an incompatible base contract fails and rolls back rather than being repaired.

## Native WSL commands — prepared, not executed against the demo

Prerequisites still require operator review: choose an existing actor ID; prepare
a private reviewed environment file and identity file. The native backend currently
has no `.env`; its running process does not export its environment to a new WSL
shell. Do not scrape that process's credentials or run the server-start script to
obtain them. Do not run setup/migrate commands or invent replacement credentials.

Use the existing approved database configuration in a private, shell-compatible
`/home/Adrian/bis-gis/demo-command.env`, mode 0600, outside Git. Required variables:
`DJANGO_SECRET_KEY`, `DJANGO_ENABLE_GIS=true`, `POSTGRES_DB=bis_gis_test`,
`POSTGRES_HOST=127.0.0.1`, `POSTGRES_PORT=55432`, existing `POSTGRES_USER`, existing
`POSTGRES_PASSWORD`, and `BIMS_DEMO_ACTOR_ID` (the chosen existing authorized staff
ID). Do not copy credentials into this document or shell history. Provisioning
this private configuration is a remaining prerequisite, not an executed step.

The separate identity file `/home/Adrian/bis-gis/demo-command.identity.json` must
contain exactly these keys, all values strings. Replace review placeholders with
independently verified values; do not commit the actual file:

```json
{
  "environment": "isolated-synthetic",
  "database": "bis_gis_test",
  "user": "<existing database connection role>",
  "host": "127.0.0.1",
  "port": "55432",
  "database_oid": "<verified database OID>",
  "data_directory": "<verified absolute isolated cluster data directory>",
  "cluster_id": "<verified PostgreSQL system identifier>"
}
```

The operator can inspect these non-secret identity values with the existing
authenticated PostgreSQL administration session, before independently confirming
the cluster is the intended isolated demonstration instance:

```sql
SELECT current_database(), current_user, host(inet_server_addr()),
       inet_server_port(),
       (SELECT oid FROM pg_database WHERE datname=current_database()) AS database_oid,
       current_setting('data_directory') AS data_directory,
       system_identifier::text AS cluster_id
FROM pg_control_system();
```

The commands below execute the current Windows source with the native Python
environment, avoiding an outdated copied native checkout. They leave existing
services running. From PowerShell, once configuration and invocation are authorized:

**Dry-run (default rollback; not executed against the demonstration DB yet):**

```powershell
wsl.exe -d Debian -- bash -lc 'set -eu; set -a; source /home/Adrian/bis-gis/demo-command.env; set +a; export BIMS_ALLOW_SYNTHETIC_DEMO=1; cd /mnt/c/Users/ASUS/Barangay-Information-System/backend; /home/Adrian/bis-gis/.venv/bin/python manage.py seed_demo --identity-file=/home/Adrian/bis-gis/demo-command.identity.json --actor-id=${BIMS_DEMO_ACTOR_ID:?Select_an_authorized_actor}'
```

**Apply — requires separate user approval before execution:**

```powershell
wsl.exe -d Debian -- bash -lc 'set -eu; set -a; source /home/Adrian/bis-gis/demo-command.env; set +a; export BIMS_ALLOW_SYNTHETIC_DEMO=1; cd /mnt/c/Users/ASUS/Barangay-Information-System/backend; /home/Adrian/bis-gis/.venv/bin/python manage.py seed_demo --identity-file=/home/Adrian/bis-gis/demo-command.identity.json --actor-id=${BIMS_DEMO_ACTOR_ID:?Select_an_authorized_actor} --apply'
```

Neither command creates schema or users. Review dry-run aggregates before approving
apply. Repeat apply rejects the namespace and preserves the existing dataset.

## Reporting and remaining acceptance

The dashboard's registered-family and active-4Ps figures remain placeholders.
Creating actual Family rows does not change the dashboard contract. No 4Ps data
is generated. Unverified residents must not be confused with the dashboard's
verified-resident metric. Existing database totals may exceed the added counts.

This generator does not establish physical GPS accuracy, trusted mobile HTTPS,
offline/device acceptance, official GIS data approval, privacy/legal approval or
production readiness. The weighted tracker remains **78.75% (31.5/40), change zero**.
No services were restarted, production migrations executed, or records imported
into the running demonstration database.

## Isolated validation evidence — 2026-12-09

From PowerShell, against the private Linux source copy prepared for this session:

```powershell
wsl.exe -d Debian -- bash -lc 'cd /tmp/bims-demo-regression-aBptpq && POSTGRES_BIN=/usr/lib/postgresql/18/bin /home/Adrian/bis-gis/.venv/bin/python scripts/test_backend_native.py households profiling -q --tb=short'
```

Result: **92 passed in 11.10s**, including 26 new generator cases. An initial
20-case run found seven identity-check failures caused by inet address text
including its network mask. Switching to host(inet_server_addr()) resolved that;
20/20 then passed. Expanded rejection and contract tests passed in the 92-case run.

Final source also uses force_insert for new deterministic-ID parent records and
schema-qualified cluster identity relations. Final targeted command:

```powershell
wsl.exe -d Debian -- bash -lc 'cd /tmp/bims-demo-regression-aBptpq && POSTGRES_BIN=/usr/lib/postgresql/18/bin /home/Adrian/bis-gis/.venv/bin/python scripts/test_backend_native.py households/test_seed_demo.py -q --tb=short'
```

The temporary source directory is session-specific; repeat validation by copying
reviewed source to a private Linux workspace and running the same existing runner
there. It creates a fresh random-port PostgreSQL/PostGIS cluster, random database
credentials and an isolated test database; cleanup stops that cluster. Do not run
native PostgreSQL initdb on the Windows mount, or point pytest at bis_gis_test.
No full unrelated frontend/backend suites were repeated.

Final targeted safety follow-up: **26 passed in 9.62s** after insert-only parent
saves and schema-qualified identity reads. The isolated cluster was stopped.

Static checks from the Windows repository, using the existing native interpreter:

```powershell
wsl.exe -d Debian -- bash -lc 'cd /mnt/c/Users/ASUS/Barangay-Information-System && /home/Adrian/bis-gis/.venv/bin/python -m ruff check backend/households/management backend/households/test_seed_demo.py'
wsl.exe -d Debian -- bash -lc 'cd /mnt/c/Users/ASUS/Barangay-Information-System && /home/Adrian/bis-gis/.venv/bin/python -m ruff format --check backend/households/management backend/households/test_seed_demo.py'
git diff --check
```

Ruff lint and format checks passed. No schema change, migration, frontend build,
production rollout or physical acceptance was required by this source-only task.
