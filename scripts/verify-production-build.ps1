$ErrorActionPreference = 'Stop'

$Project = $PSScriptRoot | Split-Path -Parent
$EnvFile = Join-Path $Project '.env.local'
Write-Host 'PRIME MEDIA — STRICT PRODUCTION BUILD AND SEO PREFLIGHT' -ForegroundColor Cyan

if (!(Test-Path (Join-Path $Project 'package.json'))) { throw 'Run this script from the repository scripts folder.' }
if (!(Test-Path $EnvFile)) { throw '.env.local is missing. Configure private local build settings first.' }

$Values = @{}
foreach ($Line in Get-Content -LiteralPath $EnvFile) {
  if ($Line -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$') {
    $Values[$Matches[1]] = $Matches[2].Trim().Trim('"').Trim("'")
  }
}

$SupabaseUrl = $Values['VITE_SUPABASE_URL']
$PublishableKey = $Values['VITE_SUPABASE_PUBLISHABLE_KEY']
if (!$PublishableKey) { $PublishableKey = $Values['VITE_SUPABASE_ANON_KEY'] }
$SiteUrl = $Values['SITE_URL']
if (!$SupabaseUrl -or !$PublishableKey -or !$SiteUrl) {
  throw 'VITE_SUPABASE_URL, a public client key and SITE_URL are required. Values are never displayed.'
}

try {
  $SupabaseUri = [uri]$SupabaseUrl
  $SiteUri = [uri]$SiteUrl
} catch {
  throw 'Supabase URL or public site URL is invalid.'
}
if ($SupabaseUri.Scheme -ne 'https' -or !$SupabaseUri.Host.EndsWith('.supabase.co')) {
  throw 'VITE_SUPABASE_URL must be the HTTPS URL of the configured Supabase project.'
}
if (!$SiteUri.IsAbsoluteUri -or $SiteUri.Scheme -ne 'https' -or $SiteUri.UserInfo) {
  throw 'SITE_URL must be an absolute HTTPS public website URL without embedded credentials.'
}

$Names = @(
  'VITE_SUPABASE_URL','VITE_SUPABASE_PUBLISHABLE_KEY','VITE_SUPABASE_ANON_KEY','SITE_URL',
  'VITE_PUBLIC_BYLINE','VITE_PUBLIC_PUBLISHER_NAME','VITE_PUBLIC_COMPANY_NAME',
  'VITE_PUBLIC_CONTACT_EMAIL','VITE_PUBLIC_CONTACT_PHONE','VITE_PUBLIC_HEADQUARTERS',
  'REQUIRE_PUBLIC_CONTACT','REQUIRE_ARTICLE_PRERENDER'
)
$Previous = @{}
foreach ($Name in $Names) { $Previous[$Name] = [Environment]::GetEnvironmentVariable($Name, 'Process') }

Push-Location $Project
try {
  $env:VITE_SUPABASE_URL = $SupabaseUrl
  if ($Values['VITE_SUPABASE_PUBLISHABLE_KEY']) { $env:VITE_SUPABASE_PUBLISHABLE_KEY = $Values['VITE_SUPABASE_PUBLISHABLE_KEY'] }
  else { Remove-Item Env:VITE_SUPABASE_PUBLISHABLE_KEY -ErrorAction SilentlyContinue }
  if ($Values['VITE_SUPABASE_ANON_KEY']) { $env:VITE_SUPABASE_ANON_KEY = $Values['VITE_SUPABASE_ANON_KEY'] }
  else { Remove-Item Env:VITE_SUPABASE_ANON_KEY -ErrorAction SilentlyContinue }
  $env:SITE_URL = $SiteUrl
  foreach ($Name in $Names) {
    if ($Name -in @('VITE_SUPABASE_URL','VITE_SUPABASE_PUBLISHABLE_KEY','VITE_SUPABASE_ANON_KEY','SITE_URL','REQUIRE_ARTICLE_PRERENDER')) { continue }
    if ($Values.ContainsKey($Name)) { [Environment]::SetEnvironmentVariable($Name, $Values[$Name], 'Process') }
    else { Remove-Item "Env:$Name" -ErrorAction SilentlyContinue }
  }
  $env:REQUIRE_ARTICLE_PRERENDER = 'true'
  Write-Host 'Running full audit, tests, production build and strict article prerender...' -ForegroundColor Cyan
  npm run check
  if ($LASTEXITCODE -ne 0) { throw 'Audit, tests or strict production build failed. Do not deploy.' }

  $MainPath = Join-Path $Project 'dist\sitemap.xml'
  $NewsPath = Join-Path $Project 'dist\news-sitemap.xml'
  $NewsDir = Join-Path $Project 'dist\news'
  if (!(Test-Path $MainPath) -or !(Test-Path $NewsPath) -or !(Test-Path $NewsDir)) {
    throw 'Generated sitemap or article output is missing.'
  }
  [xml]$Main = [System.IO.File]::ReadAllText($MainPath)
  [xml]$News = [System.IO.File]::ReadAllText($NewsPath)
  $UrlCount = $Main.SelectNodes("//*[local-name()='url']").Count
  $NewsCount = $News.SelectNodes("//*[local-name()='news']").Count
  $ArticlePages = @(Get-ChildItem $NewsDir -Recurse -Filter 'index.html' -ErrorAction Stop).Count
  if ($UrlCount -lt 1 -or $ArticlePages -lt 1) { throw 'Main sitemap or static article page verification failed.' }
  Write-Host "Main sitemap URLs: $UrlCount" -ForegroundColor Green
  Write-Host "Recent Google News entries: $NewsCount" -ForegroundColor Green
  Write-Host "Static article pages: $ArticlePages" -ForegroundColor Green
  Write-Host 'A zero Google News count is valid when no article falls inside the 48-hour window.'
  Write-Host 'STRICT PRODUCTION BUILD AND SEO PREFLIGHT PASSED.' -ForegroundColor Green
}
finally {
  Pop-Location
  foreach ($Name in $Names) {
    if ($null -eq $Previous[$Name]) { Remove-Item "Env:$Name" -ErrorAction SilentlyContinue }
    else { [Environment]::SetEnvironmentVariable($Name, $Previous[$Name], 'Process') }
  }
}
