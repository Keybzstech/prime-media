$ErrorActionPreference = 'Stop'
$InstallDir = Join-Path $env:LOCALAPPDATA 'PrimeMedia\LocalAI'
$ConfigPath = Join-Path $InstallDir 'worker.json'
$CredentialPath = Join-Path $InstallDir 'worker-credential.xml'
Write-Host 'PRIME MEDIA LOCAL WORKER PREFLIGHT' -ForegroundColor Cyan
if (-not (Test-Path $ConfigPath)) { throw 'Worker config not found. Install the local worker first.' }
if (-not (Test-Path $CredentialPath)) { throw 'Worker credential not found. Register this laptop first.' }
if (-not (Get-Command ollama -ErrorAction SilentlyContinue)) { throw 'Ollama CLI not found.' }
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw 'Node.js not found.' }
$Config = Get-Content $ConfigPath -Raw | ConvertFrom-Json
$Tags = Invoke-RestMethod -Uri "$($Config.ollama_url)/api/tags" -TimeoutSec 10
$Model = [string]$Config.model
if (-not ($Tags.models | Where-Object { $_.name -eq $Model -or $_.name.StartsWith(`${Model}:`) })) { throw "Model $Model not installed." }
$Credential = Import-Clixml $CredentialPath
$Token = $Credential.GetNetworkCredential().Password
$Health = Invoke-RestMethod -Uri $Config.bridge_url -Method Post -Headers @{ Authorization="Bearer $Token" } -ContentType 'application/json' -Body '{"action":"health"}' -TimeoutSec 20
if (-not $Health.success) { throw 'Bridge health check failed.' }
Write-Host "PASS: Ollama model $Model available" -ForegroundColor Green
Write-Host "PASS: Registered worker $($Health.worker_id) authenticated" -ForegroundColor Green
Write-Host 'No job was claimed or modified by this preflight.' -ForegroundColor Green
