#!/usr/bin/env bash
# Start the existing native environment against this checkout; never manage a DB.
set -euo pipefail
project_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
native_venv="${BIMS_GIS_VENV:-/home/Adrian/bis-gis/.venv}"
: "${BIMS_NATIVE_ENV_FILE:?Set BIMS_NATIVE_ENV_FILE to the reviewed private native environment file.}"
exec "$native_venv/bin/python" "$project_root/scripts/native_backend.py" "$@"
