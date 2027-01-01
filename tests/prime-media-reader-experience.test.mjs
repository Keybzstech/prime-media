import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const app = await readFile(new URL('../src/App.jsx', import.meta.url), 'utf8')
const polish = await readFile(new URL('../src/styles/primeMediaPolish.css', import.meta.url), 'utf8')
const homepage = await readFile(new URL('../src/styles/primeMediaHomepage13.css', import.meta.url), 'utf8')

test('article pages expose an accessible reading progress indicator', () => {
  assert.match(app, /function ArticleReadingProgress\(\{ articleId \}\)/)
  assert.match(app, /role="progressbar"/)
  assert.match(app, /aria-valuenow=\{progress\}/)
  assert.match(app, /<ArticleReadingProgress key=\{selected\.id\} articleId=\{selected\.id\} \/>/)
})

test('related stories use reusable image handling and an accessible fallback', () => {
  assert.match(app, /className="related-stories-grid"/)
  assert.match(app, /className="related-story-card"/)
  assert.match(app, /function PublicArticleImage\(/)
  assert.match(app, /fallbackClassName="related-story-placeholder"/)
  assert.match(app, /Photograph unavailable/)
})

test('public sidebar stories include thumbnail imagery and category labels', () => {
  assert.match(app, /className="top-story"/)
  assert.match(app, /className="top-story-copy"/)
  assert.match(app, /fallbackClassName="top-story-placeholder"/)
  assert.match(app, /src=\{a\.image\}/)
})

test('article typography is compact and uses a readable measure', () => {
  assert.match(polish, /\.site \.article-body\s*\{[^}]*max-width:\s*68ch/s)
  assert.match(polish, /font-size:\s*clamp\(16px,\s*1\.12vw,\s*17\.5px\)/)
  assert.match(polish, /line-height:\s*1\.82/)
})

test('homepage and category cards adapt to desktop, tablet and mobile widths', () => {
  assert.match(polish, /\.site \.article-grid\s*\{[^}]*repeat\(2,\s*minmax\(0,\s*1fr\)\)/s)
  assert.match(polish, /@media \(max-width:\s*1120px\)/)
  assert.match(polish, /@media \(max-width:\s*800px\)/)
  assert.match(homepage, /@media \(max-width:\s*820px\)/)
  assert.match(homepage, /@media \(max-width:\s*560px\)/)
})

test('reader additions remain scoped to public pages and preserve reduced-motion preferences', () => {
  assert.match(polish, /\.site \.article-reading-progress/)
  assert.match(polish, /\.site \.related-story-card/)
  assert.match(polish, /\.site \.top-story/)
  assert.match(polish, /prefers-reduced-motion:\s*reduce/)
})
