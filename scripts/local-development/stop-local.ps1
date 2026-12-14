<#
.SYNOPSIS  Stop the API/web processes started by start-local.ps1 (process trees only; does not touch any database).
#>
$Root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$pidFile = Join-Path $Root 'local-secrets\pids.txt'
if (-not (Test-Path $pidFile)) { Write-Host 'Nothing recorded to stop.'; return }
Get-Content $pidFile | Where-Object { $_ } | ForEach-Object { & taskkill /PID $_ /T /F 2>$null | Out-Null }
Remove-Item $pidFile -Force
Write-Host 'Stopped API/web.'
