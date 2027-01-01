import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  DEFAULT_READER_FONT_SIZE,
  MIN_READER_FONT_SIZE,
  MAX_READER_FONT_SIZE,
  normalizeReaderFontSize,
  createArticleHeadingId
} from '../src/lib/articleReaderPreferences.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const app = fs.readFileSync(path.join(root, 'src/App.jsx'), 'utf8')
const css = fs.readFileSync(path.join(root, 'src/styles/primeMediaReaderExperience12.css'), 'utf8')

test('reader text-size preference has a sensible default and bounded accessible range', () => {
  assert.equal(DEFAULT_READER_FONT_SIZE, 18)
  assert.equal(normalizeReaderFontSize(null), 18)
  assert.equal(normalizeReaderFontSize(''), 18)
  assert.equal(normalizeReaderFontSize('not-a-number'), 18)
  assert.equal(normalizeReaderFontSize(10), MIN_READER_FONT_SIZE)
  assert.equal(normalizeReaderFontSize(99), MAX_READER_FONT_SIZE)
  assert.equal(normalizeReaderFontSize(18.6), 19)
})

test('reader text-size controls persist a local preference and expose accessible labels', () => {
  assert.match(app, /prime-media-reader-font-size/)
  assert.match(app, /aria-label="Decrease article text size"/)
  assert.match(app, /aria-label="Increase article text size"/)
  assert.match(app, /aria-live="polite" aria-label="Current article text size"/)
  assert.match(app, /onClick=\{\(\) => window\.print\(\)\}/)
})

test('article headings receive stable unique fragment IDs and a contents index', () => {
  assert.match(app, /createArticleHeadingId\(heading\.textContent, headingIndex\+\+\)/)
  assert.match(app, /querySelectorAll\('h2\[id\], h3\[id\]'\)/)
  assert.match(app, /function ArticleTableOfContents/)
  assert.match(app, /href=\{`#\$\{heading\.id\}`\}/)
  assert.match(app, /id="article-body-content" tabIndex=\{-1\}/)
})

test('heading IDs are safe, readable, and collision handling remains in the renderer', () => {
  assert.equal(createArticleHeadingId('Kenya: A New Chapter for Africa'), 'article-section-kenya-a-new-chapter-for-africa')
  assert.equal(createArticleHeadingId('Café & Culture'), 'article-section-cafe-and-culture')
  assert.equal(createArticleHeadingId('!!!', 2), 'article-section-3')
  assert.equal(createArticleHeadingId('A'.repeat(100)).length, 'article-section-'.length + 72)
  assert.match(app, /while \(usedHeadingIds\.has\(id\)\) id = `\$\{baseId\}-\$\{suffix\+\+\}`/)
})

test('print stylesheet preserves the article and removes reader chrome, ads, and engagement controls', () => {
  assert.match(css, /@media print/)
  assert.match(css, /\.site \.article-reader \{/)
  assert.match(css, /\.site \.news-advertisement/)
  assert.match(css, /\.site \.reader-engagement/)
  assert.match(css, /font-size: 11pt !important/)
  assert.match(css, /break-inside: avoid/)
})

test('small screens and reduced-motion preferences are respected', () => {
  assert.match(css, /@media \(max-width: 620px\)/)
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/)
  assert.match(css, /focus-visible/)
})
