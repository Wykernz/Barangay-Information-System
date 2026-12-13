# One primary development workflow

BASE-04.1: startup, shutdown and status retain exclusive locking with a bounded
30-second acquisition wait. Use `-LockTimeoutSeconds 0` for an immediate busy
result, or 0–300 seconds to choose a wait. A busy timeout exits 2; allow the owning
operation to finish rather than deleting its lock. See
[BASE04_LIFECYCLE_RELIABILITY.md](BASE04_LIFECYCLE_RELIABILITY.md) for cleanup,
snapshot limits and isolated concurrency acceptance.

2026-12-13: [BASE04_RECOVERY.md](BASE04_RECOVERY.md) records the recovered baseline.
Prefer `.\scripts\bims-dev.ps1 -Action start|status|stop|restart-backend` (choose
one action) from repository root. It reuses the existing native DB/Redis and
private configuration and serves the built PWA on current Wi-Fi HTTPS 8444.
It refuses unknown process owners and configuration/IP mismatches, never updates
trust/firewall/private files, and preserves encrypted browser queues. The older
8443 helper below checks a historical gateway; use the BASE-04 workflow for 8444.
Do not switch branches or commit/push during the current user-authorized recovery.

Edit and commit only in **C:\Users\ASUS\Barangay-Information-System** using
Windows VS Code and Windows Git. The WSL path to the same files is
`/mnt/c/Users/ASUS/Barangay-Information-System`. These are one checkout, not copies.

The separate `/home/Adrian/bis-gis/Barangay-Information-System` is a preserved
secondary mirror/reference. Do not develop there independently. Its original
native branch and local helpers have backup recovery points. Keep
`/home/Adrian/bis-gis/.venv` and native database/storage directories in place.
Do not copy the virtual environment or databases into Git or into the Windows tree.

From PowerShell:

```powershell
Set-Location C:\Users\ASUS\Barangay-Information-System
code C:\Users\ASUS\Barangay-Information-System
git switch feature/offline-security-finalization
git status --short
```

Use a normal Windows VS Code window for this path. Use a Debian WSL integrated
terminal for native Python/GIS commands. Use Windows Git for this Windows checkout;
do not run Linux Git against `/mnt/c/...` or treat CRLF differences as source work.
Do not switch/reset branches while another terminal has uncommitted changes.

## Windows editor import analysis

`.vscode/settings.json` adds `backend` and the optional existing
`.tools/python-packages` directory to Pylance's source search paths. This lets
the Windows editor resolve local apps and dependencies installed by the legacy
embedded verification tooling. It does not install dependencies, suppress missing
imports, select a runtime or change the Debian native backend workflow.

If diagnostics remain after opening this checkout, run **Developer: Reload
Window**. Use **Python: Select Interpreter** to select your existing Windows
development environment if one is configured; do not select a Linux executable
from a normal Windows editor window. Dependencies under `.tools` remain ignored
and are not included in Git. Developers using a normal Python environment should
install the repository's locked requirements there; the optional fallback search
path can be absent. Native GIS checks still use the documented Debian runtime.

## Frontend terminal

```powershell
Set-Location C:\Users\ASUS\Barangay-Information-System\frontend
$env:BIMS_BACKEND_URL = 'http://127.0.0.1:8001'
npm.cmd run dev -- --host 127.0.0.1 --port 5174 --strictPort
```

If 5174 is occupied, inspect its owner first. Do not start a duplicate or stop an
unknown process. From WSL, `bash scripts/start-gis-frontend.sh` delegates to the same
Windows Node checkout and checks that port before starting.

## Native backend terminal

An existing private environment is a prerequisite; the running process does not
automatically configure a new shell. Have the operator prepare/review
`/home/Adrian/bis-gis/native-dev.env` with mode 0600, outside Git. Do not invent
credentials, scrape a running process or invoke database setup/migrations.
Use the existing cluster/role values, including:

- `DJANGO_SECRET_KEY`, `POSTGRES_USER`, `POSTGRES_PASSWORD` from approved local configuration.
- `DJANGO_ENABLE_GIS=true`, `DJANGO_DEBUG=false`, `DJANGO_TRUST_PROXY_SSL_HEADER=true`.
- `DJANGO_ALLOWED_HOSTS` containing localhost/loopback and the actual approved private host.
- `POSTGRES_DB=bis_gis_test`, `POSTGRES_PORT=55432`, existing loopback or Unix-socket host.
- `BIMS_EXPECTED_DATA_DIRECTORY` and `BIMS_EXPECTED_CLUSTER_ID`, independently verified
  against the existing isolated cluster. Startup verifies both with the configured role.

Then, from PowerShell:

```powershell
wsl.exe -d Debian -- bash -lc 'cd /mnt/c/Users/ASUS/Barangay-Information-System && BIMS_NATIVE_ENV_FILE=/home/Adrian/bis-gis/native-dev.env bash scripts/start-gis-dev.sh --check'
wsl.exe -d Debian -- bash -lc 'cd /mnt/c/Users/ASUS/Barangay-Information-System && BIMS_NATIVE_ENV_FILE=/home/Adrian/bis-gis/native-dev.env bash scripts/start-gis-dev.sh'
```

The helper uses the existing `.venv`, verifies identity and secure configuration,
checks unapplied migrations without applying them, then starts only Django on
`127.0.0.1:8001`. It never starts/stops PostgreSQL. `--check` starts no server.
These exact launcher commands are prepared; live startup was not executed during
consolidation because the private configuration must be selected by the operator.
Do not use a localhost development server as a production deployment.

## Private HTTPS and PWA

Reuse the reviewed `C:\Users\ASUS\bims-https\Caddyfile` for the development gateway:

```powershell
wsl.exe -d Debian -- bash -lc 'cd /mnt/c/Users/ASUS/Barangay-Information-System && bash scripts/start-gis-https.sh'
```

That helper checks existing loopback/port conditions and validates/runs Caddy; it
does not overwrite configuration or install trust. The active development example
routes to Vite and does not activate the production service worker. For production
PWA demonstration use the separately reviewed static-build
`infra/Caddyfile.demo.example` and the instructions in
[DEMO_READINESS_2026-12-09.md](DEMO_READINESS_2026-12-09.md). Verify the actual private
address and trusted certificate on each device; never bypass warnings or use a
public tunnel. No deployment or certificate installation was performed here.

## Repeatable checks without an operational database

```powershell
Set-Location C:\Users\ASUS\Barangay-Information-System\frontend
npm.cmd run typecheck
npm.cmd test -- --maxWorkers=1
npm.cmd run build
Set-Location ..
wsl.exe -d Debian -- bash -lc 'cd /mnt/c/Users/ASUS/Barangay-Information-System && bash scripts/run-native-acceptance.sh -q --tb=short'
wsl.exe -d Debian -- bash -lc 'cd /mnt/c/Users/ASUS/Barangay-Information-System && bash scripts/run-native-acceptance.sh --schema'
wsl.exe -d Debian -- bash -lc 'cd /mnt/c/Users/ASUS/Barangay-Information-System && bash scripts/run-native-acceptance.sh --multi-device'
node scripts/check_pwa_browser.mjs
node scripts/check_pwa_browser.mjs --offline-records
node scripts/check_pwa_browser.mjs --mobile-field
node scripts/check_pwa_browser.mjs --properties
node scripts/check_pwa_browser.mjs --responsive
```

The wrapper reads source using Windows Git, including non-ignored current source,
copies it to a private disposable Linux directory, and starts a fresh random-port
cluster. Credentials are random and never printed. It stops that test cluster and
retains ignored artifacts; it does not connect to port 55432. Review untracked
source before running. Never run initdb in the Windows mounted directory.

Push only the reviewed feature branch to `fork`, then prepare a PR to official
uppercase `Main`. Never force push or merge Main without explicit authorization.
