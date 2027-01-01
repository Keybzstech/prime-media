import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import {
  DEFAULT_PUBLIC_SITE_NAVIGATION,
  normalizePublicSiteNavigation,
  publicTopicHref,
  safePublicHref,
  validatePublicSiteNavigation
} from '../src/lib/publicSiteNavigation.mjs'

const read = path => readFile(new URL(path, import.meta.url), 'utf8')

test('default footer is a four-column public publication layout', () => {
  assert.equal(DEFAULT_PUBLIC_SITE_NAVIGATION.footerColumns.length, 4)
  assert.deepEqual(DEFAULT_PUBLIC_SITE_NAVIGATION.footerColumns.map(column => column.id), ['about', 'social', 'explore', 'sections'])
  assert.equal(DEFAULT_PUBLIC_SITE_NAVIGATION.footerColumns[3].kind, 'topics')
})

test('default geography topics include the requested regions and subtopics', () => {
  const config = normalizePublicSiteNavigation(DEFAULT_PUBLIC_SITE_NAVIGATION)
  const world = config.topics.find(topic => topic.label === 'World')
  assert.ok(world)
  assert.deepEqual(world.children.map(child => child.label), ['United States', 'Asia', 'Canada', 'Europe', 'Middle East'])
  assert.ok(config.topics.find(topic => topic.label === 'Africa')?.children.some(child => child.label === 'Kenya'))
})

test('public URLs reject script, protocol-relative and insecure external destinations', () => {
  assert.equal(safePublicHref('javascript:alert(1)'), '')
  assert.equal(safePublicHref('//example.com'), '')
  assert.equal(safePublicHref('http://example.com'), '')
  assert.equal(safePublicHref('https://example.com'), 'https://example.com')
  assert.equal(safePublicHref('/contact/'), '/contact/')
  assert.equal(safePublicHref('/contact/', { social: true }), '')
})

test('normalization strips unknown and non-public configuration fields', () => {
  const config = normalizePublicSiteNavigation({
    ...DEFAULT_PUBLIC_SITE_NAVIGATION,
    administratorEmail: 'private@example.test',
    serviceRoleKey: 'do-not-expose',
    footerColumns: DEFAULT_PUBLIC_SITE_NAVIGATION.footerColumns
  })
  assert.equal('administratorEmail' in config, false)
  assert.equal('serviceRoleKey' in config, false)
  assert.deepEqual(Object.keys(config).sort(), ['brandName', 'copyrightText', 'footerColumns', 'headerBehavior', 'legalLinks', 'tagline', 'topics', 'version'].sort())
})

test('topic destinations use the existing public search route', () => {
  assert.equal(publicTopicHref('United States'), '/?q=United%20States')
})

test('enabled links with unsafe destinations are rejected before saving', () => {
  const config = structuredClone(DEFAULT_PUBLIC_SITE_NAVIGATION)
  config.footerColumns[0].items[0].url = 'javascript:alert(1)'
  assert.ok(validatePublicSiteNavigation(config).some(message => message.includes('valid public URL')))
})

test('public footer reads only the public config and never queries admin records', async () => {
  const source = await read('../src/components/PrimeMediaFooter.jsx')
  assert.match(source, /from\('prime_public_site_navigation'\)/)
  assert.match(source, /select\('config'\)/)
  assert.doesNotMatch(source, /profiles|auth\.users|service_role|newsroom_staff/)
})

test('public info pages and homepage share the same footer component', async () => {
  const app = await read('../src/App.jsx')
  const info = await read('../src/components/PublicInfoPage.jsx')
  assert.match(app, /<PrimeMediaFooter\s*\/>/)
  assert.match(info, /<PrimeMediaFooter\s*\/>/)
})

test('navigation settings are mounted only in the admin-only settings view', async () => {
  const dashboard = await read('../src/admin/AdminDashboard.jsx')
  assert.match(dashboard, /view === 'settings' && isAdmin/)
  assert.match(dashboard, /settingsTab === 'navigation'/)
  assert.match(dashboard, /<PublicSiteNavigationSettings isAdmin=\{isAdmin\}/)
})

test('migration grants public read only and protects writes with active administrator check', async () => {
  const sql = await read('../supabase/migrations/20261224044545_prime_public_site_navigation.sql')
  assert.match(sql, /enable row level security/i)
  assert.match(sql, /grant select \(id, config\).*to anon, authenticated/i)
  assert.match(sql, /grant update \(config\).*to authenticated/i)
  assert.match(sql, /to anon, authenticated\s+using \(true\)/i)
  assert.match(sql, /prime_newsroom_is_admin\(\)/i)
  assert.match(sql, /alter publication supabase_realtime add table/i)
  assert.doesNotMatch(sql, /grant .* to anon[^;]*update/i)
})
