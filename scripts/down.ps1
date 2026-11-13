<#
  Stops every SetorSampah container. Data (database, photos, dependencies) is kept.
    powershell -ExecutionPolicy Bypass -File scripts\down.ps1
  To also delete all data, add -DeleteData.
#>
param([switch]$DeleteData)

$repo = Split-Path -Parent $PSScriptRoot
Set-Location $repo
$composeArgs = @('compose', '--env-file', '.env', '-f', 'infra/compose/docker-compose.yml')
if (-not (Test-Path '.env')) { Copy-Item '.env.example' '.env' }

if ($DeleteData) {
    & docker @composeArgs down --remove-orphans --volumes
} else {
    & docker @composeArgs down --remove-orphans
}
