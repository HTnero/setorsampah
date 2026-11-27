<#
  SetorSampah verification run. Builds, checks and starts everything in Docker,
  and saves the output of every step under logs\stages\<Stage>\<time>\.

  Run from the repository folder in PowerShell:
    powershell -ExecutionPolicy Bypass -File scripts\verify.ps1 -Stage 0

  Options:
    -SkipInstall   skip "npm install" (faster when dependencies haven't changed)
    -SkipStart     only run the checks; don't start the services
#>
param(
    [Parameter(Mandatory = $true)][string]$Stage,
    [switch]$SkipInstall,
    [switch]$SkipStart
)

$ErrorActionPreference = 'Continue'
$repo = Split-Path -Parent $PSScriptRoot
Set-Location $repo

$runId = Get-Date -Format 'yyyyMMdd-HHmmss'
$stageDir = Join-Path $repo "logs\stages\$Stage"
$dir = Join-Path $stageDir $runId
New-Item -ItemType Directory -Force -Path $dir | Out-Null
Set-Content -Path (Join-Path $stageDir 'latest.txt') -Value $runId -Encoding ASCII

$composeFile = 'infra/compose/docker-compose.yml'
$compose = "docker compose --env-file .env -f $composeFile"
$composeArgs = @('compose', '--env-file', '.env', '-f', $composeFile)
$summary = New-Object System.Collections.Generic.List[object]
$started = Get-Date

function Add-Result([string]$Name, [bool]$Ok, [string]$Detail, [double]$Seconds) {
    $status = if ($Ok) { 'ok' } else { 'FAILED' }
    $color = if ($Ok) { 'Green' } else { 'Red' }
    Write-Host ("<== {0}: {1} ({2} s) {3}" -f $Name, $status, $Seconds, $Detail) -ForegroundColor $color
    $summary.Add([pscustomobject]@{ step = $Name; status = $status; seconds = $Seconds; detail = $Detail })
}

# Runs a command through cmd.exe so stdout and stderr land in one plain log file.
function Invoke-Step([string]$Name, [string]$Command) {
    $log = Join-Path $dir "$Name.log"
    Write-Host ''
    Write-Host "==> $Name" -ForegroundColor Cyan
    $t0 = Get-Date
    cmd /c "($Command) > `"$log`" 2>&1"
    $code = $LASTEXITCODE
    $secs = [math]::Round(((Get-Date) - $t0).TotalSeconds, 1)
    if (Test-Path $log) { Get-Content -Path $log -Tail 12 }
    Add-Result $Name ($code -eq 0) "exit $code" $secs
    return ($code -eq 0)
}

function Write-Log([string]$Name, [string[]]$Lines) {
    $Lines | Out-File -FilePath (Join-Path $dir "$Name.log") -Encoding utf8 -Append
}

# --- 1. Preflight -------------------------------------------------------------
$null = Invoke-Step 'preflight' 'docker version && docker compose version && git log -1 --oneline && git status --short'

$watchPorts = 5432, 3000, 5173, 8025, 8333, 8888
$listening = Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue |
    Where-Object { $watchPorts -contains $_.LocalPort } |
    ForEach-Object {
        $proc = (Get-Process -Id $_.OwningProcess -ErrorAction SilentlyContinue).ProcessName
        "port $($_.LocalPort) in use by $proc (pid $($_.OwningProcess))"
    }
if (-not $listening) { $listening = @('none of the watched ports are in use') }
Write-Log 'ports' $listening

if (-not (Test-Path '.env')) {
    Copy-Item '.env.example' '.env'
    Write-Log 'preflight-env' @('.env was missing; created from .env.example')
}

# --- 2. Images and dependencies ----------------------------------------------
$null = Invoke-Step 'pull' "$compose pull --ignore-buildable"
if (-not $SkipInstall) {
    $null = Invoke-Step 'install' "$compose run --rm tools npm install --no-audit --no-fund"
}

# --- 3. Checks (run inside the tools container) ------------------------------
$null = Invoke-Step 'format' "$compose run --rm tools npm run format"
$null = Invoke-Step 'lint' "$compose run --rm tools npm run lint"
$null = Invoke-Step 'typecheck' "$compose run --rm tools npm run typecheck"

# The API tests need PostgreSQL. They create their own database on it (setorsampah_test),
# so development data is never touched.
$null = Invoke-Step 'db-up' "$compose up -d postgres"
$t0 = Get-Date
$dbReady = $false
for ($i = 0; $i -lt 60; $i++) {
    $id = & docker @composeArgs ps -q postgres 2>$null | Select-Object -First 1
    if ($id) {
        $health = ((& docker inspect -f '{{.State.Health.Status}}' $id.Trim() 2>$null) | Out-String).Trim()
        if ($health -eq 'healthy') { $dbReady = $true; break }
    }
    Start-Sleep -Seconds 2
}
$dbDetail = if ($dbReady) { 'postgres healthy' } else { 'postgres not healthy after 120 s' }
Add-Result 'db-ready' $dbReady $dbDetail ([math]::Round(((Get-Date) - $t0).TotalSeconds, 1))

$null = Invoke-Step 'test' "$compose run --rm tools npm test"
$null = Invoke-Step 'build-web' "$compose run --rm tools npm run build:check"

# Known vulnerabilities in production dependencies (stage 7.3); high and critical fail.
$null = Invoke-Step 'audit' "$compose run --rm tools npm audit --omit=dev --audit-level=high"

if (-not $SkipStart) {
    # --- 4. Start the stack fresh (data volumes are kept) ---------------------
    $null = Invoke-Step 'down' "$compose down --remove-orphans"
    $null = Invoke-Step 'up' "$compose up -d --remove-orphans"

    # --- 5. Wait for every service to be healthy ------------------------------
    Write-Host ''
    Write-Host '==> wait-healthy' -ForegroundColor Cyan
    $longRunning = 'postgres', 'storage', 'notify-sink', 'api', 'worker', 'web', 'dozzle'
    $deadline = (Get-Date).AddSeconds(300)
    $t0 = Get-Date
    $allOk = $false
    $last = @{}
    while ((Get-Date) -lt $deadline) {
        $states = @{}
        foreach ($svc in ($longRunning + 'migrate')) {
            $id = & docker @composeArgs ps -a -q $svc 2>$null | Select-Object -First 1
            if (-not $id) { $states[$svc] = 'missing'; continue }
            $fmt = '{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}} {{.State.ExitCode}}'
            $states[$svc] = ((& docker inspect -f $fmt $id.Trim() 2>$null) | Out-String).Trim()
        }
        $line = ($states.GetEnumerator() | Sort-Object Name | ForEach-Object { "$($_.Name)=$($_.Value)" }) -join '  '
        Write-Log 'wait-healthy' @("$(Get-Date -Format 'HH:mm:ss')  $line")
        $last = $states
        $healthy = ($longRunning | Where-Object { $states[$_] -notlike 'running healthy*' }).Count -eq 0
        $migrated = $states['migrate'] -like 'exited * 0'
        if ($healthy -and $migrated) { $allOk = $true; break }
        if ($states['migrate'] -like 'exited *' -and -not $migrated) { break }
        Start-Sleep -Seconds 5
    }
    $secs = [math]::Round(((Get-Date) - $t0).TotalSeconds, 1)
    $notReady = ($last.GetEnumerator() | Where-Object {
            ($_.Name -eq 'migrate' -and $_.Value -notlike 'exited * 0') -or
            ($_.Name -ne 'migrate' -and $_.Value -notlike 'running healthy*')
        } | ForEach-Object { "$($_.Name)=$($_.Value)" }) -join ', '
    $detail = if ($allOk) { 'all services healthy' } else { "not ready: $notReady" }
    Add-Result 'wait-healthy' $allOk $detail $secs

    # --- Demo data (stage 1.7). Safe to run every time. -------------------------
    $null = Invoke-Step 'seed' "$compose run --rm tools npm run seed -w @setorsampah/api"

    # --- 6. Smoke tests from Windows ------------------------------------------
    Write-Host ''
    Write-Host '==> smoke' -ForegroundColor Cyan
    $t0 = Get-Date
    $smokeOk = $true
    $checks = @(
        @{ name = 'api health'; method = 'GET'; url = 'http://localhost:3000/healthz'; expect = 200 },
        @{ name = 'api error envelope'; method = 'GET'; url = 'http://localhost:3000/v1/does-not-exist'; expect = 404; mustContain = '"message_key"' },
        @{ name = 'web app'; method = 'GET'; url = 'http://localhost:5173/'; expect = 200 },
        @{ name = 'web proxies to api'; method = 'GET'; url = 'http://localhost:5173/healthz'; expect = 200 },
        @{ name = 'notify-sink accepts a message'; method = 'POST'; url = 'http://localhost:8025/whatsapp/messages'; expect = 202; body = '{"to":"081200000000","template":"smoke_test","text":"Pesan uji dari verify.ps1"}' },
        @{ name = 'notify-sink lists messages'; method = 'GET'; url = 'http://localhost:8025/api/messages'; expect = 200; mustContain = 'smoke_test' },
        @{ name = 'dozzle'; method = 'GET'; url = 'http://localhost:8888/'; expect = 200 }
    )
    # HttpClient returns 4xx/5xx responses with their body instead of throwing, in both
    # Windows PowerShell 5.1 and PowerShell 7 (Invoke-WebRequest loses the body in 5.1).
    Add-Type -AssemblyName System.Net.Http
    $http = New-Object System.Net.Http.HttpClient
    $http.Timeout = [TimeSpan]::FromSeconds(15)
    foreach ($c in $checks) {
        $status = 0
        $content = ''
        try {
            if ($c.method -eq 'POST') {
                $payload = New-Object System.Net.Http.StringContent($c.body, [System.Text.Encoding]::UTF8, 'application/json')
                $resp = $http.PostAsync($c.url, $payload).GetAwaiter().GetResult()
            } else {
                $resp = $http.GetAsync($c.url).GetAwaiter().GetResult()
            }
            $status = [int]$resp.StatusCode
            $content = [string]$resp.Content.ReadAsStringAsync().GetAwaiter().GetResult()
        } catch {
            $content = "request failed: $($_.Exception.GetBaseException().Message)"
        }
        $ok = ($status -eq $c.expect) -and (-not $c.mustContain -or $content.Contains([string]$c.mustContain))
        if (-not $ok) { $smokeOk = $false }
        $snippet = if ($content.Length -gt 300) { $content.Substring(0, 300) } else { $content }
        $mark = if ($ok) { 'ok    ' } else { 'FAILED' }
        $line = "$mark $($c.name): $($c.method) $($c.url) -> $status (expected $($c.expect))  $($snippet -replace '\s+', ' ')"
        Write-Host $line
        Write-Log 'smoke' @($line)
    }
    $http.Dispose()
    $secs = [math]::Round(((Get-Date) - $t0).TotalSeconds, 1)
    Add-Result 'smoke' $smokeOk "$($checks.Count) checks" $secs

    # --- Stage 7: browser tests, backup restore test, production-like stack -------
    if ($Stage -like '7*') {
        # Browser tests on the built PWA (stage 7.2); needs build-web above.
        $null = Invoke-Step 'e2e' "$compose run --rm e2e"
        $null = Invoke-Step 'restore-test' 'powershell -NoProfile -ExecutionPolicy Bypass -File scripts\restore-test.ps1'
        $null = Invoke-Step 'prod-check' 'powershell -NoProfile -ExecutionPolicy Bypass -File scripts\prod-check.ps1'
    }

    # --- 7. Snapshot of the running stack -------------------------------------
    $null = Invoke-Step 'status' "$compose ps -a"
    $null = Invoke-Step 'service-logs' "$compose logs --no-color --timestamps"
}

# --- Summary -----------------------------------------------------------------
$total = [math]::Round(((Get-Date) - $started).TotalSeconds, 0)
$failed = @($summary | Where-Object { $_.status -ne 'ok' }).Count
$table = $summary | Format-Table -AutoSize | Out-String
$header = @(
    "Stage $Stage, run $runId",
    "Finished $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $total s in total, $failed step(s) failed",
    ''
)
($header + $table) | Out-File -FilePath (Join-Path $dir 'summary.txt') -Encoding utf8
$summary | ConvertTo-Json | Out-File -FilePath (Join-Path $dir 'summary.json') -Encoding utf8

Write-Host ''
Write-Host $table
if ($failed -eq 0) {
    Write-Host "All steps passed. Logs: logs\stages\$Stage\$runId" -ForegroundColor Green
} else {
    Write-Host "$failed step(s) failed. Logs: logs\stages\$Stage\$runId" -ForegroundColor Red
}
Write-Host 'Tell Claude the run has finished; it reads the logs from this folder.'
if (-not $SkipStart) {
    Write-Host 'Web app: http://localhost:5173   Messages: http://localhost:8025   Logs: http://localhost:8888'
}
