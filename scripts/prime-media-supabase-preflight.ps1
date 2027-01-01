# Read-only Supabase migration preflight for Prime Media.
# This script compares local/remote migration history only. It never applies SQL.
$ErrorActionPreference = 'Stop'
Write-Host "Prime Media Supabase preflight (read-only)" -ForegroundColor Cyan
Write-Host "DO NOT run db push, migration repair, migration up, or db reset from this snapshot." -ForegroundColor Yellow

$expectedProject = [string]$env:SUPABASE_PROJECT_REF
if ([string]::IsNullOrWhiteSpace($expectedProject)) {
    throw "Set SUPABASE_PROJECT_REF to the exact expected project reference before running this preflight."
}

$configCandidates = @(
    (Join-Path (Get-Location) "supabase\config.jsonc"),
    (Join-Path (Get-Location) "supabase\config.json"),
    (Join-Path (Get-Location) ".supabase\config.jsonc"),
    (Join-Path (Get-Location) ".supabase\config.json")
)
$configPath = $configCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $configPath) {
    Write-Host "No JSON/JSONC CLI project config found; the expected project reference will be checked from the environment." -ForegroundColor Yellow
} else {
    $configText = Get-Content -Raw -LiteralPath $configPath
    if ($configText -notmatch [regex]::Escape($expectedProject)) {
        throw "Configured project does not match expected project '$expectedProject'. Refusing to continue."
    }
}

Write-Host "Expected project: $expectedProject"
Write-Host "Running read-only remote migration list..."
supabase migration list --remote
if ($LASTEXITCODE -ne 0) {
    throw "Read-only migration history comparison failed."
}

Write-Host "Preflight complete. No database mutations, function deployments, or project setting changes were performed." -ForegroundColor Green
