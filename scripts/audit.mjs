import fs from 'node:fs'
import path from 'node:path'
import { loadEnv } from 'vite'

const root = process.cwd()
const env = {
  ...loadEnv('production', root, ''),
  ...process.env
}
const errors = []
const warnings = []

function checkFile(relativePath, label = relativePath) {
  if (!fs.existsSync(path.join(root, relativePath))) errors.push(`Missing required file: ${label}`)
  else console.log(`PASS  ${label}`)
}

function isTrue(value) {
  return String(value || '').toLowerCase() === 'true'
}

console.log('\nTHE PRIME MEDIA — project audit\n')
checkFile('index.html', 'Vite HTML entry point')
checkFile('vite.config.js', 'Vite configuration')
checkFile('netlify.toml', 'Netlify configuration')
checkFile('public/_headers', 'Cloudflare Pages security and caching headers')
checkFile('src/lib/publicSitemap.mjs', 'Canonical public sitemap generator')
checkFile('src/main.jsx', 'React application entry point')
checkFile('src/lib/publicSeo.mjs', 'Public SEO helpers')
checkFile('scripts/prerender-articles.mjs', 'Article prerender script')

const supabaseUrl = String(env.VITE_SUPABASE_URL || '').trim()
const publishableKey = String(
  env.VITE_SUPABASE_PUBLISHABLE_KEY || env.VITE_SUPABASE_ANON_KEY || ''
).trim()
const siteUrl = String(env.VITE_PUBLIC_SITE_URL || env.URL || env.DEPLOY_PRIME_URL || '').trim()

if (isTrue(env.REQUIRE_ARTICLE_PRERENDER)) {
  if (!supabaseUrl) errors.push('VITE_SUPABASE_URL is required because REQUIRE_ARTICLE_PRERENDER=true.')
  if (!publishableKey) errors.push('VITE_SUPABASE_PUBLISHABLE_KEY (or VITE_SUPABASE_ANON_KEY) is required because article prerendering is mandatory.')
  if (!siteUrl) errors.push('VITE_PUBLIC_SITE_URL (or Netlify URL) is required for canonical article URLs.')
} else if (!supabaseUrl || !publishableKey) {
  warnings.push('Supabase browser configuration is incomplete; live data and article prerendering will not be available in this environment.')
}

if (isTrue(env.REQUIRE_PUBLIC_CONTACT)) {
  const email = String(env.VITE_PUBLIC_CONTACT_EMAIL || '').trim()
  const company = String(env.VITE_PUBLIC_COMPANY_NAME || '').trim()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    errors.push('Set a valid VITE_PUBLIC_CONTACT_EMAIL; REQUIRE_PUBLIC_CONTACT=true.')
  }
  if (!company) errors.push('Set VITE_PUBLIC_COMPANY_NAME; REQUIRE_PUBLIC_CONTACT=true.')
} else {
  if (!String(env.VITE_PUBLIC_CONTACT_EMAIL || '').trim()) warnings.push('VITE_PUBLIC_CONTACT_EMAIL is not configured.')
  if (!String(env.VITE_PUBLIC_COMPANY_NAME || '').trim()) warnings.push('VITE_PUBLIC_COMPANY_NAME is not configured.')
}

// Never allow service-role or secret keys to be used as browser-exposed values.
for (const [name, value] of Object.entries(env)) {
  if (!/^VITE_/i.test(name)) continue
  if (/SERVICE_ROLE|SECRET|PRIVATE|PASSWORD/i.test(name) || /service_role/i.test(String(value || ''))) {
    errors.push(`${name} looks like a server secret. Remove it from VITE_* variables immediately.`)
  }
}

for (const warning of warnings) console.warn(`WARN  ${warning}`)
for (const error of errors) console.error(`FAIL  ${error}`)

if (errors.length) {
  console.error(`\nAudit failed: ${errors.length} error(s), ${warnings.length} warning(s).`)
  process.exitCode = 1
} else {
  console.log(`\nAudit passed: ${warnings.length} warning(s).`)
}
