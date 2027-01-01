$ErrorActionPreference = 'Stop'
$InstallDir = Join-Path $env:LOCALAPPDATA 'PrimeMedia\LocalAI'
$ConfigPath = Join-Path $InstallDir 'worker.json'
if (-not (Test-Path $ConfigPath)) { throw 'Run Install-PrimeMediaLocalQwen.ps1 first.' }

$ExpectedBridge = 'https://lmvvilcrnbjezzltgegz.supabase.co/functions/v1/prime-media-local-ai-bridge'
Write-Host 'Prime Media local AI credential import' -ForegroundColor Cyan
Write-Host 'First sign in to Prime Media as Admin/Subadmin and register this laptop in Newsroom > Prime Bot > Distributed Ollama laptops.' -ForegroundColor Yellow
$CredentialFile = Read-Host 'Path to the downloaded prime-media-worker-credential.json file'
if (-not (Test-Path -LiteralPath $CredentialFile)) { throw 'Credential file not found.' }

$CredentialData = Get-Content -LiteralPath $CredentialFile -Raw | ConvertFrom-Json
foreach ($Name in @('worker_id','worker_token','bridge_url','ollama_url','model','poll_ms')) {
  if (-not $CredentialData.$Name) { throw "Credential file is missing $Name." }
}
if ([string]$CredentialData.worker_token -notmatch '^[A-Za-z0-9_-]{50,100}$') { throw 'Worker credential format is invalid.' }

$BridgeUri = $null
if (-not [Uri]::TryCreate([string]$CredentialData.bridge_url, [UriKind]::Absolute, [ref]$BridgeUri) -or
    $BridgeUri.AbsoluteUri.TrimEnd('/') -ne $ExpectedBridge) {
  throw 'Credential file does not point to the official Prime Media worker bridge.'
}
if ($BridgeUri.Scheme -ne 'https') { throw 'The Prime Media worker bridge must use HTTPS.' }

$OllamaUri = $null
if (-not [Uri]::TryCreate([string]$CredentialData.ollama_url, [UriKind]::Absolute, [ref]$OllamaUri) -or
    -not $OllamaUri.IsLoopback -or $OllamaUri.Port -ne 11434 -or
    $OllamaUri.Scheme -ne 'http') {
  throw 'Ollama must use the local loopback endpoint http://127.0.0.1:11434 or http://localhost:11434.'
}

$WorkerCredential = New-Object System.Management.Automation.PSCredential(
  'PrimeMediaWorker',
  (ConvertTo-SecureString ([string]$CredentialData.worker_token) -AsPlainText -Force)
)
$WorkerCredential | Export-Clixml -LiteralPath (Join-Path $InstallDir 'worker-credential.xml')

$Config = [ordered]@{
  worker_id = [string]$CredentialData.worker_id
  bridge_url = $ExpectedBridge
  ollama_url = $OllamaUri.AbsoluteUri.TrimEnd('/')
  model = [string]$CredentialData.model
  poll_ms = [int]$CredentialData.poll_ms
}
$Config | ConvertTo-Json | Set-Content -LiteralPath $ConfigPath -Encoding UTF8

Write-Host "Laptop credential imported for worker $($Config.worker_id)." -ForegroundColor Green
Write-Host 'Credential protected with Windows DPAPI for this Windows user.' -ForegroundColor Green
$DeleteCopy = Read-Host 'Delete the downloaded credential JSON now? (Y/N)'
if ($DeleteCopy -match '^(?i)y$') {
  Remove-Item -LiteralPath $CredentialFile -Force
  Write-Host 'Downloaded credential copy deleted.' -ForegroundColor Green
}
$TaskInstaller = Join-Path $PSScriptRoot 'Install-PrimeMediaWorkerTask.ps1'
if (Test-Path -LiteralPath $TaskInstaller) {
  & $TaskInstaller
} else {
  Write-Host 'Run Install-PrimeMediaWorkerTask.ps1 to install automatic worker recovery.' -ForegroundColor Yellow
}
Write-Host 'The worker and five-minute watchdog are installed. Keep this Windows user signed in and the PC awake for continuous local drafting.' -ForegroundColor Cyan
