import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const read = path => readFile(new URL(path, import.meta.url), 'utf8')

test('administrator receives the Website settings navigation item and only admins can open Settings', async () => {
  const dashboard = await read('../src/admin/AdminDashboard.jsx')
  assert.match(dashboard, /\['settings', 'Website settings'/)
  assert.match(dashboard, /\(!\['users', 'settings', 'automation', 'comments', 'ads', 'newsletter', 'revenue'\]\.includes\(id\) \|\| isAdmin\)/)
  assert.match(dashboard, /view === 'settings' && isAdmin/)
})

test('admin Settings includes Breaking News, Header and Footer, and Staff Permissions controls', async () => {
  const dashboard = await read('../src/admin/AdminDashboard.jsx')
  assert.match(dashboard, /key: 'animation', title: 'Breaking News'/)
  assert.match(dashboard, /key: 'navigation', title: 'Header & Footer'/)
  assert.match(dashboard, /key: 'staff', title: 'Staff Permissions'/)
  assert.match(dashboard, /Administrator settings access/)
  assert.match(dashboard, /<PublicSiteNavigationSettings isAdmin=\{isAdmin\}/)
  assert.match(dashboard, /<StaffPermissions currentUserId=\{session\.user\.id\} canManage=\{isAdmin\} isAdmin=\{isAdmin\}/)
})

test('Breaking News settings load and save paths fail closed for non-admin roles', async () => {
  const dashboard = await read('../src/admin/AdminDashboard.jsx')
  assert.match(dashboard, /role !== 'admin' \|\| view !== 'settings'/)
  assert.match(dashboard, /if \(role !== 'admin' \|\| !session\?\.user\?\.id\) return/)
})

test('tracked migration creates and seeds the Breaking News settings row used by the dashboard', async () => {
  const sql = await read('../supabase/migrations/20261227000100_prime_media_admin_settings_access.sql')
  assert.match(sql, /create table if not exists public\.newsroom_breaking_animation_settings/i)
  for (const column of ['animation_enabled', 'animation_style', 'animation_speed', 'ticker_enabled', 'sparks_enabled', 'sound_enabled', 'updated_at']) {
    assert.match(sql, new RegExp(`\\b${column}\\b`, 'i'))
  }
  assert.match(sql, /insert into public\.newsroom_breaking_animation_settings[\s\S]*?values \(1, true, 'pulse', 5, true, true, false\)[\s\S]*?on conflict \(id\) do nothing/i)
})

test('Breaking News settings are publicly readable but updates are restricted to active admins', async () => {
  const sql = await read('../supabase/migrations/20261227000100_prime_media_admin_settings_access.sql')
  assert.match(sql, /enable row level security/i)
  assert.match(sql, /grant select \([\s\S]*?\) on table public\.newsroom_breaking_animation_settings to anon, authenticated/i)
  assert.match(sql, /grant update \([\s\S]*?\) on table public\.newsroom_breaking_animation_settings to authenticated/i)
  assert.match(sql, /for select to anon, authenticated\s+using \(true\)/i)
  assert.match(sql, /for update to authenticated\s+using \(coalesce\(public\.prime_newsroom_is_admin\(\), false\)\)\s+with check \(coalesce\(public\.prime_newsroom_is_admin\(\), false\)\)/i)
  assert.doesNotMatch(sql, /grant .*update.* to anon/i)
})

test('Breaking News settings validate animation options and record administrator changes', async () => {
  const sql = await read('../supabase/migrations/20261227000100_prime_media_admin_settings_access.sql')
  assert.match(sql, /animation_style in \('pulse', 'flash', 'glow', 'none'\)/i)
  assert.match(sql, /animation_speed between 1 and 10/i)
  assert.match(sql, /newsroom_breaking_animation_settings_singleton_check/i)
  assert.match(sql, /new\.updated_at := pg_catalog\.now\(\)/i)
  assert.match(sql, /new\.updated_by := auth\.uid\(\)/i)
})

test('admin Settings navigation and content are not exposed to writer/editor/subadmin roles', async () => {
  const dashboard = await read('../src/admin/AdminDashboard.jsx')
  assert.match(dashboard, /\(!\['users', 'settings', 'automation', 'comments', 'ads', 'newsletter', 'revenue'\]\.includes\(id\) \|\| isAdmin\)/)
  assert.match(dashboard, /view === 'settings' && isAdmin/)
  const navigationSettings = await read('../src/admin/PublicSiteNavigationSettings.jsx')
  assert.match(navigationSettings, /if \(!isAdmin\) return null/)
})
