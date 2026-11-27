<#
  Production-like stack check (stage 7.4): builds the images, starts
  infra/compose/docker-compose.prod.yml as a separate project on ports 8080 and 8443 with
  freshly generated secrets, checks HTTPS, the API behind the proxy, the security
  headers and the first backup, then removes the project and its data.

    powershell -ExecutionPolicy Bypass -File scripts\prod-check.ps1
#>
param([int]$HttpsPort = 8443, [int]$HttpPort = 8080)
$ErrorActionPreference = 'Continue'
Set-Location (Split-Path -Parent $PSScriptRoot)
$envFile = '.env.prodcheck'
$devCompose = @('compose', '--env-file', '.env', '-f', 'infra/compose/docker-compose.yml')
$dc = @('compose', '--env-file', $envFile, '-f', 'infra/compose/docker-compose.prod.yml')
$failed = 0
function Check([string]$Name, [bool]$Ok, [string]$Detail) {
    $mark = if ($Ok) { 'ok    ' } else { 'FAILED' }
    Write-Host "$mark $Name  $Detail"
    if (-not $Ok) { $script:failed++ }
}

& docker @devCompose run --rm tools node scripts/generate-secrets.mjs --domain localhost --https $HttpsPort --http $HttpPort --out $envFile --s3-config infra/compose/seaweedfs/s3.prodcheck.local.json --force
@(
    'COMPOSE_PROJECT_NAME=setorsampah-prodcheck',
    'IMAGE_TAG=prodcheck',
    '# No provider accounts in a check: messages go to an address that refuses them.',
    'NOTIFY_PROVIDER=sink',
    'NOTIFY_BASE_URL=http://127.0.0.1:9'
) | Add-Content -Path $envFile -Encoding ascii

$s3Config = 'infra/compose/seaweedfs/s3.prodcheck.local.json'
Check 'storage settings written' (Test-Path -PathType Leaf $s3Config) $s3Config

Write-Host '==> build and start'
& docker @dc up -d --build 2>&1 | Write-Host
$upOk = $LASTEXITCODE -eq 0
Check 'images built and started' $upOk "docker compose up exit $LASTEXITCODE"
# A failed build leaves nothing to wait for.
$deadline = if ($upOk) { (Get-Date).AddSeconds(420) } else { Get-Date }
$services = 'postgres', 'storage', 'api', 'worker', 'web'
$ready = $false
$states = @()
while ((Get-Date) -lt $deadline) {
    $states = foreach ($svc in $services) {
        $id = & docker @dc ps -q $svc 2>$null | Select-Object -First 1
        if ($id) { ((& docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' $id.Trim()) | Out-String).Trim() } else { 'missing' }
    }
    if (@($states | Where-Object { $_ -ne 'healthy' }).Count -eq 0) { $ready = $true; break }
    Start-Sleep -Seconds 5
}
Check 'services healthy' $ready (($services | ForEach-Object -Begin { $i = 0 } -Process { "$_=$($states[$i])"; $i++ }) -join ' ')

$base = "https://localhost:$HttpsPort"
$health = (& curl.exe -sk -o NUL -w '%{http_code}' "$base/healthz" | Out-String).Trim()
Check 'api health over HTTPS' ($health -eq '200') "GET $base/healthz -> $health"
$meta = (& curl.exe -sk "$base/v1/meta" | Out-String)
Check 'api behind the proxy' ($meta -like '*SetorSampah API*') ($meta.Trim() -replace '\s+', ' ')
$page = (& curl.exe -sk "$base/penjemputan/abc" | Out-String)
Check 'app shell for any route' ($page -like '*_app/immutable*') 'GET /penjemputan/abc returns index.html'
$headers = (& curl.exe -skI "$base/" | Out-String)
Check 'HSTS header' ($headers -match '(?i)strict-transport-security') ''
Check 'nosniff header' ($headers -match '(?i)x-content-type-options: nosniff') ''
$redirect = (& curl.exe -s -o NUL -w '%{http_code}' "http://localhost:$HttpPort/" | Out-String).Trim()
Check 'http redirects to https' ($redirect -eq '308' -or $redirect -eq '301') "-> $redirect"
Start-Sleep -Seconds 10
$dumps = (& docker @dc exec -T backup sh -c 'ls /backups/dump; ls /backups/base' 2>&1 | Out-String)
Check 'first backup written' ($dumps -like '*.dump*') ($dumps.Trim() -replace '\s+', ' ')
# Starting a real deployment (stage 7.6): the category catalogue and a first admin.
$pilot = @('run', '--rm', 'api', 'node_modules/.bin/tsx', 'apps/api/src/db/pilot-cli.ts')
$cats = (& docker @dc @pilot categories 2>&1 | Out-String)
Check 'pilot: categories loaded' ($LASTEXITCODE -eq 0 -and $cats -like '*Waste categories added: 6*') ''
# The output holds the new admin's password, so it isn't shown.
$admin = (& docker @dc @pilot admin --email admin@prodcheck.test --name 'Admin Uji' 2>&1 | Out-String)
Check 'pilot: first admin created' ($LASTEXITCODE -eq 0 -and $admin -like '*Platform admin created: admin@prodcheck.test*') ''

Write-Host '==> containers and logs'
& docker @dc ps -a 2>&1 | Write-Host
foreach ($svc in 'storage', 'postgres') {
    $id = & docker @dc ps -a -q $svc 2>$null | Select-Object -First 1
    if ($id) {
        Write-Host "--- $svc state"
        & docker inspect -f '{{json .State}}' $id.Trim() 2>&1 | Write-Host
    }
}
& docker @dc logs --no-color --tail 60 storage postgres migrate api worker web backup 2>&1 | Write-Host

Write-Host '==> remove the check project and its data'
& docker @dc down -v --remove-orphans 2>&1 | Write-Host
Remove-Item -Force $envFile, $s3Config -ErrorAction SilentlyContinue
if ($failed -gt 0) { Write-Host "$failed check(s) failed"; exit 1 }
Write-Host 'production check passed'
