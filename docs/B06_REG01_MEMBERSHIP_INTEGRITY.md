# B06-REG-01 membership admission and history integrity

Date: 2026-12-13 (Asia/Manila). Authorized scope: backend membership admission,
history, relevant participant revalidation and real-connection concurrency only.
No frontend, authentication/permission policy, Redis budget, archive semantics,
operational migration/data/service or Git change is included. The existing
offline/GIS score remains **77.5% (31/40), previous 77.5%, delta 0**. This is not
a whole-system or production-readiness percentage.

## Confirmed reproduction

The pre-fix isolated run used a fresh random-port PostGIS cluster and synthetic
resident/two-household fixtures. It ran the four initial cases in
`households/test_membership_integrity.py`: **3 failed, 1 passed in 4.59s**.

1. Assign an open segment starting today + 30 days.
2. Assign the same resident to another household starting today − 10 days.
3. The original service did not raise and admitted the second open segment.
4. A later assignment at today + 60 days was already rejected.
5. Separately, a new open assignment starting inside a closed historical interval,
   or exactly on its inclusive end date, was admitted rather than rejected.

Root cause: `assign_resident` filtered open rows by
`valid_from__lte=effective_date`, excluding later-starting open records. It did
not validate admission against closed history. Other membership mutations did
not consistently lock the stable resident first. Direct period PATCH inherited
a child-first lock, opposite assignment's resident-first order. Database date
and occupancy-type checks exist, but no unique-open or interval exclusion
constraint currently supplies a global database backstop.

The operational development database was never used for reproduction.

## Before and after

| Situation | Before | After |
|---|---|---|
| Future open row, earlier proposed assignment | Could admit another open row | Rejects regardless of the existing start date |
| New open period overlaps closed history, including same end day | Could overlap | Rejects; next non-overlapping day is supported |
| Valid future assignment/household transfer | Supported | Still supported |
| Multiple open or overlapping legacy segments | Some paths acted on one row | Rejects with review message; no repair/closing/deletion |
| Same-household family change | Existing date/family eligibility rules | Same rules, with fresh locked state and history checks |
| Transfer create/audit failure | Transactional service existed | Original segment and audit remain rolled back; verified |
| Stale admission participants | Some cached objects trusted | Required resident/destination/family state re-read under locks |
| Direct period PATCH | Membership lock before resident | Resident-first history lock; serializer revalidates current state |
| Optional relationship omitted from API request | Serializer allowed omission but service required argument | Existing optional blank meaning now defaults safely in service |

## Affected write paths and validation

`backend/households/services.py` now shares resident/history locking and checks:

- `assign_resident`: all open segments, inclusive historical overlap, unarchived
  resident, active destination household and active selected same-household family.
- `transfer_resident`: fresh open source, distinct destination, advancing effective
  date, non-overlapping successor, fresh required admission participants; close
  old on the preceding day and create new atomically. An inactive source household
  can still be left for an active destination.
- `reassign_family`: fresh open source; retain the existing strictly advancing,
  on-or-before-today date restriction; selected family is re-read and must be
  active and in the same household. Existing relationship/head flags are retained.
  Same-household family changes do **not** add new active-resident/household
  eligibility restrictions; that would change the existing family policy.
- `end_membership`: fresh open segment, end not before start, ambiguous history
  refused. Ending remains possible for inactive participants. Closed segments
  cannot be reopened or rewritten.
- `membership_for_update` and `HouseholdMembershipViewSet.update`: direct PATCH
  uses the same parent-first contract; serializer validation runs on the locked
  instance. Existing immutable participant/start/head/family rules, permissions,
  filters, field-error format and no-op closed-period updates remain intact.

All historical rows for the target resident are checked in effective-start/UUID
order. Multiple opens, inclusive overlaps and inconsistent historical family/
household links require review before any mutation. No automatic normalization,
merging, cleanup, backfill or history rewrite was introduced. No head/co-head
eligibility or replacement rule was added.

Other inspected writers: direct membership POST remains HTTP 405; end/transfer/
family actions use services; `seed_demo` already uses `assign_resident`. Raw ORM,
bulk updates, SQL and external writers do not acquire this service contract and
remain outside its guarantee. The optional database backstop below addresses
only part of that separate defense-in-depth boundary.

## Transactions and lock order

For cooperating membership mutations:

1. Re-resolve the membership's resident identifier when applicable.
2. Lock the stable Resident row.
3. Lock all that resident's membership rows in valid_from/UUID order.
4. Validate current history and target segment.
5. For admissions, lock relevant Household rows in UUID order.
6. Lock/re-read the selected Family when applicable.
7. Validate before changing the old segment; create the successor within the
   same transaction. Audit signals participate in that transaction.

No broad table lock was introduced. Membership period PATCH deliberately avoids
its former inherited child-first SELECT FOR UPDATE. Membership ending/PATCH do
not invent new admission eligibility requirements for closing existing history.

Independent residents can still contend on shared target households/families,
but parent ordering is consistent. Housing movement remains unchanged and uses
its existing household/housing order; it does not acquire membership resident
locks. Actor authentication/permissions remain enforced by the existing server
entry points; services are internal interfaces.

## Concurrency acceptance design

`test_membership_concurrency.py` uses distinct real PostgreSQL connections and
backend PIDs, explicit Barrier/Event handoff and bounded lock waits. Tests prove
that the contender is blocked by the expected backend using `pg_blocking_pids`,
the active query's target relation and `pg_locks` RowShareLock. A polling interval
only observes the lock; no correctness assertion depends on an arbitrary sleep
or mocked select_for_update.

Cases include competing assignments, future transfer versus earlier assignment,
transfer versus family reassignment, end versus transfer, reassignment versus
end, direct PATCH versus transfer, and stale resident/household/family admission
after another connection commits changed participant state.

Committed fixtures assert a disposable test database and non-operational port.
They clean only their synthetic rows and payload-free audit events after worker
connections close. They avoid TransactionTestCase's blanket TRUNCATE teardown,
which the protected GIS tables correctly reject.

## Database constraint assessment and approval gate

A conditional unique-open constraint is appropriate **additional defense in
depth**, because the approved invariant applies regardless of valid_from:

```python
models.UniqueConstraint(
    fields=("resident",),
    condition=Q(valid_to__isnull=True),
    name="membership_one_open_resident",
)
```

It is compatible with valid historical closed rows and the services' close-old-
before-create-new sequence, including family reassignment and future transfers.
It does not enforce all closed-interval overlap or participant/lifecycle policy.
No exclusion constraint, extension, runtime grant or new policy was introduced.

Two isolated transactional SQL experiments verify the proposal: a temporary
unique-open index permits valid service transitions and refuses a duplicate
direct insert; creation over synthetic legacy duplicates fails without removing
either row. The test transaction discards the index afterward. Deferred FK events
are validated with SET CONSTRAINTS ALL IMMEDIATE before the legacy-data experiment;
no constraint or trigger is disabled.

**No model or migration file was changed, and no operational DDL was executed.**
The service/API correction does not require a schema migration. A permanent
database backstop is a separate approval gate: review legacy preflight results,
prepare an additive model/migration change and rehearse it in a disposable
populated schema, then obtain explicit operational execution approval. Large-table
locking/concurrent-index strategy requires review; never rewrite published
migrations or add cleanup to make uniqueness succeed.

Read-only preflight proposal (not executed on the operational database): use a
reviewed private connection with independently pinned database/cluster identity;
return aggregate counts only, without names, payloads or resident identifiers.

```sql
BEGIN TRANSACTION READ ONLY;

SELECT count(*) AS residents_with_multiple_open_memberships
FROM (
  SELECT resident_id
  FROM public.households_householdmembership
  WHERE valid_to IS NULL
  GROUP BY resident_id HAVING count(*) > 1
) AS conflicts;

SELECT count(*) AS overlapping_historical_pairs
FROM public.households_householdmembership a
JOIN public.households_householdmembership b
  ON a.resident_id = b.resident_id AND a.id < b.id
WHERE (a.valid_to IS NULL OR b.valid_from <= a.valid_to)
  AND (b.valid_to IS NULL OR a.valid_from <= b.valid_to);

SELECT count(*) AS inconsistent_family_links
FROM public.households_householdmembership m
LEFT JOIN public.households_family f ON f.id = m.family_id
WHERE m.family_id IS NOT NULL
  AND f.household_id IS DISTINCT FROM m.household_id;

ROLLBACK;
```

Any nonzero result requires approved private review. Do not create a constraint
over conflicting rows, export resident details, or automatically repair them.

## API/frontend compatibility and archive boundary

Existing URLs, methods, JSON fields, permission checks and successful response
shapes are unchanged. Invalid/ambiguous workflows return existing-style 409
detail messages; immutable/reverse-date field errors remain 400, unauthorized
requests 403, and direct membership POST 405. Optional relationship omission now
means the already-supported blank value instead of an argument error.

No frontend change is required. Existing adapters already handle failed workflow
responses; end-to-end live UI acceptance is not claimed by backend tests.

This work re-reads admission state under locks but does **not** redesign archive
operations. A generic archive can still run after a valid admission commits.
Resident/household/family archive policy, history closure, UI/server consistency
and offline lifecycle epochs remain B06-REG-02/B06-OFF-01. Existing same-household
family eligibility is preserved rather than tightened as an accidental archive
policy. No claim of full concurrent archive/lifecycle protection is made.

## Verification and failed iterations

Final executed results are recorded in IMPLEMENTATION_STATUS.md and the handoff.
Relevant command forms, from repository root:

```powershell
wsl.exe -d Debian --cd /mnt/c/Users/ASUS/Barangay-Information-System -- bash backend/sec01_acceptance.sh households/test_membership_integrity.py households/test_membership_concurrency.py -q --tb=short
wsl.exe -d Debian --cd /mnt/c/Users/ASUS/Barangay-Information-System -- bash backend/sec01_acceptance.sh households profiling -q --tb=short
wsl.exe -d Debian --cd /mnt/c/Users/ASUS/Barangay-Information-System -- bash backend/sec01_acceptance.sh -q --tb=short
wsl.exe -d Debian --cd /mnt/c/Users/ASUS/Barangay-Information-System -- /home/Adrian/bis-gis/.venv/bin/python .local/reg01_native_acceptance.py --multi-device
wsl.exe -d Debian --cd /mnt/c/Users/ASUS/Barangay-Information-System -- /home/Adrian/bis-gis/.venv/bin/python .local/reg01_native_acceptance.py --schema
wsl.exe -d Debian --cd /mnt/c/Users/ASUS/Barangay-Information-System -- /home/Adrian/bis-gis/.venv/bin/python -m ruff check backend/households/services.py backend/households/views.py backend/households/test_membership_integrity.py backend/households/test_membership_concurrency.py
wsl.exe -d Debian --cd /mnt/c/Users/ASUS/Barangay-Information-System -- /home/Adrian/bis-gis/.venv/bin/python -m ruff format --check backend/households/services.py backend/households/views.py backend/households/test_membership_integrity.py backend/households/test_membership_concurrency.py
git diff --check
```

The ignored native acceptance wrapper supplies an existing tested DisposableRedis
implementation on a fresh authenticated random loopback port to the established
PostGIS runner, then stops it. It prints no credentials, reads no private/live
Redis URL and changes no rate policy or security check. The standalone runner's
permanent Redis orchestration gap remains B06-OPS-01; this task does not silently
fix unrelated production/startup tooling.

Recorded iterations: initial post-fix focused run **43 passed, 9 failed** because
activity-query text was truncated before FOR UPDATE and pending deferred FK
events prevented the proposal-only CREATE INDEX. Actual lock inspection and
constraint validation corrected the harness; the next focused run passed **53
tests in 12.22s** before later coverage additions. One import-order finding was
fixed. A broad group run passed **177 tests with one family regression failure**:
adding an active-household condition to same-household family changes would have
changed existing policy, so the extra restriction was removed and new tests
explicitly preserve that eligibility. No existing assertions were weakened.

The unwrapped standalone native concurrency runner initially returned 503 because
it lacked a Redis dependency. The disposable wrapper provides that dependency;
no local fallback, limit change, live counter reset or deployment-check bypass.
An early patch failed context verification and applied no source changes; it was
reapplied against the actual formatted file. All disposable clusters are stopped
by the existing runners, including failed iterations.

## Files and task boundary

Backend changes: `households/services.py`, `households/views.py`.
New tests: `households/test_membership_integrity.py`,
`households/test_membership_concurrency.py`. Existing models, migrations, family/
resident/occupancy tests and their assertions remain unchanged. Updated decision,
traceability, implementation, matrix and roadmap documentation accompanies this
report. `.local/reg01_*` files are ignored acceptance helpers, not application or
production startup interfaces.

The authorized service/API task is complete, with final evidence below.
Permanent unique-open DDL remains a separately
approved hardening proposal, not an unreported operational migration. Recommended
next independently authorized task: B06-REG-02 lifecycle decisions/server contract,
or B06-OFF-02 frontend Retry-After UX in a separate frontend increment.

## Final acceptance — 2026-12-13

### Parallel manual regression follow-up

The parallel manual report of **684 passed, one failed** at
`households/test_families.py::test_family_registry_history_and_permissions`
(expected 200, received 409 "Choose an active destination household.") was
investigated. This is an unintended regression from applying an admission-only
active-household restriction to family reassignment, not an outdated fixture or
an approved new archive policy. The earlier correction is already present:
`reassign_family` locks the household without calling `_require_admission`;
assignment and transfer still call that guard. Full-history validation, active
same-household selected-family checks, date rules, audit and atomicity remain.
The existing fixture and HTTP 200 assertion were not changed.

Fresh full acceptance after this report:
`wsl.exe -d Debian --cd /mnt/c/Users/ASUS/Barangay-Information-System -- bash backend/sec01_acceptance.sh -q --tb=short`
returned **787 passed in 75.78s**, including the reported test and current parallel
profiling changes. Snapshot: `/home/Adrian/bis-gis/sec01-J9RfrW`; disposable cluster
stopped. This supersedes the earlier 717-test snapshot as the latest shared-source
full regression result, without attributing parallel additions to B06-REG-01.
No further application source edit was needed for this follow-up. The three
user-designated profiling files were not edited. The parallel team's reported
38 profiling passes remain their evidence; this run reports the combined suite.

| Verification | Result |
| --- | --- |
| New membership coverage | 57 cases: 47 integrity/API and 10 real PostgreSQL concurrency cases |
| Final household, family, resident and occupancy group | 179 passed in 49.21s |
| Full isolated backend | 717 passed in 75.64s; snapshot `/home/Adrian/bis-gis/sec01-O9z78a` |
| Existing native GIS concurrency scenarios | 5/5 passed with disposable Redis |
| Migration-state, Django checks and OpenAPI validation | Passed; no model changes detected; existing deploy warnings W004/W008 remain |
| Targeted Ruff lint and formatting | Four changed/new membership files passed |
| Final `git diff --check` | Passed; line-ending advisories only, after removing a documentation trailing blank line |
| Whole-backend Ruff | 11 findings outside the changed membership files: ten existing GIS findings and one concurrent profiling import-order finding |
| Tested source preservation | All four membership files match the full-suite snapshot; all 185 baseline frontend fingerprints unchanged |

The full run includes concurrent unrelated work in the shared worktree; the
increase from the audit's 616 tests is not attributed entirely to this task.
Unrelated common/profiling changes were preserved. Documentation-only edits
after the snapshot do not alter the tested membership implementation.

All database/Redis acceptance used disposable synthetic dependencies. No
operational migrations, record cleanup, Redis modifications, service restart,
frontend source edits or Git commit/push/merge/branch changes were performed.
The currently running service has not been restarted to load this source;
isolated acceptance does not assert that a running process loaded the fix.

Completion remains **77.5% (31/40), previous 77.5%, delta 0 percentage points**
for the offline/GIS upgrade tracker. No whole-system or production-readiness
percentage is asserted. PRO-006 remains partial pending B06-REG-02 lifecycle
decisions; permanent database hardening and production acceptance are separate.
