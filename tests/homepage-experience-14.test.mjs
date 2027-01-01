import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { selectHomepageOverflowStories } from '../src/lib/homepageOverflow.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const app = fs.readFileSync(path.join(root, 'src/App.jsx'), 'utf8')
const css = fs.readFileSync(path.join(root, 'src/styles/primeMediaHomepage14.css'), 'utf8')

test('overflow stories exclude every story already allocated to a homepage slot', () => {
  const articles = [
    { id: 'lead' }, { id: 'latest' }, { id: 'extra-1' }, { id: 'extra-2' }
  ]
  const result = selectHomepageOverflowStories(articles, ['lead', 'latest'])
  assert.deepEqual(result.map(article => article.id), ['extra-1', 'extra-2'])
})

test('overflow selector deduplicates IDs and ignores malformed records', () => {
  const articles = [
    { id: 1, title: 'First' },
    { id: '1', title: 'Duplicate' },
    { id: 2, title: 'Second' },
    { id: '', title: 'Missing' },
    null,
    { title: 'No ID' }
  ]
  const result = selectHomepageOverflowStories(articles, [])
  assert.deepEqual(result.map(article => article.title), ['First', 'Second'])
})

test('overflow selector tolerates missing inputs', () => {
  assert.deepEqual(selectHomepageOverflowStories(null, null), [])
  assert.deepEqual(selectHomepageOverflowStories([{ id: 1 }], [1]), [])
})

test('homepage has an accessible native mobile sections disclosure', () => {
  assert.match(app, /className="mobile-sections-menu"/)
  assert.match(app, /aria-label="Browse news sections"/)
  assert.match(app, /mobile-sections-panel/)
  assert.match(app, /menu\.open = false/)
})

test('homepage exposes all canonical categories in the sidebar directory', () => {
  assert.match(app, /className="sidebar-section-directory"/)
  assert.match(app, /CATEGORIES\.filter\(item => item !== 'All News'\)/)
  assert.match(app, /className="sidebar-section-links"/)
})

test('homepage overflow pagination is progressive and uses only unallocated stories', () => {
  assert.match(app, /selectHomepageOverflowStories\(articles, homepagePlan\.allocatedIds\)/)
  assert.match(app, /homepageOverflowStories\.slice\(0, homepageOverflowLimit\)/)
  assert.match(app, /Math\.min\(limit \+ 6, homepageOverflowStories\.length\)/)
  assert.match(app, /Load more stories/)
})

test('public homepage no longer presents an ingestion-style Refresh news button', () => {
  assert.match(app, /!isHomepage && <button className="refresh-button" onClick=\{refresh\}>Refresh published news<\/button>/)
  assert.doesNotMatch(app, /<button className="refresh-button" onClick=\{refresh\}>Refresh news<\/button>/)
})

test('mobile menu and content grids have responsive layouts without forced horizontal overflow', () => {
  assert.match(css, /@media \(max-width: 760px\)/)
  assert.match(css, /mobile-sections-panel/)
  assert.match(css, /grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/)
  assert.match(css, /@media \(max-width: 560px\)/)
  assert.match(css, /grid-template-columns: 112px minmax\(0, 1fr\)/)
  assert.match(css, /prefers-reduced-motion: reduce/)
})

test('missing images retain a visible, accessible placeholder treatment', () => {
  assert.match(css, /Photograph unavailable|image-placeholder/)
  assert.match(css, /repeating-linear-gradient/)
  assert.match(css, /border: 1px dashed/)
})
