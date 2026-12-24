#!/usr/bin/env bash
# Snapshot current source with Windows Git; PostgreSQL stays on the Linux filesystem.
set -euo pipefail
project_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
native_venv="${BIMS_GIS_VENV:-/home/Adrian/bis-gis/.venv}"
windows_git="${BIMS_WINDOWS_GIT:-/mnt/c/Program Files/Git/cmd/git.exe}"
if [[ ! -x "$windows_git" || ! -x "$native_venv/bin/python" ]]; then
    echo "The existing Windows Git executable and native virtual environment are required." >&2
    exit 1
fi
acceptance_root=$(mktemp -d "$(dirname "$native_venv")/acceptance-XXXXXX")
chmod 700 "$acceptance_root"
"$windows_git" -C "$(wslpath -w "$project_root")" ls-files --cached --others --exclude-standard -z > "$acceptance_root/source-files.list"
cd "$project_root"
tar --null -T "$acceptance_root/source-files.list" -cf - | tar -xf - -C "$acceptance_root"
cd "$acceptance_root"
export POSTGRES_BIN="${POSTGRES_BIN:-/usr/lib/postgresql/18/bin}"
if [[ "${1:-}" == "--schema" || "${1:-}" == "--multi-device" || "${1:-}" == "--account-security-browser" || "${1:-}" == "--staff-identity-migrations" ]]; then
    export BIMS_ISOLATED_CONCURRENCY=1
fi
echo "Isolated source workspace: $acceptance_root"
if [[ "${BIMS_ISOLATED_SECURITY_ACCEPTANCE:-}" == "1" ]]; then
    "$native_venv/bin/python" scripts/run_security_acceptance.py "$@"
else
    "$native_venv/bin/python" scripts/test_backend_native.py "$@"
fi
