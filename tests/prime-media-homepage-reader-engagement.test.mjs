import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const app = fs.readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8')
const css = fs.readFileSync(new URL('../src/styles/primeMediaReaderEngagement.css', import.meta.url), 'utf8')

test('homepage gives readers direct section discovery links', () => {
  assert.match(app, /function HomepageDiscoveryBar/)
  assert.match(app, /aria-label="Explore news sections"/)
  assert.match(app, /EXPLORE THE NEWSROOM/)
  assert.match(app, /homepage-discovery-links/)
})

test('featured story presents an editorial lead, byline, summary, date and reading time', () => {
  assert.match(app, /EDITOR'S LEAD/)
  assert.match(app, /featured-story-footer/)
  assert.match(app, /estimateReadingMinutes\(featured\)/)
  assert.match(app, /Read the full story/)
  assert.match(css, /\.featured-story-copy/ )
  assert.match(css, /\.featured-story-footer/ )
})

test('latest feed and category cards have responsive reader-first layouts', () => {
  assert.match(app, /homepage-latest-heading/)
  assert.match(app, /Fresh reporting, in one place/)
  assert.match(css, /@media \(max-width: 620px\)/)
  assert.match(css, /prefers-reduced-motion: reduce/)
  assert.match(css, /:focus-visible/)
})

test('homepage engagement update does not add backend writes or invented popularity claims', () => {
  assert.doesNotMatch(css, /MOST READ|TRENDING BY VIEWS/i)
  assert.doesNotMatch(app.match(/function HomepageDiscoveryBar[\s\S]*?function HomepageCategorySection/)?.[0] || '', /supabase|\.rpc\(|\.insert\(|\.update\(/i)
})
