<#
.SYNOPSIS
  Start the DentalEase API (3001) and web (3000) against the DISPOSABLE local DB (55432). Stop with stop-local.ps1.
.DESCRIPTION
  Loads local-secrets\local-dev.env into this process only (process env overrides the root .env, which is not modified or read).
  Refuses to run unless DATABASE_URL is 127.0.0.1/localhost:55432 with "disposable" in the DB name.
  Requires Redis on 6379 and the local cluster running (local-db.ps1 start).
#>
$ErrorActionPreference = 'Stop'
$Root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$EnvFile = Join-Path $Root 'local-secrets\local-dev.env'
if (-not (Test-Path $EnvFile)) { throw 'Missing local-secrets\local-dev.env. Run local-db.ps1 init.' }
$e = @{}; Get-Content $EnvFile | ForEach-Object { if ($_ -match '^([A-Z_0-9]+)=(.*)$') { $e[$Matches[1]] = $Matches[2] } }
$u = [Uri]($e['DATABASE_URL'] -replace '^postgresql://','http://')
if ($e['DENTALEASE_LOCAL_DEV'] -ne '1' -or $u.Host -notin @('localhost','127.0.0.1') -or $u.Port -ne 55432 -or $u.AbsolutePath -notmatch 'disposable') { throw 'Refusing: not the disposable local DB.' }
if (-not (Get-NetTCPConnection -LocalPort 55432 -State Listen -ErrorAction SilentlyContinue)) { throw 'Local DB not running. Run: local-db.ps1 start' }
if (-not (Get-NetTCPConnection -LocalPort 6379 -State Listen -ErrorAction SilentlyContinue)) { Write-Warning 'Redis not listening on 6379; the API may fail to start.' }
# Windows cannot hold an empty env var, and an unset var would be filled from the root .env (which may hold real provider keys).
# So blank provider keys become an inert placeholder; the API never reaches external providers with it.
foreach ($k in $e.Keys) { $v = $e[$k]; if ($v -eq '' -and $k -ne 'REDIS_PASS') { $v = if ($k -eq 'TWILIO_ACCOUNT_SID') { 'ACLOCALDISABLED00000000000000000000' } else { 'LOCAL_DISABLED' } }; Set-Item -Path "Env:$k" -Value $v }
$logs = Join-Path $Root 'local-secrets\logs'; New-Item -ItemType Directory -Force $logs | Out-Null
$pidFile = Join-Path $Root 'local-secrets\pids.txt'
$api = Start-Process -PassThru -WindowStyle Hidden -WorkingDirectory (Join-Path $Root 'apps\api') -FilePath 'cmd.exe' -ArgumentList '/c','npm run dev' -RedirectStandardOutput (Join-Path $logs 'api.out.log') -RedirectStandardError (Join-Path $logs 'api.err.log')
$web = Start-Process -PassThru -WindowStyle Hidden -WorkingDirectory (Join-Path $Root 'apps\web') -FilePath 'cmd.exe' -ArgumentList '/c','npm run dev' -RedirectStandardOutput (Join-Path $logs 'web.out.log') -RedirectStandardError (Join-Path $logs 'web.err.log')
"$($api.Id)`n$($web.Id)" | Set-Content $pidFile
Write-Host 'Starting. API: http://localhost:3001/api/v1   Web: http://localhost:3000   (logs: local-secrets\logs)'
