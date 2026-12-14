#!/usr/bin/env bash
# Inspect the Windows Wi-Fi address; never modify adapter or firewall settings.
set -euo pipefail
lan_ip="$(powershell.exe -NoProfile -Command '
$ErrorActionPreference = "Stop"
$config = Get-NetIPConfiguration -InterfaceAlias "Wi-Fi"
if (-not $config.IPv4DefaultGateway) { throw "Wi-Fi has no IPv4 gateway." }
$config.IPv4Address | Select-Object -First 1 -ExpandProperty IPAddress
' | tr -d '\r\n')"
python3 - "$lan_ip" <<'PY'
import ipaddress
import sys

address = ipaddress.IPv4Address(sys.argv[1])
networks = ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")
if not any(address in ipaddress.IPv4Network(network) for network in networks):
    raise SystemExit("A private Wi-Fi address is required.")
print(address)
PY
