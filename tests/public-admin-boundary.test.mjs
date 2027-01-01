import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const root = process.cwd()
const read = file => fs.readFileSync(path.join(root, file), 'utf8')

test('browser Supabase client accepts only publishable or legacy anon credentials', () => {
  const config = read('src/lib/supabaseConfig.mjs')
  assert.match(config, /VITE_SUPABASE_PUBLISHABLE_KEY/)
  assert.match(config, /VITE_SUPABASE_ANON_KEY/)
  assert.doesNotMatch(config, /SERVICE_ROLE|SECRET_KEY|SUPABASE_DB_URL/i)

  const client = read('src/supabaseClient.js')
  assert.match(client, /resolveSupabaseConfig\(import\.meta\.env\)/)
  assert.doesNotMatch(client, /SERVICE_ROLE|SECRET_KEY|SUPABASE_DB_URL/i)
})

test('public article feed uses a reader-facing column allowlist and publication filters', () => {
  const data = read('src/data/articles.js')
  assert.match(data, /\.select\('id,title,slug,category,summary,author_name,/)
  assert.doesNotMatch(data, /\.from\('articles'\)\s*\.select\('\*'\)/)
  assert.match(data, /\.eq\('status',\s*'published'\)/)
  assert.match(data, /\.eq\('is_public',\s*true\)/)
  assert.match(data, /\.select\('body'\)/)
})

test('admin dashboard remains lazy-routed and protected by session plus staff role verification', () => {
  const app = read('src/App.jsx')
  const admin = read('src/admin/AdminDashboard.jsx')
  assert.match(app, /lazy\(\(\) => import\('\.\/admin\/AdminDashboard\.jsx'\)\)/)
  assert.match(app, /normalizedPath === '\/admin' \|\| normalizedPath\.startsWith\('\/admin\/'\)/)
  assert.match(admin, /supabase\.auth\.getSession\(\)/)
  assert.match(admin, /\.from\('profiles'\)\s*\.select\('role'\)/)
  assert.match(admin, /\['admin', 'subadmin', 'editor', 'writer'\]\.includes\(data\.role\)/)
  assert.match(admin, /if \(!\['admin', 'subadmin', 'editor', 'writer'\]\.includes\(role\)\)/)
})

test('sensitive dashboard data loaders are gated to administrators', () => {
  const admin = read('src/admin/AdminDashboard.jsx')
  assert.match(admin, /if \(isAdmin\)\s*\{\s*tasks\.push\(\['comments', loadComments\]\)\s*tasks\.push\(\['staff profiles', loadProfiles\]\)/)
  assert.match(admin, /tasks\.push\(\['readership analytics', loadAnalytics\]\)/)
  assert.match(admin, /tasks\.push\(\['article performance'/)
  assert.match(admin, /view === 'settings' && isAdmin/)
})

test('Netlify disables shared caching for newsroom and staff entry points', () => {
  const netlify = read('netlify.toml')
  assert.match(netlify, /for = "\/admin"/)
  assert.match(netlify, /for = "\/admin\/\*"/)
  assert.match(netlify, /for = "\/staff\/accept"/)
  assert.match(netlify, /Cache-Control = "no-store, max-age=0, must-revalidate"/)
  assert.match(netlify, /X-Robots-Tag = "noindex, nofollow, noarchive"/)
})

test('shared Prime Media brand tokens are available to the public and admin shells', () => {
  const app = read('src/App.jsx')
  const tokens = read('src/styles/primeMediaDesignTokens.css')
  const adminStyles = read('src/admin/PrimeAdminDesign.css')
  assert.match(app, /primeMediaDesignTokens\.css/)
  assert.match(tokens, /--pm-brand-navy:\s*#071a2d/)
  assert.match(tokens, /--pm-brand-red:\s*#d51f2a/)
  assert.match(adminStyles, /--ad-purple:var\(--pm-brand-red\)/)
})
