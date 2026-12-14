#!/usr/bin/env bash
# SEC-01: snapshot backend/helpers and the existing public boundary test fixture.
# No frontend application source, shared docs, artifacts or ignored files.
set -euo pipefail
project_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
native_venv="${BIMS_GIS_VENV:-/home/Adrian/bis-gis/.venv}"
windows_git="${BIMS_WINDOWS_GIT:-/mnt/c/Program Files/Git/cmd/git.exe}"
acceptance_root=$(mktemp -d "$(dirname "$native_venv")/sec01-XXXXXX")
chmod 700 "$acceptance_root"
"$windows_git" -C "$(wslpath -w "$project_root")" ls-files \
    --cached --others --exclude-standard -z -- backend scripts \
    frontend/public/maps/payahan.geojson \
    > "$acceptance_root/source-files.list"
cd "$project_root"
tar --null -T "$acceptance_root/source-files.list" -cf - | tar -xf - -C "$acceptance_root"
cd "$acceptance_root"
export POSTGRES_BIN="${POSTGRES_BIN:-/usr/lib/postgresql/18/bin}"
if [[ "${1:-}" == "--schema" || "${1:-}" == "--multi-device" ]]; then
    export BIMS_ISOLATED_CONCURRENCY=1
fi
echo "Backend-only synthetic source workspace: $acceptance_root"
"$native_venv/bin/python" scripts/test_backend_native.py "$@"
