import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { getPublicArticleSummary } from '../src/lib/publicArticleSummary.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const app = fs.readFileSync(path.join(root, 'src/App.jsx'), 'utf8')
const css = fs.readFileSync(path.join(root, 'src/styles/primeMediaHomepage15.css'), 'utf8')

test('test articles do not repeat boilerplate summaries on public cards', () => {
  assert.equal(getPublicArticleSummary({ summary: 'Website testing feature — not current news.' }, true), '')
})

test('genuine editorial summaries remain visible and are trimmed', () => {
  assert.equal(getPublicArticleSummary({ summary: '  Verified report summary.  ' }, false), 'Verified report summary.')
})

test('missing, blank or malformed summaries safely return an empty string', () => {
  assert.equal(getPublicArticleSummary(null, false), '')
  assert.equal(getPublicArticleSummary({ summary: '  ' }, false), '')
  assert.equal(getPublicArticleSummary({ summary: 42 }, false), '')
})

test('the shared summary component is wired into homepage and recommendation cards', () => {
  assert.match(app, /import\s+\{\s*getPublicArticleSummary\s*\}\s+from\s+['"]\.\/lib\/publicArticleSummary\.mjs['"]?/)
  assert.match(app, /function PublicArticleSummary\(/)
  assert.ok((app.match(/<PublicArticleSummary\s+article=/g) || []).length >= 5)
})

test('test articles retain explicit public disclosure on cards and article pages', () => {
  assert.match(app, /isWebsiteTestArticle\(featured\)[\s\S]{0,120}test-content-label/)
  assert.match(app, /isWebsiteTestArticle\(a\)[\s\S]{0,100}test-content-label/)
  assert.match(app, /WEBSITE TEST CONTENT · NOT A CURRENT NEWS REPORT/)
})

test('test article boilerplate summary is suppressed in the article header', () => {
  assert.match(app, /!isWebsiteTestArticle\(selected\)\s*&&\s*selected\.summary\s*&&\s*!summaryRepeatsBody/)
})

test('test-content disclosure has readable contrast and is not hidden', () => {
  assert.match(css, /\.site \.test-content-label\s*\{[^}]*background:\s*#fff7d9/i)
  assert.match(css, /color:\s*#59450b/i)
  assert.doesNotMatch(css, /\.test-content-label\s*\{[^}]*display:\s*none/i)
})

test('this update does not introduce database, auth, credential or publication mutations', () => {
  assert.doesNotMatch(fs.readFileSync(path.join(root, 'src/lib/publicArticleSummary.mjs'), 'utf8'), /service_role|SUPABASE_SERVICE_ROLE_KEY|createClient\(|\.from\(['"]articles/)
})
