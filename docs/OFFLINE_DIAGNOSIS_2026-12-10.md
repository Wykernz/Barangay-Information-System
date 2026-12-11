# Offline geotagging diagnosis and remediation — 2026-12-10

Historical diagnosis-session worktree baseline: clean `feature/offline-security-finalization` at
`ef19b91422a27c1ad272ea1fc6aeb0e367e62c1e`. No branch switch, commit,
push, merge or publication was performed. Main remains the upstream integration
branch; PR #18 was not changed or queried remotely. Existing services, operational
databases, browser profiles, certificates and private configuration were preserved.

The paragraph above describes the December 10 diagnosis session only. The owner
subsequently authorized the December 11 checkpoint, regression, commit and new
fork PR preparation below; the new PR must not be merged without final approval.

Completion remains **77.5% (31/40 weighted credits), previous 77.5%, change
0 percentage points**. This is maintenance within the existing authorized
offline/GIS scope, not physical-device or production acceptance.

## Findings and corrections

OFFLINE-01 has three deterministically reproduced frontend failure paths:

1. Initial `info = null` displayed “No current offline copy” before its
   asynchronous IndexedDB metadata read had completed.
2. An older metadata read could overwrite a newer lifecycle refresh, hiding
   the PIN form after new copy metadata had already arrived.
3. After an initial storage error or empty read, returning to the foreground
   did not retry metadata: the former expiry checker only read storage when
   `info` was already present. A transient failure could strand the screen.

Three regression tests were added before the correction; all three failed
against the baseline (10 existing tests passed). `OfflineRecords` now separates
checking, ready/absent and storage-error states, ignores superseded metadata
responses, retries on foreground/connectivity transitions, and provides a manual
metadata retry. Rechecks lock decrypted state. Expiry polling does not compete
with an active refresh, and foreground handling uses one metadata refresh path.
Unmounted and older expiry callbacks cannot update current metadata.

These findings explain reproducible missing-PIN UI states. They **do not prove
the cause of the operator's earlier zero-record inspection**. The operator's
browser was not inspected or cleared. No ordinary network-loss deletion was
reproduced. Successful preparation awaits the IndexedDB write transaction's
`oncomplete` before announcing success. The existing conditional writes and
atomic PIN-attempt transactions were retained.

Readiness: `main.tsx` mounted global `PwaStatus` alongside the dedicated field
workspace, and each independently polled `/api/v1/readiness/` every 30 seconds.
Both had cancellation and six-second client aborts. This is confirmed duplicate
polling, not evidence that PostgreSQL or Django caused the reported 3–37 second
durations. The field route now has one workspace poller; its menu status uses
that result and invokes the same explicit check. Other routes retain their
existing connection display. Direct entry to `/field/map` still registers the
production shell while the menu is closed.

The readiness backend performs an authenticated `SELECT 1`. The service worker
does not intercept API fetches for caching. No live authenticated timings,
request-queue trace or network-throttling capture was available; attributing
the historical durations to backend processing remains unsupported.

UI-01: menu action buttons now explicitly use white text on the existing
`#106d5c` action green. UI-02: App connection/install/update content lives inside
the scrollable hamburger menu; the floating App control is removed from the
field route. UI-03: native Leaflet bottom-right controls are raised above the
sheet's eight-pixel overlap; the existing explicit OSM attribution remains.
Browser assertions verify menu colors, App placement, attribution versus sheet
geometry, overflow and touch targets across seven viewport widths. The 390px
capture was also visually inspected.

Geographic authorization was audited without changing capabilities. A validation
401/403 displays an explicit account-permission message. A domain 403 does not
trigger null-owner reconciliation. The indicative boundary remains separate
from authoritative server validation; no geometry or tolerance was introduced.

## Security and storage assessment

The vault cryptography and server contracts are unchanged: AES-GCM 256,
PBKDF2 SHA-256/600,000, numeric 8–16 digit PIN, five-attempt protection,
seven-day expiry, exact server-returned account ownership, conditional writes,
atomic attempt reservation, manual locking/upload, expected location revision,
operation UUID replay and per-property conflicts remain in effect.

`getSession` reconciles null ownership on session 401/403 and health-only access;
ordinary transport errors propagate without null reconciliation. Canceled
session reads check their signal before reconciliation. Owner names are taken
from the same server session projection for preparation and reconciliation;
no case folding or speculative account-identity normalization was introduced.

The offline property projection remains identifiers and revision tokens only.
No labels, saved coordinates or household links were added. The application
explains that copies belong to the browser/site address used for preparation:
localhost, a LAN hostname, and different ports have separate IndexedDB origins.
Origin mismatch and stale builds remain operator-environment possibilities,
not confirmed causes. Vite development does not activate the production worker;
browser acceptance below uses the generated production build in fresh profiles.

## Changed files

| File | Reason |
| --- | --- |
| `frontend/src/pwa/OfflineRecords.tsx` | Accurate metadata states, ordered refresh/retry and locking |
| `frontend/src/pwa/OfflineRecords.test.tsx` | Three baseline-failing metadata regressions |
| `frontend/src/pwa/PwaStatus.tsx` | Remove field floating control/poller; retain direct-entry shell registration |
| `frontend/src/pwa/PwaStatus.test.tsx` | Two field status/polling regression tests |
| `frontend/src/features/field/MobileFieldWorkspace.tsx` | Menu App status uses existing readiness state/check |
| `frontend/src/features/field/mobile-field.css` | Explicit menu contrast, scroll bounds and attribution clearance |
| `scripts/mobile_field_browser_checks.mjs` | Responsive App/menu/attribution assertions |
| This report, `IMPLEMENTATION_STATUS.md`, `REQUIREMENTS_TRACEABILITY.md`, `DECISIONS.md` | Evidence, scope and unresolved acceptance |

## Executed validation

Commands are from the repository root unless marked frontend. Windows commands
use `npm.cmd`; native commands use the existing Debian environment.

| Command | Result |
| --- | --- |
| Frontend: `npm.cmd test -- src/pwa/OfflineRecords.test.tsx --maxWorkers=1` before correction | Expected reproduction: 3 failed, 10 passed |
| Frontend: `npm.cmd test -- src/pwa/OfflineRecords.test.tsx src/pwa/OfflineQueueSecurity.test.tsx src/pwa/PwaStatus.test.tsx --maxWorkers=1` final focused | 23 passed / 3 files |
| Frontend: `npm.cmd test -- --maxWorkers=1` final | 442 passed / 70 files in 107.22s |
| Frontend: `npm.cmd run typecheck` | Passed |
| Frontend: `npm.cmd run build` | Passed, including final TypeScript compilation |
| Frontend: `npx.cmd prettier --check src/pwa/OfflineRecords.tsx src/pwa/OfflineRecords.test.tsx src/pwa/PwaStatus.tsx src/pwa/PwaStatus.test.tsx src/features/field/MobileFieldWorkspace.tsx src/features/field/mobile-field.css` | Passed |
| `wsl.exe -d Debian -- bash -lc 'cd /mnt/c/Users/ASUS/Barangay-Information-System && bash scripts/run-native-acceptance.sh -q --tb=short'` | 492 passed in 26.05s; disposable cluster stopped |
| Same native wrapper with `--multi-device` | 5/5 passed; disposable cluster stopped |
| `node scripts/check_pwa_browser.mjs` | Passed: shell, installability, API-cache exclusion, deferred update, IndexedDB preservation and offline reopening |
| Same browser script with `--offline-records` | Passed, including final build: encrypted queue, revision-aware correction, explicit upload/retry/conflict review, PIN erasure, revocation and expiry |
| Same browser script with `--mobile-field` | Passed, including final build: 320/360/390/412/768/1024/1440px; synthetic preparation, offline route/PIN, GPS, queue persistence and relocking |
| Same browser script with `--responsive` | Passed: 320/375/390/768/1024/1280/1440px, staff routes and mobile navigation |
| Same browser script with `--properties` | Passed: seven widths, property filters/details, authorization and one explicit synthetic correction |
| `git diff --check` | Passed; Git reports routine LF-to-CRLF conversion notices |

An intermediate full run passed 440 tests before the two readiness tests were
added. A subsequent run exposed three foreground/expiry contention regressions
(439 passed / 3 failed); those were corrected and all 23 affected tests passed.
The initial sandboxed Vite test invocation could not resolve project paths due
to access restrictions; reviewed execution outside that sandbox succeeded.
No approval rejection occurred. No dependency installation was needed.

There is no configured frontend lint or `test:e2e` npm script; the repository's
native browser harness supplies the applicable browser acceptance. No tests were
intentionally skipped. Backend source/schema was unchanged; deployment probes,
migrations and operational database commands were not run.

## Reproduction and remaining acceptance

The three unit tests deliberately delay metadata, deliver old null metadata
after a new copy event, and reject the first read before a foreground retry.
This distinguishes UI loading/races/storage errors from actual missing storage.
Existing vault tests independently cover expiration, decryption damage/wrong
PIN, attempt reservations, account reconciliation and concurrent replacement.

For synthetic browser reproduction, build frontend and run the mobile-field and
offline-records modes above. They use real IndexedDB/WebCrypto, prepare a copy,
open the cached field route under simulated network loss, unlock authorized
references, capture simulated GPS, persist an encrypted operation, relock/reopen,
and exercise reconnect/manual upload and conflict handling across the two modes.
The native five-scenario run separately verifies actual database replay and
concurrency; these are complementary tests, not one physical-device session.

Physical Android/iOS installed-app reopen, real GPS accuracy, LAN outage/recovery,
trusted device certificates, managed-device policy and operational multi-device
acceptance remain required. For any recurrence, record the exact site origin,
browser/profile, app build and whether the UI reports checking, absent, storage
error, expiry or unlock failure. Inspect metadata without disclosing decrypted records;
never clear storage to diagnose an unsynchronized copy. Capture readiness browser
queue/stall/connection/TTFB timing alongside server duration before choosing
further performance changes. Official boundaries, geographic approval and
production rollout remain blocked by their existing stakeholder decisions.

## Integration preparation and fresh regression — 2026-12-11

Owner authorized only this eleven-file remediation, a verified external local
checkpoint, reviewed commits, isolated integration/rehearsal, a normal fork push
and a new PR to `Wykernz/Barangay-Information-System:Main`. Stop before PR merge.
PR #18 already merged on December 10 as
`51ed49d1abc38993a861475840c8e5d8988cfa1d`; its tree equals the diagnosis baseline
`ef19b91422a27c1ad272ea1fc6aeb0e367e62c1e`. Fetch/recheck Main before integration.

Checkpoint: `C:\Users\ASUS\BIMS-Backups\offline-remediation-20261211-123637`.
Git bundle verification and unbundling into a separate bare verification repository
succeeded. Both recovery stash commit objects (031f383 and 41609a8) are present.
All 462 tracked/nonignored source-file copies matched SHA-256; manifests, binary
patches, original refs/stash inventories and restoration notes remain local.
Private environment/storage, database files and dependency/build folders were
excluded from that source snapshot. Original branch tips and both stashes were
compared with the checkpoint before integration. No stash or `renz` work is applied.

Reviewed all eleven intended files. Selected credential/private-key/connection-URI
pattern checks returned no matches; manual diff/fixture review found no resident
data or private configuration. This is a scoped source review, not an exhaustive
privacy or full-history certification. Cryptography/server contracts are unchanged.

Fresh validation (frontend commands from frontend unless otherwise stated):

| Command | Actual result |
| --- | --- |
| External validation copy: `npm.cmd run typecheck` | Passed |
| `npm.cmd test -- src/pwa/PwaStatus.test.tsx src/pwa/OfflineRecords.test.tsx --maxWorkers=1` | 15/15 passed |
| `npm.cmd test -- --maxWorkers=1` | 438 passed, four 5000ms timeouts in MobileFieldWorkspace (two), OfflineQueueSecurity and residentFields; browser checks overlapped |
| `npm.cmd test -- --maxWorkers=1 --testTimeout=15000` | 442/442, 70 files, 137.56s; no concurrent browser/backend run, no changed tests/assertions/source |
| External validation copy: `npm.cmd run build` | Passed, including TypeScript; generated assets stay outside the primary checkout |
| `npx.cmd --no-install prettier --check src/pwa/OfflineRecords.tsx src/pwa/OfflineRecords.test.tsx src/pwa/PwaStatus.tsx src/pwa/PwaStatus.test.tsx src/features/field/MobileFieldWorkspace.tsx src/features/field/mobile-field.css` | Passed |
| `node --check scripts/mobile_field_browser_checks.mjs` and `git diff --check` | Passed; routine LF/CRLF notices |
| Root: `wsl.exe -d Debian -- bash -lc 'cd /mnt/c/Users/ASUS/Barangay-Information-System && bash scripts/run-native-acceptance.sh -q --tb=short'` | 492/492 in 65.42s; fresh disposable cluster stopped |
| Same native wrapper with `--schema` | Migration state/no drift, system check and OpenAPI passed; deployment check retains W004/W008 (HSTS/HTTPS redirect); disposable cluster stopped |
| Same native wrapper with `--multi-device` | 5/5 concurrency scenarios passed; disposable cluster stopped |
| External validation root: `node scripts/check_pwa_browser.mjs` | Passed shell/installability/cache/update/offline checks |
| Same browser script with `--offline-records`, `--mobile-field`, `--properties`, then `--responsive` | All four modes passed with fresh synthetic browser profiles, including seven-width field/property/responsive checks |

The first external-copy full Vitest attempt stalled with dependencies linked to
the primary checkout and was stopped; the exact cause was not established.
Focused/full regression then ran in the primary checkout; production build and
all browser modes ran in the external validation copy. No primary demo build was
replaced and no existing service/browser profile was stopped or cleared.
No dependencies were installed. There are no configured lint/test:e2e npm scripts.

Weighted completion remains **77.5% (31/40), change zero**. The default-timeout
failure remains disclosed rather than called a clean default run. Physical devices,
real network loss/GPS, managed-device policy, trusted operational HTTPS, official
boundaries/tolerances, privacy and production acceptance remain outstanding.
No operational migrations, database/service changes, force push or redesign.
