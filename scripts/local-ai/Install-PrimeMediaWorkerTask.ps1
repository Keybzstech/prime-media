$ErrorActionPreference = 'Stop'
$TaskName = 'PrimeMedia-Local-Qwen-Worker'
$WatchdogTaskName = 'PrimeMedia-Local-Qwen-Worker-Watchdog'
$InstallDir = Join-Path $env:LOCALAPPDATA 'PrimeMedia\LocalAI'
$Script = Join-Path $InstallDir 'Start-PrimeMediaLocalWorker.ps1'
$WatchdogSource = Join-Path $PSScriptRoot 'Watch-PrimeMediaLocalWorker.ps1'
$WatchdogScript = Join-Path $InstallDir 'Watch-PrimeMediaLocalWorker.ps1'

if (-not (Test-Path -LiteralPath $Script)) {
    throw 'Installed worker startup script not found. Run Install-PrimeMediaLocalQwen.ps1 first.'
}
if (-not (Test-Path -LiteralPath $WatchdogSource)) {
    throw 'Worker watchdog script not found beside this installer.'
}
Copy-Item -LiteralPath $WatchdogSource -Destination $WatchdogScript -Force

$Action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$Script`""
$WatchdogAction = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$WatchdogScript`""
$LogonTrigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$WatchdogTrigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 5) -RepetitionDuration (New-TimeSpan -Days 3650)
$WorkerSettings = New-ScheduledTaskSettingsSet -StartWhenAvailable -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 2) -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew -WakeToRun -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
$WatchdogSettings = New-ScheduledTaskSettingsSet -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 1) -MultipleInstances IgnoreNew -WakeToRun -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
$Principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Limited

Register-ScheduledTask -TaskName $TaskName -Action $Action -Trigger $LogonTrigger -Settings $WorkerSettings -Principal $Principal -Description 'Prime Media local Qwen worker; starts at user logon and restarts after transient failures.' -Force | Out-Null
Register-ScheduledTask -TaskName $WatchdogTaskName -Action $WatchdogAction -Trigger @($LogonTrigger, $WatchdogTrigger) -Settings $WatchdogSettings -User $env:USERNAME -RunLevel Limited -Description 'Prime Media local Qwen worker watchdog; checks and restarts the worker every five minutes.' -Force | Out-Null

Start-ScheduledTask -TaskName $TaskName
Start-ScheduledTask -TaskName $WatchdogTaskName
Write-Host "Scheduled task $TaskName installed and started for this Windows user." -ForegroundColor Green
Write-Host "Scheduled watchdog $WatchdogTaskName installed with a five-minute restart check." -ForegroundColor Green
Write-Host 'The worker uses the existing DPAPI-protected credential and prevents duplicate Node workers.' -ForegroundColor Green
