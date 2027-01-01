$ErrorActionPreference = 'Stop'
$Model = if ($env:PRIME_MEDIA_QWEN_MODEL) { $env:PRIME_MEDIA_QWEN_MODEL } else { 'qwen2.5:3b' }
$InstallDir = Join-Path $env:LOCALAPPDATA 'PrimeMedia\LocalAI'
New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null

Write-Host '=== PRIME MEDIA FREE LOCAL QWEN INSTALLER ===' -ForegroundColor Cyan
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    if (-not (Get-Command winget -ErrorAction SilentlyContinue)) { throw 'Install free Node.js 20 LTS and rerun this installer.' }
    Write-Host 'Installing free Node.js LTS...' -ForegroundColor Yellow
    winget install --id OpenJS.NodeJS.LTS --exact --accept-package-agreements --accept-source-agreements
    if ($LASTEXITCODE -ne 0) { throw 'Node.js installation failed.' }
    $env:Path = [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')
}
$NodeCommand = Get-Command node -ErrorAction SilentlyContinue
if (-not $NodeCommand) { throw 'Node.js was installed. Close and reopen PowerShell, then rerun this installer.' }
$NodeVersion = (& $NodeCommand.Source --version).Trim().TrimStart('v').Split('.')[0]
if ([int]$NodeVersion -lt 20) { throw 'Node.js 20 or later is required.' }
if (-not (Get-Command ollama -ErrorAction SilentlyContinue)) {
    if (Get-Command winget -ErrorAction SilentlyContinue) {
        Write-Host 'Installing Ollama with Windows Package Manager...' -ForegroundColor Yellow
        winget install --id Ollama.Ollama --exact --accept-package-agreements --accept-source-agreements
        if ($LASTEXITCODE -ne 0) { throw 'Ollama installation failed. Install from https://ollama.com/download and rerun.' }
        $env:Path = [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')
    } else { throw 'Ollama is not installed and winget is unavailable. Install free Ollama from https://ollama.com/download.' }
}
$OllamaCommand = Get-Command ollama -ErrorAction SilentlyContinue
if (-not $OllamaCommand) { throw 'Ollama was installed. Close and reopen PowerShell, then rerun this installer.' }
$Source = Join-Path $PSScriptRoot 'prime-media-local-worker.mjs'
$StartSource = Join-Path $PSScriptRoot 'Start-PrimeMediaLocalWorker.ps1'
$WatchdogSource = Join-Path $PSScriptRoot 'Watch-PrimeMediaLocalWorker.ps1'
if (-not (Test-Path $Source)) { throw "Worker source missing: $Source" }
if (-not (Test-Path $StartSource)) { throw "Worker startup script missing: $StartSource" }
if (-not (Test-Path $WatchdogSource)) { throw "Worker watchdog script missing: $WatchdogSource" }
Copy-Item $Source (Join-Path $InstallDir 'prime-media-local-worker.mjs') -Force
Copy-Item $StartSource (Join-Path $InstallDir 'Start-PrimeMediaLocalWorker.ps1') -Force
Copy-Item $WatchdogSource (Join-Path $InstallDir 'Watch-PrimeMediaLocalWorker.ps1') -Force
$Config = [ordered]@{
    bridge_url = 'https://lmvvilcrnbjezzltgegz.supabase.co/functions/v1/prime-media-local-ai-bridge'
    ollama_url = 'http://127.0.0.1:11434'
    model = $Model
    poll_ms = 4000
}
$Config | ConvertTo-Json | Set-Content (Join-Path $InstallDir 'worker.json') -Encoding UTF8
Write-Host "Pulling free local model $Model ..." -ForegroundColor Yellow
& $OllamaCommand.Source pull $Model
if ($LASTEXITCODE -ne 0) { throw "Could not download $Model. Check internet access and available disk space." }
Write-Host "Installed worker and model in $InstallDir" -ForegroundColor Green
Write-Host 'Next: sign in to Prime Media as Admin/Subadmin, register this laptop in Newsroom > Prime Bot > Distributed Ollama laptops, then run Register-PrimeMediaLocalWorker.ps1 to import the downloaded credential.' -ForegroundColor Cyan
