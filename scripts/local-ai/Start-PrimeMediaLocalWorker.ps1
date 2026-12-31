$ErrorActionPreference = 'Stop'
$InstallDir = Join-Path $env:LOCALAPPDATA 'PrimeMedia\LocalAI'
$ConfigPath = Join-Path $InstallDir 'worker.json'
$CredentialPath = Join-Path $InstallDir 'worker-credential.xml'
if (-not (Test-Path $ConfigPath) -or -not (Test-Path $CredentialPath)) { throw 'Install and register this laptop first.' }
$Config = Get-Content $ConfigPath -Raw | ConvertFrom-Json
$Credential = Import-Clixml $CredentialPath
$env:PRIME_MEDIA_BRIDGE_URL = $Config.bridge_url
$env:PRIME_MEDIA_WORKER_TOKEN = $Credential.GetNetworkCredential().Password
$env:PRIME_MEDIA_OLLAMA_URL = $Config.ollama_url
$env:PRIME_MEDIA_QWEN_MODEL = $Config.model
$env:PRIME_MEDIA_POLL_MS = [string]$Config.poll_ms
try { Invoke-RestMethod -Uri "$($Config.ollama_url)/api/tags" -TimeoutSec 3 | Out-Null }
catch {
    $Ollama = Get-Command ollama -ErrorAction Stop
    Start-Process -FilePath $Ollama.Source -ArgumentList 'serve' -WindowStyle Hidden
    $Ready = $false
    for ($i = 0; $i -lt 30; $i++) {
        Start-Sleep -Seconds 2
        try { Invoke-RestMethod -Uri "$($Config.ollama_url)/api/tags" -TimeoutSec 3 | Out-Null; $Ready = $true; break } catch {}
    }
    if (-not $Ready) { throw 'Ollama did not start within 60 seconds.' }
}
Write-Host "Starting Prime Media worker $($Config.worker_id) ..." -ForegroundColor Cyan
try { node (Join-Path $InstallDir 'prime-media-local-worker.mjs') }
finally { Remove-Item Env:PRIME_MEDIA_WORKER_TOKEN -ErrorAction SilentlyContinue }
