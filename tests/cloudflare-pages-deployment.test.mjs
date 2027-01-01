import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const headersPath = path.join(root, 'public/_headers')
const headers = fs.readFileSync(headersPath, 'utf8')
const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8')
const envExample = fs.readFileSync(path.join(root, '.env.example'), 'utf8')

test('Cloudflare Pages receives the public browser security headers from Vite public assets', () => {
  for (const header of [
    'X-Content-Type-Options: nosniff',
    'Referrer-Policy: strict-origin-when-cross-origin',
    'X-Frame-Options: DENY',
    'Strict-Transport-Security:',
    'Permissions-Policy:',
    'Content-Security-Policy-Report-Only:'
  ]) assert.ok(headers.includes(header), `missing ${header}`)
  assert.doesNotMatch(headers, /^\s*Content-Security-Policy:/m)
})

test('fingerprinted assets are immutable while newsroom and staff routes are never shared-cached', () => {
  assert.match(headers, /\/assets\/\*[\s\S]*?Cache-Control: public, max-age=31536000, immutable/)
  for (const route of ['/admin', '/admin/*', '/staff/accept', '/staff/*']) {
    const escaped = route.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const section = headers.split(new RegExp(`(?=^${escaped}$)`, 'm')).slice(1).join('')
    assert.ok(section.includes('Cache-Control: no-store, max-age=0, must-revalidate'), `${route} must not be cached`)
    assert.ok(section.includes('X-Robots-Tag: noindex, nofollow, noarchive'), `${route} must not be indexed`)
  }
})

test('Cloudflare release instructions name the actual Pages build settings and canonical origin', () => {
  assert.match(readme, /Cloudflare Pages production settings/)
  assert.match(readme, /Build command: `npm run build`/)
  assert.match(readme, /Build output directory: `dist`/)
  assert.match(readme, /https:\/\/the-prime-media\.pages\.dev/)
  assert.match(readme, /public\/_headers/)
})

test('release environment template contains only public browser config and required publisher fields', () => {
  assert.match(envExample, /VITE_SUPABASE_URL=/)
  assert.match(envExample, /VITE_SUPABASE_PUBLISHABLE_KEY=/)
  assert.match(envExample, /VITE_PUBLIC_SITE_URL=https:\/\/the-prime-media\.pages\.dev/)
  assert.match(envExample, /VITE_PUBLIC_COMPANY_NAME=/)
  assert.match(envExample, /VITE_PUBLIC_CONTACT_EMAIL=/)
  assert.match(envExample, /VITE_PUBLIC_HEADQUARTERS=/)
  assert.doesNotMatch(envExample, /^(?:VITE_)?(?:SUPABASE_SERVICE_ROLE_KEY|NEWSROOM_CRON_SECRET|PRIME_MEDIA_BRIDGE_SECRET|TAVILY_API_KEY|GEMINI_API_KEY)=/im)
})
