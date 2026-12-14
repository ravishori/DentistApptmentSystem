<#
.SYNOPSIS
  Start the DentalEase API and web against the LOCAL DEMO database (disposable cluster, 127.0.0.1:55432). Stop with stop-local.ps1.
.DESCRIPTION
  The demo DB name is read from local-secrets\demo-db-name.txt (must be dentalease_local_demo_YYYYMMDD_HHMMSS).
  Refuses unless the target is 127.0.0.1/localhost:55432 and the name matches that pattern. Never uses port 5432.
  Mail transport is forced to 'capture' (files in local-secrets\mail-capture); no email leaves this machine.
  Loads local-secrets\local-dev.env into this process only; the root .env is neither read nor modified.
#>
$ErrorActionPreference = 'Stop'
$Root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$EnvFile = Join-Path $Root 'local-secrets\local-dev.env'
$NameFile = Join-Path $Root 'local-secrets\demo-db-name.txt'
if (-not (Test-Path $EnvFile)) { throw 'Missing local-secrets\local-dev.env. Run local-db.ps1 init.' }
if (-not (Test-Path $NameFile)) { throw 'Missing local-secrets\demo-db-name.txt (the demo database name).' }
$db = (Get-Content $NameFile -Raw).Trim()
if ($db -notmatch '^dentalease_local_demo_\d{8}_\d{6}$') { throw 'Refusing: demo DB name has an unexpected shape.' }
$e = @{}; Get-Content $EnvFile | ForEach-Object { if ($_ -match '^([A-Z_0-9]+)=(.*)$') { $e[$Matches[1]] = $Matches[2] } }
if ($e['DENTALEASE_LOCAL_DEV'] -ne '1') { throw 'Refusing: local-dev.env is not marked local.' }
$e['DATABASE_URL'] = $e['DATABASE_URL'] -replace '/[^/]+$', "/$db"
$e['DB_NAME'] = $db
$u = [Uri]($e['DATABASE_URL'] -replace '^postgresql://','http://')
if ($u.Host -notin @('localhost','127.0.0.1') -or $u.Port -ne 55432) { throw 'Refusing: not the disposable local cluster (55432).' }
if (-not (Get-NetTCPConnection -LocalPort 55432 -State Listen -ErrorAction SilentlyContinue)) { throw 'Local DB not running. Run: local-db.ps1 start' }
if (-not (Get-NetTCPConnection -LocalPort 6379 -State Listen -ErrorAction SilentlyContinue)) { Write-Warning 'Redis not listening on 6379; the API may fail to start.' }
$e['MAIL_TRANSPORT'] = 'capture'; $e['MAIL_CAPTURE_DIR'] = Join-Path $Root 'local-secrets\mail-capture'
foreach ($k in $e.Keys) { $v = $e[$k]; if ($v -eq '' -and $k -ne 'REDIS_PASS') { $v = if ($k -eq 'TWILIO_ACCOUNT_SID') { 'ACLOCALDISABLED00000000000000000000' } else { 'LOCAL_DISABLED' } }; Set-Item -Path "Env:$k" -Value $v }
$logs = Join-Path $Root 'local-secrets\logs'; New-Item -ItemType Directory -Force $logs | Out-Null
$api = Start-Process -PassThru -WindowStyle Hidden -WorkingDirectory (Join-Path $Root 'apps\api') -FilePath 'cmd.exe' -ArgumentList '/c','npm run dev' -RedirectStandardOutput (Join-Path $logs 'api.out.log') -RedirectStandardError (Join-Path $logs 'api.err.log')
$web = Start-Process -PassThru -WindowStyle Hidden -WorkingDirectory (Join-Path $Root 'apps\web') -FilePath 'cmd.exe' -ArgumentList '/c','npm run dev' -RedirectStandardOutput (Join-Path $logs 'web.out.log') -RedirectStandardError (Join-Path $logs 'web.err.log')
"$($api.Id)`n$($web.Id)" | Set-Content (Join-Path $Root 'local-secrets\pids.txt')
Write-Host "Starting against $db. API: http://localhost:3001/api/v1   Web: http://localhost:3000   (logs: local-secrets\logs)"
