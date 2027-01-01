$ErrorActionPreference = 'Stop'
$TaskName = 'PrimeMedia-Local-Qwen-Worker'
$InstallDir = Join-Path $env:LOCALAPPDATA 'PrimeMedia\LocalAI'
$WorkerScript = Join-Path $InstallDir 'prime-media-local-worker.mjs'
$LogPath = Join-Path $InstallDir 'worker-watchdog.log'

if (-not (Test-Path -LiteralPath $WorkerScript)) { exit 0 }

$WorkerProcess = Get-CimInstance -ClassName Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -and $_.CommandLine.IndexOf($WorkerScript, [StringComparison]::OrdinalIgnoreCase) -ge 0 } |
    Select-Object -First 1

if ($WorkerProcess) { exit 0 }

try {
    $Task = Get-ScheduledTask -TaskName $TaskName -ErrorAction Stop
    if ($Task.State -eq 'Running') {
        Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
        Start-Sleep -Seconds 2
    }
    Start-ScheduledTask -TaskName $TaskName
    Add-Content -LiteralPath $LogPath -Value "$(Get-Date -Format o) Restarted worker task after process check."
} catch {
    Add-Content -LiteralPath $LogPath -Value "$(Get-Date -Format o) Worker restart failed: $($_.Exception.Message)"
}
