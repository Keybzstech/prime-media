$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$path = Join-Path $root 'src/admin/PrimeMediaLibrary.jsx'
$source = [System.IO.File]::ReadAllText($path)
$old = '(?<![\w-])required=\{required\}'
$new = '(?<![\w-])aria-required=\{required\}'
if (-not $source.Contains('!form.title.trim()') -or -not $source.Contains('Enter a photograph title.')) {
    throw 'Expected media registration validation guards not found. No changes made.'
}
$oldMatches = [regex]::Matches($source, $old).Count
$newMatches = [regex]::Matches($source, $new).Count
if ($oldMatches -eq 0 -and $newMatches -eq 1) {
    Write-Host 'Manual save fix is already applied.' -ForegroundColor Green
} elseif ($oldMatches -eq 1 -and $newMatches -eq 0) {
    $source = [regex]::Replace($source, $old, 'aria-required={required}')
    [System.IO.File]::WriteAllText($path, $source, [System.Text.UTF8Encoding]::new($false))
    Write-Host 'Manual save fix applied; image registration validation retained.' -ForegroundColor Green
} else {
    throw 'Unexpected media input markup. No changes made.'
}
