# Approved repository synchronization — 2026-12-14

Scope: integrate completed Adrian work into an isolated branch based on official
uppercase `Main`, publish to the personal fork and prepare an unmerged PR.
This is synchronization and regression verification, not OPS02 implementation.

## Baselines and integration

| Reference | Commit |
|---|---|
| Official `origin/Main` | `fb51bdfb7c59c292ba5d4d600f5e6b9b4d2a2c42` |
| `release/presentation` | `185b0b808e4475f809a4522f7c7315c3c555c73b` |
| `fork/feature/adrian-setup` | `15fdd066813111f19a087e5866e0aae61abd3b1e` |
| Deferred `origin/renz` | `e23742e2d08764058d5dc6ae765a93bd4b9bc528` |
| Presentation merge | `43b3ab1` |
| Fork ancestry merge | `ecb328c51da37788fc85f4429ba5cb7d18d42686` |

Branch: `integration/approved-sync-20261214`.
Worktree: `C:\Users\ASUS\bims-https\approved-sync-20261214`.
Destination: `adrianjoseph840-ship-it/Barangay-Information-System`.
PR base: `Wykernz/Barangay-Information-System:Main`.

Both merges used `git merge --no-ff`; neither required conflict resolution.
Before this report, the integration tree exactly matched `release/presentation`.
Application source, dependency manifests and migrations were not edited.

`git rev-list --count release/presentation --not HEAD` and the equivalent fork
feature check both returned zero. An ancestry sweep of all existing local and
fetched remote branch tips found only `origin/renz` outside the integration.
This preserves completed Adrian implementation history without replay or squash.
Recovery stashes are preserved and are not treated as approved implementation.

An older `integration/repository-sync-20261214` worktree already contained staged
changes at inspection. It was left untouched. Existing branches, worktrees,
stashes and the original untracked `artifacts/` directory were preserved.

## Executed automated checks

All commands below ran against the isolated integration source. Native database
checks used fresh disposable random-port PostgreSQL/PostGIS clusters. Redis
prerequisites used a disposable authenticated random-port local Redis instance.
No operational database or deployed service was used.

| Command/check | Result |
|---|---|
| `npm.cmd run typecheck` | Passed |
| `npm.cmd test -- --maxWorkers=1` | 73 files / 496 tests passed |
| `npm.cmd test -- src/features/gis/navigation.test.tsx --configLoader runner --maxWorkers=1` | Isolated retest: all 12 navigation tests passed |
| `npm.cmd run build` | Passed; 2,314 modules transformed |
| `npm.cmd run build -- --configLoader runner` | Passed |
| `node node_modules/prettier/bin/prettier.cjs --check src vite.config.ts --end-of-line auto` | Passed |
| `bash scripts/run-native-acceptance.sh -q --tb=short` | 910 backend tests passed |
| `bash scripts/run-native-acceptance.sh --schema`, with disposable Redis URL | Migration consistency, migration check, Django check and validated OpenAPI passed; deployment check retained W004/W008 warnings |
| `bash scripts/run-native-acceptance.sh --multi-device`, with disposable Redis URL | All 5 native concurrency scenarios passed |
| `PYTHONPATH=backend:scripts python -m pytest scripts -q -p no:cacheprovider` in the existing native venv | 48 passed, 9 Windows-only skipped, 4 subtests passed |
| Standard Windows Python: `-m unittest discover -s scripts -p test_dev_lifecycle.py -v` | 9 passed; 9 native-only skipped |
| `node scripts/check_pwa_browser.mjs` | Passed |
| Same browser script: `--offline-records` | Passed, including seven geographic viewport widths and encrypted queue checks |
| Same browser script: `--mobile-field` | Passed at 320/360/390/412/768/1024/1440 px |
| Same browser script: `--properties` | FAILED: timeout waiting for individual `HU-SYNTHETIC-2` marker; unresolved |
| Same browser script: `--responsive` | FAILED: opened navigation expected CSS `grid`, actual `flex`; harness/design reconciliation required |
| `node scripts/check_resident_details_browser.mjs` | Passed details/edit/registration at 1440/1024/768/390/320 px; archive/restore, validation, failed-save preservation and explicit retry |
| Standard Windows Python: `scripts/check_railway_caddy.py` | Passed synthetic loopback SPA/assets/private-path/probe/MIME/API/header checks; no Railway access |
| Native `python -m ruff check backend --output-format concise` | FAILED: 13 pre-existing findings; no auto-fix applied |
| `git diff --check origin/Main HEAD` | Passed |

Ruff findings occur in accounts/test_health_access_hardening.py,
accounts/test_health_assessment_api.py, gis/multi_device_acceptance.py,
gis/test_validation_api.py, gis/validation_api.py and
profiling/test_birthdate_validation.py. They concern import order and unused or
redefined fixture imports. Source is unchanged from the presentation baseline.

Initial worktree attempts failed before execution because dependencies had not yet
been linked, esbuild/WSL were sandbox-blocked, or runner import paths were missing.
Existing installed dependencies were reused; no dependency installation occurred.
The default Prettier check reported CRLF differences; the explicit line-ending
check above passed without rewriting source. Initial standalone schema and
multi-device runs failed due to absent Redis configuration; both subsequently
passed with a disposable Redis prerequisite. No production safeguard was removed.

A redundant thread-pool frontend run under concurrent browser load reported a
navigation-test timeout. Its final output was not retained; it is not counted as
a pass. The complete standard-worker 496-test pass above is independently
captured tool evidence. Windows broad discovery also encountered embedded-runtime
imports and missing standard-runtime packages; native script coverage and the
separate Windows lifecycle run are the valid results above.

No frontend lint or `test:e2e` npm script exists. Existing browser harnesses were
executed instead. Docker is unavailable; no image build, physical-device, cloud,
real-data or production acceptance is claimed.

## Review limits and completion

Publish as a **draft PR** because lint and two browser checks remain unresolved.
Request eventual **Create a merge commit**, preserving ancestry; do not squash,
rebase, enable auto-merge or merge as part of this task.

Completion remains **77.5% (31/40)** for the original offline/GIS tracker;
previous **77.5%**, change **0 percentage points**. Synchronization is not new
domain acceptance. Preserve unfinished `B06-REG-02A.5.4`; OPS02 work has not begun.

No branch deletion, force-push, stash application, existing worktree modification,
operational migration, credential/environment-file change, Railway interaction or
deployment was performed. The only tracked additions after the merges are this
handoff and corresponding status documentation.
