import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

test('strict production verification requires HTTPS public config and strict prerender', async () => {
  const script = await readFile(new URL('../scripts/verify-production-build.ps1', import.meta.url), 'utf8')
  assert.match(script, /VITE_SUPABASE_URL, a public client key and SITE_URL are required/)
  assert.match(script, /SupabaseUri\.Scheme -ne 'https'/)
  assert.match(script, /SiteUri\.Scheme -ne 'https'/)
  assert.match(script, /REQUIRE_ARTICLE_PRERENDER = 'true'/)
  assert.match(script, /sitemap\.xml/)
  assert.match(script, /news-sitemap\.xml/)
  assert.match(script, /Static article pages/)
  assert.match(script, /Credential values are not displayed|Values are never displayed/)
})

test('strict production verification restores process-only environment overrides', async () => {
  const script = await readFile(new URL('../scripts/verify-production-build.ps1', import.meta.url), 'utf8')
  assert.match(script, /\$Previous\[\$Name\] = \[Environment\]::GetEnvironmentVariable\(\$Name, 'Process'\)/)
  assert.match(script, /finally\s*\{[\s\S]*?\[Environment\]::SetEnvironmentVariable\(\$Name, \$Previous\[\$Name\], 'Process'\)/)
  assert.doesNotMatch(script, /supabase\s+db\s+push|functions\s+deploy|secrets\s+set/i)
})
