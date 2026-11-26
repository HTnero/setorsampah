<#
  Restore test (stage 7.4, PRD 9): dumps the running database, restores the dump into a
  scratch database (restore_test), and checks that every table has the same number of
  rows and that every balance still equals the sum of its ledger entries. Then drops
  the scratch database. Works with the development stack by default:

    powershell -ExecutionPolicy Bypass -File scripts\restore-test.ps1
    powershell -ExecutionPolicy Bypass -File scripts\restore-test.ps1 -ComposeFile infra/compose/docker-compose.prod.yml -EnvFile .env.prod
#>
param(
    [string]$ComposeFile = 'infra/compose/docker-compose.yml',
    [string]$EnvFile = '.env',
    [string]$Database = 'setorsampah',
    [string]$User = 'setorsampah'
)
# Continue, not Stop: Windows PowerShell 5.1 turns any native stderr line (a NOTICE from
# dropdb --if-exists, say) into a terminating error under Stop. Exit codes decide instead.
$ErrorActionPreference = 'Continue'
Set-Location (Split-Path -Parent $PSScriptRoot)
$dc = @('compose', '--env-file', $EnvFile, '-f', $ComposeFile)

function Pg([string]$Command) {
    $out = & docker @dc exec -T postgres sh -c "($Command) 2>&1"
    if ($LASTEXITCODE -ne 0) { throw "failed: $Command`n$out" }
    return $out
}

# SQL goes in on stdin: Windows PowerShell mangles quotes inside native arguments.
function PgSql([string]$Db, [string]$Sql) {
    $out = $Sql | & docker @dc exec -T postgres psql -U $User -d $Db -At -v ON_ERROR_STOP=1 2>&1
    if ($LASTEXITCODE -ne 0) { throw "query failed on $Db`n$out" }
    return ($out | Out-String).Trim()
}

Write-Host "dump and restore $Database into restore_test"
Pg "pg_dump -U $User -Fc -f /tmp/restore-test.dump $Database" | Out-Null
Pg "dropdb -U $User --if-exists restore_test && createdb -U $User restore_test" | Out-Null
Pg "pg_restore -U $User -d restore_test --no-owner --exit-on-error /tmp/restore-test.dump" | Out-Null

$countSql = "SELECT string_agg(t.relname || '=' || (xpath('/row/c/text()', query_to_xml('SELECT count(*) AS c FROM ' || quote_ident(t.relname), false, true, '')))[1]::text, ' ' ORDER BY t.relname) FROM pg_stat_user_tables t WHERE t.schemaname = 'public'"
$original = PgSql $Database $countSql
$restored = PgSql 'restore_test' $countSql

$ledgerSql = "SELECT count(*) FROM ledger_accounts a WHERE a.available <> COALESCE((SELECT sum(amount) FROM ledger_entries e WHERE e.account_id = a.id AND e.bucket = 'available'), 0) OR a.reserved <> COALESCE((SELECT sum(amount) FROM ledger_entries e WHERE e.account_id = a.id AND e.bucket = 'reserved'), 0) OR a.owed <> COALESCE((SELECT sum(amount) FROM ledger_entries e WHERE e.account_id = a.id AND e.bucket = 'owed'), 0)"
$mismatched = PgSql 'restore_test' $ledgerSql

Pg "dropdb -U $User --if-exists restore_test && rm -f /tmp/restore-test.dump" | Out-Null

$tables = ($original -split ' ').Count
Write-Host "tables: $tables"
Write-Host "row counts match: $($original -eq $restored)"
Write-Host "balances that differ from their ledger entries after restore: $mismatched"
if ($original -ne $restored) {
    Write-Host "original: $original"
    Write-Host "restored: $restored"
    exit 1
}
if ($mismatched -ne '0') { exit 1 }
Write-Host 'restore test passed'
