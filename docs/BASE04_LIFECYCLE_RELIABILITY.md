# BASE-04.1 development lifecycle reliability

Date: 2026-12-13 (Asia/Manila). Scope: development lock acquisition, cleanup and
isolated concurrency acceptance only. Overall completion remains **77.5% (31/40),
previous 77.5%, change 0 percentage points**. This does not close BASE-04's live
authenticated, mobile, offline or production acceptance gates.

## Cause and behavior

The original Windows workflow opened `workflow.lock` with `FileShare.None` in a
single attempt **before** entering its try/finally block. A concurrent invocation,
including status, therefore threw a sharing-violation IOException immediately.
The original native helper similarly used a single nonblocking flock attempt
without a busy handler. File existence was never evidence of an active owner:
the operating system owns the lock on the open handle/file description.
The original one-shot Windows acquisition pattern was reproduced against a real
temporary lock held by another isolated process: it failed with the unhandled
sharing violation, without reaching any service operation.

Both scripts now retry exclusive acquisition for **30 seconds by default**, at
intervals of at most 250 milliseconds. The allowed timeout range is 0–300 integer
seconds; zero makes one immediate acquisition attempt. A single waiting notice
explains contention. Timeout produces a concise message and exit code **2**;
the protected operation for that lock has not run. Windows retries only sharing
or lock violations (Win32 32/33), not permission or unrelated filesystem errors.
Other Windows operation failures produce a concise error and exit **1**.

Windows acquisition now occurs inside try/finally; an acquired handle is disposed
on success, timeout in a nested operation, or failure. The native context manager
explicitly unlocks in finally and closes its handle even when acquisition or the
operation fails. An owner process exiting also releases its kernel lock. Neither
script deletes, replaces or clears lock files to recover from contention.

**Status remains serialized.** Reading several services while a coordinated
start/stop is in progress can produce a misleading partial result. Status waits
for the workflow lock and its native check waits for the native lock. This
coordinates other invocations of these helpers; it is still a point-in-time
observation, not a transaction against independent service changes. The outer
Windows and inner native lock each have their own acquisition timeout. The
timeout does not limit the duration of an operation after it acquires its lock.

Windows always acquires workflow then native; direct native invocations acquire
only native, so no opposite lock order was introduced. A native busy timeout may
occur after earlier Windows steps; its message reports that the backend action
was not executed, without claiming that earlier Windows steps were undone.

## Usage

Existing commands continue to work in the operator's approved PowerShell host:

```powershell
.\scripts\bims-dev.ps1 -Action status
.\scripts\bims-dev.ps1 -Action start
# Optional shorter acquisition timeout:
.\scripts\bims-dev.ps1 -Action status -LockTimeoutSeconds 10
# Immediate busy result instead of waiting:
.\scripts\bims-dev.ps1 -Action status -LockTimeoutSeconds 0
```

The selected timeout is passed to the native helper. Direct native use also
accepts `--lock-timeout-seconds`, for example:

```powershell
wsl.exe -d Debian --cd /mnt/c/Users/ASUS/Barangay-Information-System -- /home/Adrian/bis-gis/.venv/bin/python scripts/native_dev_service.py status --lock-timeout-seconds 10
```

If busy, let the owning operation finish and retry. A persistent empty lock file
is normal. Do not delete it or terminate an unknown owner to force acquisition.

## Acceptance and commands

`scripts/test_dev_lifecycle.py` uses real separate processes and operating-system
locks with synthetic service adapters. Windows runs the actual workflow source
with only its project-root assignment redirected into a temporary fixture; native
tests redirect HOME and replace service calls. No production test-mode or safety
bypass was added to either lifecycle script.

Covered on both operating systems:

- Normal status and repeated start reusing recognized service identities.
- Concurrent start/status and concurrent lifecycle operations, using explicit
  barriers to prove contention and protected-operation ordering.
- A one-second timeout, with no protected operation and no deletion of the held
  lock, followed by successful recovery.
- Handle release after an operation exception.
- Recovery after an isolated lock owner is terminated, preserving its lock file.
- Unknown process rejection; fake service spawn/termination calls fail the tests.
  The native ownership test also verifies an unrelated test process remains alive.
- Additional Windows non-contention open-error handling, and actual native CLI
  immediate busy exit without a traceback.

Run from repository root:

```powershell
# Windows: 9 applicable tests; native tests intentionally skip here.
.\scripts\python.cmd scripts/test_dev_lifecycle.py
# Debian: 9 applicable tests; Windows tests intentionally skip here.
wsl.exe -d Debian --cd /mnt/c/Users/ASUS/Barangay-Information-System -- /home/Adrian/bis-gis/.venv/bin/python scripts/test_dev_lifecycle.py
wsl.exe -d Debian --cd /mnt/c/Users/ASUS/Barangay-Information-System -- /home/Adrian/bis-gis/.venv/bin/python -m ruff check scripts/native_dev_service.py scripts/test_dev_lifecycle.py
wsl.exe -d Debian --cd /mnt/c/Users/ASUS/Barangay-Information-System -- /home/Adrian/bis-gis/.venv/bin/python -m ruff format --check scripts/native_dev_service.py scripts/test_dev_lifecycle.py
git diff --check -- scripts docs
```

Final results: **9 Windows cases passed in 47.799 seconds; 9 native cases passed
in 4.492 seconds**. Skips on the opposite OS are intentional; these are 18 distinct
platform cases, not 18 passes per host. Both Python files pass Ruff lint and
format checks; the script/documentation diff whitespace check passes.

No test connects to the application, database or Redis, starts real services, or
signals an operational/unrelated process. Cleanup terminates only child processes
created by that test. The working environment was not restarted. A separate live
read-only workflow status check succeeded: Django 241203, Vite 73840, Caddy 81292,
Redis active, PostgreSQL loopback 55432. This supersedes only the old PID snapshot;
it is not a new business-workflow acceptance claim.

## Failed iterations and limits

The initial standalone `powershell.exe -File` diagnostic was blocked by the
existing Restricted execution policy in that child host. Policies were not
changed. The isolated harness executes PowerShell command input in child hosts;
the live read-only status probe evaluates the same script body with its real
checkout root. Direct file execution in that Restricted child host remains
unverified; use the operator's existing approved host/policy, not an automatic
execution-policy change.

An initial Windows harness exceeded the command-line length limit because it
embedded the full workflow source; it now reads the temporary source fixture.
An early test used a sleep to assume concurrency and missed overlap on a slow
PowerShell startup; explicit entered/waiting/release barriers replaced that
timing assumption. A Python string-escape warning and one test-only lint finding
were corrected. These failed iterations are not counted as acceptance passes.
An isolated reproduction was initially denied by the sandbox; approved execution
then confirmed the original sharing violation. No service-affecting fallback or
policy change was used.
A redundant Python-wrapped status refresh also returned Access denied; direct
read-only evaluation in the existing command host then succeeded with the same
Django/Vite/Caddy PIDs. This did not require a service or policy change.

No frontend build, business/backend suite or operational restart was needed for
this script-only change. Earlier BASE-04 test counts remain historical evidence,
not newly executed results. Existing application lint/format and deployment
limitations remain unchanged.

## Changed files and preservation

Changed `scripts/bims-dev.ps1`, `scripts/native_dev_service.py` and the development
documentation; added `scripts/test_dev_lifecycle.py` and this report. Decision,
traceability and implementation records reflect this narrow authorization.
Ignored one-time probes under `.local/base041-*` are not startup interfaces.

Process ownership checks, duplicate-start guards, pinned database identity and
unapplied-migration checks, saved-environment loading, Redis prerequisites,
loopback/private binding, Caddy validation, TLS health and origin/offline warnings
remain in place. No operational database/Redis modifications, private-config or
security-policy changes, frontend/business changes, commits, pushes, merges,
branch switches or discards. No further roadmap phase is authorized.
