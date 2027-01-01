import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import {
  NEWSLETTER_CONSENT_VERSION,
  normalizeNewsletterEmail,
  buildNewsletterStats,
  escapeNewsletterHtml,
  newsletterPlainTextToHtml
} from '../src/lib/newsletter.mjs'

const read = path => readFile(new URL(path, import.meta.url), 'utf8')

test('newsletter email addresses are trimmed, lowercased and validated', () => {
  assert.equal(normalizeNewsletterEmail('  EDITOR@Example.ORG '), 'editor@example.org')
  assert.equal(normalizeNewsletterEmail('bad address'), '')
  assert.equal(normalizeNewsletterEmail('missing-domain@'), '')
  assert.equal(normalizeNewsletterEmail('a'.repeat(250) + '@example.org'), '')
  assert.equal(NEWSLETTER_CONSENT_VERSION, '2026-12-27-v1')
})

test('newsletter audience statistics count only confirmed consented records as active', () => {
  const stats = buildNewsletterStats([
    { status: 'active', newsletter_consent: true, breaking_alerts_consent: true },
    { status: 'active', newsletter_consent: true, breaking_alerts_consent: false },
    { status: 'pending', newsletter_consent: true, breaking_alerts_consent: true },
    { status: 'unsubscribed', newsletter_consent: false, breaking_alerts_consent: false }
  ])
  assert.deepEqual(stats, { total: 4, active: 2, pending: 1, unsubscribed: 1, breakingAlerts: 1 })
})

test('newsletter HTML output escapes unsafe markup and attributes', () => {
  assert.equal(escapeNewsletterHtml('<script>"&</script>'), '&lt;script&gt;&quot;&amp;&lt;/script&gt;')
  const html = newsletterPlainTextToHtml(`First <script>alert(1)</script>
line

Second & safe`)
  assert.match(html, /&lt;script&gt;/)
  assert.doesNotMatch(html, /<script>/)
  assert.match(html, /First .*<br>line/)
})

test('public footer provides separate explicit newsletter and breaking-alert consent controls', async () => {
  const signup = await read('../src/components/NewsletterSignup.jsx')
  const footer = await read('../src/components/PrimeMediaFooter.jsx')
  assert.match(signup, /newsletter_consent: newsletterConsent/)
  assert.match(signup, /breaking_alerts_consent: breakingConsent/)
  assert.match(signup, /required/)
  assert.match(signup, /functions\.invoke\('newsletter-subscribe'/)
  assert.match(footer, /<NewsletterSignup \/>/)
})

test('public confirmation and unsubscribe routes are handled by the application', async () => {
  const app = await read('../src/App.jsx')
  const action = await read('../src/components/NewsletterActionPage.jsx')
  assert.match(app, /normalizedPath === '\/newsletter\/confirm'/)
  assert.match(app, /normalizedPath === '\/newsletter\/unsubscribe'/)
  assert.match(action, /action, token, id/)
  assert.match(action, /functions\.invoke\('newsletter-subscribe'/)
  assert.match(action, /preference: params\.get\('preference'\)/)
})

test('privacy page explains email use, consent, retention and unsubscribe rights', async () => {
  const info = await read('../src/components/PublicInfoPage.jsx')
  assert.match(info, /privacy: \{/)
  assert.match(info, /affirmative consent/)
  assert.match(info, /unsubscribe/)
  assert.match(info, /restricted suppression list/)
})

test('newsletter management is exposed only to administrators in the newsroom', async () => {
  const admin = await read('../src/admin/AdminDashboard.jsx')
  const manager = await read('../src/admin/NewsletterManager.jsx')
  assert.match(admin, /\['newsletter', 'Newsletter & audience'/)
  assert.match(admin, /\(!\['users', 'settings', 'automation', 'comments', 'ads', 'newsletter', 'revenue'\]\.includes\(id\) \|\| isAdmin\)/)
  assert.match(admin, /view === 'newsletter' && isAdmin/)
  assert.match(manager, /from\('newsletter_subscribers'\)/)
  assert.match(manager, /from\('newsletter_campaigns'\)/)
  assert.match(manager, /downloadCsv/)
  assert.match(manager, /Readers who opted into breaking-news alerts/)
  assert.match(manager, /campaign\.audience === 'breaking'/)
})

test('newsletter database stores consent and protects subscriber data with admin-only RLS', async () => {
  const sql = await read('../supabase/migrations/20261227000200_prime_media_newsletter_audience.sql')
  assert.match(sql, /create table if not exists public\.newsletter_subscribers/)
  assert.match(sql, /newsletter_consent boolean not null default false/)
  assert.match(sql, /breaking_alerts_consent boolean not null default false/)
  assert.match(sql, /confirmation_token_hash/)
  assert.match(sql, /audience text not null default 'newsletter'/)
  assert.match(sql, /newsletter_campaigns_audience_check/)
  assert.match(sql, /enable row level security/)
  assert.match(sql, /newsletter_subscribers_admin_read/)
  assert.match(sql, /prime_newsroom_is_admin\(\)/)
  assert.match(sql, /revoke all on table public\.newsletter_subscribers from public, anon, authenticated/)
  assert.doesNotMatch(sql, /create policy[^;]+to anon/is)
})

test('public signup function uses double opt-in, rate limiting and signed unsubscribe tokens', async () => {
  const fn = await read('../supabase/functions/newsletter-subscribe/index.ts')
  assert.match(fn, /newsletter_consent !== true/)
  assert.match(fn, /newsletter_signup_attempts/)
  assert.match(fn, />= 5/)
  assert.match(fn, /confirmation_expires_at/)
  assert.match(fn, /NEWSLETTER_UNSUBSCRIBE_SECRET/)
  assert.match(fn, /HMAC/)
  assert.match(fn, /status: stillSubscribed \? 'active' : 'unsubscribed'/)
  assert.match(fn, /preference === 'newsletter'/)
  assert.match(fn, /preference === 'breaking'/)
  assert.match(fn, /stillSubscribed/)
  assert.match(fn, /RESEND_API_KEY/)
})

test('campaign delivery verifies active admin and only targets confirmed newsletter consent', async () => {
  const fn = await read('../supabase/functions/newsletter-send/index.ts')
  assert.match(fn, /auth\.getUser\(\)/)
  assert.match(fn, /profile\?\.role !== 'admin'/)
  assert.match(fn, /campaign\.status !== 'draft'/)
  assert.match(fn, /recipientTotal \|\| 0\) > 1000/)
  assert.match(fn, /\.eq\('status', 'active'\)/)
  assert.match(fn, /consentColumn = campaign\.audience === 'breaking' \? 'breaking_alerts_consent' : 'newsletter_consent'/)
  assert.match(fn, /\.eq\(consentColumn, true\)/)
  assert.match(fn, /newsletter\/unsubscribe\?id=[\s\S]*?preference=\$\{campaign\.audience\}/)
  assert.match(fn, /api\.resend\.com\/emails\/batch/)
  assert.match(fn, /Access-Control-Allow-Methods/)
  assert.match(fn, /request\.method === 'OPTIONS'/)
  assert.match(fn, /status: 'sent'/)
})

test('newsletter signup and admin UI keep provider secrets out of browser code', async () => {
  const signup = await read('../src/components/NewsletterSignup.jsx')
  const manager = await read('../src/admin/NewsletterManager.jsx')
  assert.doesNotMatch(signup, /RESEND_API_KEY|SUPABASE_SERVICE_ROLE_KEY/)
  assert.doesNotMatch(manager, /RESEND_API_KEY\s*=/)
  assert.match(manager, /Never add these secrets to VITE_/)
})
