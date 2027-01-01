import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const read = path => readFile(new URL(path, import.meta.url), 'utf8')

test('HTML shell has valid line breaks, Prime Media metadata and discovery links', async () => {
  const html = await read('../index.html')
  assert.match(html, /<html lang="en-KE">/)
  assert.match(html, /name="viewport"/)
  assert.match(html, /THE PRIME MEDIA \| Independent news/)
  assert.match(html, /rel="manifest" href="\/site\.webmanifest"/)
  assert.match(html, /type="application\/rss\+xml"/)
  assert.doesNotMatch(html, /\\\\n\s*<link/)
})

test('public article title uses one semantic headline and editorial byline metadata', async () => {
  const app = await read('../src/App.jsx')
  assert.match(app, /<h1>\{getPublicArticleHeadline\(selected\)\}<\/h1>/)
  assert.match(app, /article-author-link/)
  assert.match(app, /formatPublishedDate\(selected\.datePublished \|\| selected\.date\)/)
})

test('newsroom editor preserves bold, italic, underline and semantic heading controls', async () => {
  const editor = await read('../src/components/RichTextEditor.jsx')
  assert.match(editor, /\['Bold', 'B'/)
  assert.match(editor, /toggleBold\(\)/)
  assert.match(editor, /toggleItalic\(\)/)
  assert.match(editor, /toggleUnderline\(\)/)
  assert.match(editor, /toggleHeading\(\{ level: 2 \}\)/)
  assert.match(editor, /aria-pressed=\{active\}/)
})

test('public article body sanitizes rich text before rendering and keeps editorial formatting', async () => {
  const app = await read('../src/App.jsx')
  const css = await read('../src/styles/primeMediaArticleExperience.css')
  assert.match(app, /DOMPurify\.sanitize\(rawBody\)/)
  assert.match(app, /dangerouslySetInnerHTML=\{\{ __html: block\.html \}\}/)
  assert.match(css, /\.article-reader \.article-body :is\(strong, b\)/)
  assert.match(css, /font-weight: 800/)
})

test('public engagement uses the current comments and likes tables, not legacy tables', async () => {
  const app = await read('../src/App.jsx')
  assert.match(app, /from\('article_comments'\)/)
  assert.match(app, /from\('article_likes'\)/)
  assert.doesNotMatch(app, /from\('comments'\)/)
  assert.doesNotMatch(app, /from\('article_reactions'\)/)
})

test('admin workspaces retain role-based access and staff permission boundaries', async () => {
  const admin = await read('../src/admin/AdminDashboard.jsx')
  assert.match(admin, /const isAdmin = role === 'admin'/)
  assert.match(admin, /canManageStaffPermissions/)
  assert.match(admin, /view === 'revenue' && isAdmin/)
  assert.match(admin, /view === 'settings' && isAdmin/)
})

test('Admin and rich-text editor use the canonical red brand instead of a separate purple accent', async () => {
  const adminCss = await read('../src/admin/AdminDashboard.css')
  const editorCss = await read('../src/components/RichTextEditor.css')
  assert.match(adminCss, /--ad-purple:var\(--pm-brand-red/)
  assert.match(adminCss, /--ad-purple-dark:var\(--pm-brand-red-dark/)
  for (const css of [adminCss, editorCss]) {
    assert.doesNotMatch(css, /#(?:6952e8|5540d0|8875ed|8774ec|eae6ff)\b/i)
  }
})

test('browser Supabase client accepts only public publishable or anon credentials', async () => {
  const client = await read('../src/supabaseClient.js')
  const config = await read('../src/lib/supabaseConfig.mjs')
  assert.match(client, /createClient\(config\.url, config\.key/)
  assert.match(config, /VITE_SUPABASE_PUBLISHABLE_KEY/)
  assert.match(config, /VITE_SUPABASE_ANON_KEY/)
  assert.doesNotMatch(client + config, /SERVICE_ROLE|SECRET_KEY/i)
})

test('homepage leads with the featured headline before discovery and reader widgets', async () => {
  const app = await read('../src/App.jsx')
  const hero = app.indexOf('<section className="featured-story"')
  const discovery = app.indexOf('<HomepageDiscoveryBar')
  const latest = app.indexOf('<div className="homepage-latest-heading">')
  const latestCards = app.indexOf('<div className="article-grid">')
  const personalisation = app.indexOf('<ReaderPersonalisationPanel')
  const trending = app.indexOf('<ReaderTrendingPanel')
  assert.ok(hero >= 0 && discovery > hero && latest > discovery)
  assert.ok(latestCards > latest && personalisation > latestCards && trending > personalisation)
})

test('breaking-news animation styles are maintained in a dedicated stylesheet', async () => {
  const app = await read('../src/App.jsx')
  const css = await read('../src/styles/primeMediaBreakingNews.css')
  assert.match(app, /import '\.\/styles\/primeMediaBreakingNews\.css'/)
  assert.doesNotMatch(app, /<style>\{`/)
  assert.match(css, /\.prime-breaking-alert/)
  assert.match(css, /@keyframes prime-alert-scroll/)
  assert.match(css, /prefers-reduced-motion: reduce/)
})

test('advertising campaign workspace is Admin-only in navigation and render gate', async () => {
  const admin = await read('../src/admin/AdminDashboard.jsx')
  assert.match(admin, /!\['users', 'settings', 'automation', 'comments', 'ads', 'newsletter', 'revenue'\]\.includes\(id\) \|\| isAdmin/)
  assert.match(admin, /view === 'ads' && isAdmin/)
})

test('comment moderation is Admin-only in navigation, data loading and rendering to match live RLS', async () => {
  const admin = await read('../src/admin/AdminDashboard.jsx')
  const audit = await read('../docs/SUPABASE-LIVE-AUDIT-AND-REPAIR-PLAN.md')
  assert.match(admin, /!\['users', 'settings', 'automation', 'comments', 'ads', 'newsletter', 'revenue'\]\.includes\(id\) \|\| isAdmin/)
  assert.match(admin, /if \(isAdmin\) \{\s*tasks\.push\(\['comments', loadComments\]\)/)
  assert.match(admin, /view === 'comments' && isAdmin/)
  assert.match(admin, /Comment moderation is restricted to Admin accounts by the current Supabase row-level security policies/)
  assert.match(audit, /Admins view all comments/)
  assert.match(audit, /is_news_admin\(\)/)
})

test('Supabase preflight only compares migration history and explicitly blocks mutations', async () => {
  const script = await read('../scripts/prime-media-supabase-preflight.ps1')
  assert.match(script, /supabase migration list --remote/)
  assert.match(script, /config\.jsonc/)
  assert.match(script, /config\.json/)
  assert.match(script, /DO NOT run db push/)
  assert.match(script, /does not match expected project/)
  assert.doesNotMatch(script, /^\s*npx supabase (?:db push|migration repair|db reset)/m)
})

test('unreferenced legacy modules are preserved outside the active source tree', async () => {
  const liveWireSources = await read('../legacy/admin/LiveNewsWireSources.jsx')
  const launchStyles = await read('../legacy/styles/primeMediaLaunch.css')
  const restHeaders = await read('../legacy/lib/supabaseRestHeaders.mjs')
  const app = await read('../src/App.jsx')
  const dashboard = await read('../src/admin/AdminDashboard.jsx')
  assert.match(liveWireSources, /public_wire_enabled/)
  assert.match(launchStyles, /\.public-launch/)
  assert.match(restHeaders, /apikey|authorization/i)
  assert.doesNotMatch(app + dashboard, /LiveNewsWireSources|primeMediaLaunch\.css|supabaseRestHeaders/)
})
