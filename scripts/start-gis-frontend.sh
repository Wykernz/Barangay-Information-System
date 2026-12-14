#!/usr/bin/env bash
# Windows Node owns the Windows checkout and its installed dependencies.
set -euo pipefail
powershell.exe -NoProfile -Command '
$ErrorActionPreference = "Stop"
Set-Location -LiteralPath "C:\Users\ASUS\Barangay-Information-System\frontend"
if (Get-NetTCPConnection -LocalPort 5174 -State Listen -ErrorAction SilentlyContinue) {
    throw "Port 5174 is occupied. Inspect its owner; do not start a duplicate server."
}
$env:BIMS_BACKEND_URL = "http://127.0.0.1:8001"
npm.cmd run dev -- --host 127.0.0.1 --port 5174 --strictPort
exit $LASTEXITCODE
'
