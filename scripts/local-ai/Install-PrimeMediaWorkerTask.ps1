$ErrorActionPreference = 'Stop'
$TaskName = 'PrimeMedia-Local-Qwen-Worker'
$InstallDir = Join-Path $env:LOCALAPPDATA 'PrimeMedia\LocalAI'
$Script = Join-Path $InstallDir 'Start-PrimeMediaLocalWorker.ps1'
if (-not (Test-Path -LiteralPath $Script)) {
    throw 'Installed worker startup script not found. Run Install-PrimeMediaLocalQwen.ps1 first.'
}
$Action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$Script`""
$Trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$Settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 2) -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName $TaskName -Action $Action -Trigger $Trigger -Settings $Settings -Description 'Prime Media local Qwen worker; starts at user logon and restarts after transient failures.' -Force | Out-Null
Write-Host "Scheduled task $TaskName installed for this Windows user." -ForegroundColor Green
Write-Host 'The task ignores duplicate starts and retries after unexpected worker exits.' -ForegroundColor Green
