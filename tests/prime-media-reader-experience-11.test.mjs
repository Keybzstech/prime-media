import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { selectRelatedArticles } from '../src/lib/relatedArticles.mjs'
import { articlePath } from '../src/lib/publicRoutes.mjs'

const published = (id, slug, title, category, date, tags = []) => ({
  id, slug, title, category, date, tags, status: 'published', is_public: true
})

test('article recommendations never repeat stories already shown in the sidebar', () => {
  const current = published('current', 'community-spaces', 'Community spaces', 'News', '2026-12-23', ['community'])
  const sidebar = [
    published('side-1', 'community-gardens', 'Community gardens', 'News', '2026-12-22', ['community']),
    published('side-2', 'library-learning', 'Library learning', 'News', '2026-12-21', ['community']),
  ]
  const rest = [
    published('rest-1', 'business-growth', 'Business growth', 'Business', '2026-12-20'),
    published('rest-2', 'school-reading', 'School reading', 'Education', '2026-12-19'),
    published('rest-3', 'technology-skills', 'Technology skills', 'Technology', '2026-12-18'),
  ]
  const result = selectRelatedArticles([current, ...sidebar, ...rest], current, {
    excludeIds: sidebar.map(item => item.id)
  })
  assert.deepEqual(result.map(item => item.id), ['rest-1', 'rest-2', 'rest-3'])
  assert.equal(result.some(item => sidebar.some(side => side.id === item.id)), false)
})

test('relevant recommendations remain ranked ahead of fallback stories', () => {
  const current = published('current', 'county-schools', 'County schools programme', 'News', '2026-12-23', ['education'])
  const excluded = published('side', 'latest-politics', 'Latest politics', 'Politics', '2026-12-22')
  const relevant = published('relevant', 'school-funding', 'School funding', 'Business', '2026-12-19', ['education'])
  const fallback = published('fallback', 'arts-festival', 'Arts festival', 'Culture', '2026-12-20')
  const result = selectRelatedArticles([current, excluded, fallback, relevant], current, { excludeIds: ['side'] })
  assert.deepEqual(result.map(item => item.id), ['relevant', 'fallback'])
})

test('related recommendations exclude drafts, private stories and duplicate routes', () => {
  const current = published('current', 'county-schools', 'County schools programme', 'News', '2026-12-23', ['education'])
  const rows = [
    current,
    published('a', 'school-funding', 'School funding', 'News', '2026-12-22', ['education']),
    { ...published('b', 'school-funding', 'School funding duplicate', 'News', '2026-12-21', ['education']), id: 'b' },
    { ...published('draft', 'draft-story', 'School draft', 'News', '2026-12-20', ['education']), status: 'draft' },
    { ...published('private', 'private-story', 'Private school report', 'News', '2026-12-19', ['education']), is_public: false },
  ]
  const result = selectRelatedArticles(rows, current, { excludeIds: [] })
  assert.deepEqual(result.map(item => item.id), ['a'])
  assert.equal(new Set(result.map(articlePath)).size, result.length)
})

test('article page places the full-width hero after headline and uses compact share options', () => {
  const app = fs.readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8')
  const heading = app.indexOf('<div className="article-heading-layout">')
  const hero = app.indexOf('<figure className="article-hero-figure">')
  const summary = app.indexOf('className="article-summary"', hero)
  assert.ok(heading >= 0 && hero > heading && summary > hero)
  assert.match(app, /<details className="article-share-menu">/)
  assert.doesNotMatch(app, /href=\{selected\.imageSource\}/)
  assert.match(app, /excludeIds=\{editorialTopStories\.slice\(0, 5\)\.map\(item => item\.id\)\}/)
})

test('reader stylesheet defines desktop and small-screen article layouts', () => {
  const css = fs.readFileSync(new URL('../src/styles/primeMediaReaderExperience11.css', import.meta.url), 'utf8')
  assert.match(css, /\.article-hero-figure/)
  assert.match(css, /grid-template-columns: repeat\(3, minmax\(0, 1fr\)\)/)
  assert.match(css, /@media \(max-width: 600px\)/)
  assert.match(css, /prefers-reduced-motion: reduce/)
})
