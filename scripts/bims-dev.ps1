# Development only. Existing private DB/Redis/configuration are prerequisites.
[CmdletBinding()]
param(
    [ValidateSet('start', 'stop', 'status', 'restart-backend')]
    [string]$Action = 'status',
    [ValidateRange(0, 300)]
    [int]$LockTimeoutSeconds = 30
)
$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$config = Join-Path $env:USERPROFILE 'bims-https\Caddyfile'
$logs = Join-Path $projectRoot '.local\base04'
$nativeRoot = '/mnt/c/Users/ASUS/Barangay-Information-System'

function Invoke-Native([string]$Mode) {
    & wsl.exe -d Debian --cd $nativeRoot -- /home/Adrian/bis-gis/.venv/bin/python scripts/native_dev_service.py $Mode --lock-timeout-seconds $LockTimeoutSeconds
    if ($LASTEXITCODE -eq 2) {
        throw [System.TimeoutException]::new("Django lifecycle is busy; backend $Mode was not executed. Retry after the current operation finishes.")
    }
    if ($LASTEXITCODE -ne 0) { throw "Native backend $Mode failed; inspect the private log." }
}
function Open-WorkflowLock([string]$Path, [int]$TimeoutSeconds) {
    $timer = [System.Diagnostics.Stopwatch]::StartNew()
    $announced = $false
    while ($true) {
        try {
            return [System.IO.File]::Open($Path, 'OpenOrCreate', 'ReadWrite', 'None')
        } catch {
            $cause = $_.Exception
            while ($cause.InnerException) { $cause = $cause.InnerException }
            # Retry only sharing/lock violations, not permissions or filesystem errors.
            if ($cause -isnot [System.IO.IOException] -or ($cause.HResult -band 0xffff) -notin @(32, 33)) { throw }
            $remainingMs = ($TimeoutSeconds * 1000) - $timer.Elapsed.TotalMilliseconds
            if ($remainingMs -le 0) {
                throw [System.TimeoutException]::new("BIMS lifecycle is busy; lock wait timed out after $TimeoutSeconds seconds. No service action was taken. Retry after the current operation finishes.")
            }
            if (-not $announced) {
                Write-Host "Another BIMS lifecycle operation is running; waiting up to $TimeoutSeconds seconds..."
                $announced = $true
            }
            Start-Sleep -Milliseconds ([int][Math]::Min(250, [Math]::Ceiling($remainingMs)))
        }
    }
}
function Get-Listener([int]$Port) {
    $rows = @(netstat.exe -ano -p tcp | Where-Object { $_ -match "^\s*TCP\s+\S+:$Port\s+\S+\s+LISTENING\s+\d+\s*$" })
    @($rows | ForEach-Object { [int](($_.Trim() -split '\s+')[-1]) } | Select-Object -Unique)
}
function Get-Owned([int]$Port, [string]$Kind) {
    $owners = @(Get-Listener $Port)
    if ($owners.Count -eq 0) { return $null }
    if ($owners.Count -ne 1) { throw "Multiple listeners on $Port; inspect manually." }
    $process = Get-CimInstance Win32_Process -Filter "ProcessId=$($owners[0])"
    $expected = if ($Kind -eq 'vite') { Join-Path $projectRoot 'frontend\node_modules\vite\bin\vite.js' } else { $config }
    if (-not $process -or -not $process.CommandLine.Contains($expected) -or
        ($Kind -eq 'vite' -and $process.Name -ne 'node.exe') -or
        ($Kind -eq 'caddy' -and $process.Name -ne 'caddy.exe')) {
        throw "Unrecognized $Kind listener on $Port; no process terminated."
    }
    return $process
}
function Wait-Ready([int]$Port, [string]$Kind) {
    for ($attempt = 0; $attempt -lt 60; $attempt++) {
        $process = Get-Owned $Port $Kind
        if ($process) { Write-Host "$Kind ready: PID $($process.ProcessId), port $Port"; return }
        Start-Sleep -Milliseconds 500
    }
    throw "$Kind startup unconfirmed; inspect $logs before retrying."
}

$lock = $null
try {
    New-Item -ItemType Directory -Path $logs -Force | Out-Null
    # Status also waits: do not display an in-progress coordinated transition.
    # The native helper separately serializes direct Django lifecycle invocations.
    $lock = Open-WorkflowLock (Join-Path $logs 'workflow.lock') $LockTimeoutSeconds
    if ($Action -eq 'status') {
        Invoke-Native 'status'
        foreach ($item in @(@(5174, 'vite'), @(8444, 'caddy'))) {
            $process = Get-Owned $item[0] $item[1]
            Write-Host "$($item[1]): $(if ($process) { $process.ProcessId } else { 'stopped' })"
        }
        & wsl.exe -d Debian -- systemctl is-active redis-server
        & wsl.exe -d Debian -- ss -ltn 'sport = :55432'
        return
    }
    if ($Action -eq 'restart-backend') { Invoke-Native 'restart'; return }
    if ($Action -eq 'stop') {
        foreach ($item in @(@(8444, 'caddy'), @(5174, 'vite'))) {
            $process = Get-Owned $item[0] $item[1]
            if ($process) {
                # Recheck immediately; never stop a process discovered by name alone.
                $confirmed = Get-Owned $item[0] $item[1]
                if ($confirmed.ProcessId -ne $process.ProcessId) { throw 'Listener changed.' }
                Stop-Process -Id $process.ProcessId
                Write-Host "Stopped $($item[1]) PID $($process.ProcessId)"
            }
        }
        Invoke-Native 'stop'
        Write-Host 'PostgreSQL, Redis and browser offline storage preserved.'
        return
    }
    $addresses = @(Get-NetIPAddress -InterfaceAlias 'Wi-Fi' -AddressFamily IPv4 | Where-Object { $_.AddressState -eq 'Preferred' })
    if ($addresses.Count -ne 1) { throw 'Expected one current Wi-Fi IPv4; inspect network selection.' }
    $wifiIp = $addresses[0].IPAddress
    $content = Get-Content -LiteralPath $config -Raw
    if (-not $content.Contains("https://${wifiIp}:8444") -or -not $content.Contains("bind $wifiIp") -or
        -not $content.Contains('reverse_proxy 127.0.0.1:8001') -or
        -not $content.Contains('Barangay-Information-System/frontend/dist')) {
        throw 'Gateway differs from reviewed IP/port/static configuration. Back it up and review before changing it.'
    }
    Write-Warning 'A changed HTTPS origin can hide previously saved offline records. Never clear browser storage or queues.'
    & wsl.exe -d Debian -- systemctl is-active --quiet redis-server
    if ($LASTEXITCODE -ne 0) { throw 'Start the existing reviewed Redis service first; see BASE04_RECOVERY.md.' }
    Invoke-Native 'start' # verifies the pinned existing database and unapplied migrations
    & curl.exe --max-time 10 --fail --silent --output NUL --header "Host: ${wifiIp}:8444" http://127.0.0.1:8001/api/v1/auth/csrf/
    if ($LASTEXITCODE -ne 0) { throw 'LAN Host CSRF failed. Inspect settings; use restart-backend after reviewing saved changes.' }
    if (-not (Test-Path (Join-Path $projectRoot 'frontend\dist\sw.js'))) { throw 'Build frontend first: npm.cmd run build' }
    if (-not (Get-Owned 5174 'vite')) {
        $env:BIMS_BACKEND_URL = 'http://127.0.0.1:8001'
        $vite = Join-Path $projectRoot 'frontend\node_modules\vite\bin\vite.js'
        Start-Process -FilePath (Get-Command node.exe).Source -ArgumentList @("`"$vite`"", '--host', '127.0.0.1', '--port', '5174', '--strictPort', '--configLoader', 'runner') -WorkingDirectory (Join-Path $projectRoot 'frontend') -WindowStyle Hidden -RedirectStandardOutput (Join-Path $logs 'vite.out.log') -RedirectStandardError (Join-Path $logs 'vite.err.log') | Out-Null
        Wait-Ready 5174 'vite'
    }
    if (-not (Get-Owned 8444 'caddy')) {
        $caddy = (Get-Command caddy.exe).Source
        & $caddy validate --config $config --adapter caddyfile
        if ($LASTEXITCODE -ne 0) { throw 'Caddy validation failed.' }
        Start-Process -FilePath $caddy -ArgumentList @('run', '--config', "`"$config`"", '--adapter', 'caddyfile') -WindowStyle Hidden -RedirectStandardOutput (Join-Path $logs 'caddy.out.log') -RedirectStandardError (Join-Path $logs 'caddy.err.log') | Out-Null
        Wait-Ready 8444 'caddy'
    }
    & curl.exe --max-time 10 --ssl-no-revoke --fail --silent --output NUL "https://${wifiIp}:8444/api/v1/auth/csrf/"
    if ($LASTEXITCODE -ne 0) { throw 'HTTPS health failed. Inspect certificate trust and application logs; do not bypass certificate validation.' }
    Write-Host "BIMS development ready: https://${wifiIp}:8444 (Vite http://127.0.0.1:5174)"
} catch [System.TimeoutException] {
    [Console]::Error.WriteLine($_.Exception.Message)
    exit 2
} catch {
    [Console]::Error.WriteLine("BIMS $Action failed: $($_.Exception.Message)")
    exit 1
} finally {
    if ($null -ne $lock) { $lock.Dispose() }
}
