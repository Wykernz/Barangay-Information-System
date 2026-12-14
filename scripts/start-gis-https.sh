#!/usr/bin/env bash
# Reuse a reviewed private gateway configuration. Never overwrite it or install trust.
set -euo pipefail
powershell.exe -NoProfile -Command '
$ErrorActionPreference = "Stop"
$env:Path = [Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + [Environment]::GetEnvironmentVariable("Path", "User")
$config = "C:\Users\ASUS\bims-https\Caddyfile"
if (-not (Test-Path -LiteralPath $config)) { throw "Prepare and review the private gateway configuration first." }
$frontend = @(Get-NetTCPConnection -LocalPort 5174 -State Listen -ErrorAction SilentlyContinue)
if ($frontend.Count -eq 0) { throw "Start the loopback frontend first." }
if (@($frontend | Where-Object { $_.LocalAddress -notin @("127.0.0.1", "::1") }).Count -gt 0) {
    throw "Frontend must remain restricted to loopback."
}
if (Get-NetTCPConnection -LocalPort 8443 -State Listen -ErrorAction SilentlyContinue) {
    throw "HTTPS port 8443 is occupied; inspect its owner first."
}
caddy.exe validate --config $config --adapter caddyfile
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
caddy.exe run --config $config --adapter caddyfile
exit $LASTEXITCODE
'
