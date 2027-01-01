import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const read = path => readFile(new URL(path, import.meta.url), 'utf8')

test('mobile quick navigation exposes working Home, Live, Saved and Search actions', async () => {
  const app = await read('../src/App.jsx')
  assert.match(app, /className="prime-mobile-dock"/)
  assert.match(app, /onClick=\{close\}/)
  assert.match(app, /onClick=\{openSavedStories\}/)
  assert.match(app, /onClick=\{focusPublicSearch\}/)
  assert.match(app, /onClick=\{focusLiveCoverage\}/)
  assert.match(app, /hasActiveLiveCoverage &&/)
})

test('mobile Live action returns from other routes and targets the live coverage section', async () => {
  const app = await read('../src/App.jsx')
  assert.match(app, /function focusLiveCoverage\(\)/)
  assert.match(app, /if \(routeKind !== 'home' \|\| selected \|\| savedOnly \|\| search \|\| authorSlug \|\| category !== 'All News'\)/)
  assert.match(app, /setSearch\(''\)/)
  assert.match(app, /window\.history\.pushState\(\{\}, '', '\/#prime-live-coverage'\)/)
  assert.match(app, /getElementById\('prime-live-coverage'\)/)
  assert.match(app, /id="prime-live-coverage"/)
})

test('mobile Search action focuses the public search input and returns to the homepage when needed', async () => {
  const app = await read('../src/App.jsx')
  assert.match(app, /function focusPublicSearch\(\)/)
  assert.match(app, /getElementById\('prime-public-search'\)/)
  assert.match(app, /input\?\.focus\(\)/)
})

test('mobile saved stories action uses the existing reading-list route and state', async () => {
  const app = await read('../src/App.jsx')
  assert.match(app, /function openSavedStories\(\)/)
  assert.match(app, /setSavedOnly\(true\)/)
  assert.match(app, /window\.history\.pushState\(\{\}, '', '\/reading-list'\)/)
})

test('selecting a mobile category closes both its submenu and the outer sections menu', async () => {
  const app = await read('../src/App.jsx')
  const start = app.indexOf('function selectCategory')
  const end = app.indexOf('function selectTopic', start)
  const handler = app.slice(start, end)
  assert.match(handler, /closest\('details'\)/)
  assert.match(handler, /closest\('\.mobile-sections-menu'\)/)
  assert.match(handler, /mobileMenu\.open = false/)
})

test('desktop category navigation remains hover-first and text-only', async () => {
  const app = await read('../src/App.jsx')
  const css = await read('../src/styles/primeMediaHeaderBehavior.css')
  assert.match(app, /Primary publication categories are hover-first on desktop/)
  assert.match(css, /\.nav-category-menu:hover > \.nav-topic-panel/)
  assert.match(css, /\.nav-category-menu > summary/)
  assert.doesNotMatch(css, /nav-category-menu > summary::after/)
})

test('touch navigation is available through native tap-to-open sections controls', async () => {
  const app = await read('../src/App.jsx')
  const css = await read('../src/styles/primeMediaMobileApp.css')
  assert.match(app, /<details className="mobile-sections-menu">/)
  assert.match(app, /<summary aria-label="Browse news sections">/)
  assert.match(css, /\.mobile-sections-menu\[open\] > summary/)
  assert.match(css, /\.mobile-sections-panel/)
  assert.match(css, /@media \(max-width: 980px\)/)
})

test('mobile app shell provides safe-area-aware bottom navigation and reserves content space', async () => {
  const css = await read('../src/styles/primeMediaMobileApp.css')
  assert.match(css, /env\(safe-area-inset-bottom\)/)
  assert.match(css, /position: fixed/)
  assert.match(css, /padding-bottom: calc\(66px/)
  assert.match(css, /prefers-reduced-motion/)
})

test('mobile article and video reading layouts prevent narrow-screen overflow', async () => {
  const css = await read('../src/styles/primeMediaMobileApp.css')
  assert.match(css, /overflow-wrap: anywhere/)
  assert.match(css, /\.article-reader/)
  assert.match(css, /\.video-frame/)
  assert.match(css, /aspect-ratio: 16 \/ 9/)
})

test('mobile quick navigation is hidden for print', async () => {
  const css = await read('../src/styles/primeMediaMobileApp.css')
  assert.match(css, /@media print/)
  assert.match(css, /prime-mobile-dock \{ display: none !important;/)
})
