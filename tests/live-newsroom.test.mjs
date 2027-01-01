import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import {
  FOLLOWED_LIVE_COVERAGE_KEY,
  readFollowedLiveCoverage,
  toggleFollowedLiveCoverage,
  selectActiveLiveCoverage
} from '../src/lib/liveCoverage.mjs'

class MemoryStorage {
  constructor() { this.values = new Map() }
  getItem(key) { return this.values.has(key) ? this.values.get(key) : null }
  setItem(key, value) { this.values.set(key, String(value)) }
}

const read = path => readFile(new URL(path, import.meta.url), 'utf8')

test('only newsroom-marked live articles appear in Live Now', () => {
  const articles = [
    { id: 'breaking', is_live: false, breaking: true },
    { id: 'live-a', is_live: true, dateModified: '2026-12-26T10:00:00Z' },
    { id: 'live-b', is_live: true, dateModified: '2026-12-26T12:00:00Z' }
  ]
  assert.deepEqual(selectActiveLiveCoverage(articles).map(item => item.id), ['live-b', 'live-a'])
})

test('active live coverage is sorted by latest newsroom modification', () => {
  const articles = [
    { id: 'old', is_live: true, dateModified: '2026-12-20T08:00:00Z' },
    { id: 'new', is_live: true, dateModified: '2026-12-27T08:00:00Z' },
    { id: 'middle', is_live: true, dateModified: '2026-12-24T08:00:00Z' }
  ]
  assert.deepEqual(selectActiveLiveCoverage(articles, 2).map(item => item.id), ['new', 'middle'])
})

test('live coverage selection handles empty and malformed input safely', () => {
  assert.deepEqual(selectActiveLiveCoverage(null), [])
  assert.deepEqual(selectActiveLiveCoverage([{ id: 'x', is_live: false }]), [])
})

test('reader can follow and unfollow live coverage with local persistence', () => {
  const storage = new MemoryStorage()
  let followed = toggleFollowedLiveCoverage(storage, 'live-1', [])
  assert.deepEqual(followed, ['live-1'])
  assert.deepEqual(readFollowedLiveCoverage(storage), ['live-1'])
  followed = toggleFollowedLiveCoverage(storage, 'live-1', followed)
  assert.deepEqual(followed, [])
  assert.deepEqual(readFollowedLiveCoverage(storage), [])
  assert.ok(storage.values.has(FOLLOWED_LIVE_COVERAGE_KEY))
})

test('live follow preferences are unique and bounded', () => {
  const storage = new MemoryStorage()
  storage.setItem(FOLLOWED_LIVE_COVERAGE_KEY, JSON.stringify(['a', 'a', '', ...Array.from({ length: 55 }, (_, i) => `id-${i}`)]))
  const result = readFollowedLiveCoverage(storage)
  assert.equal(result.length, 50)
  assert.equal(new Set(result).size, 50)
  assert.ok(!result.includes(''))
})

test('public article fetch includes the newsroom live status and maps it to boolean', async () => {
  const data = await read('../src/data/articles.js')
  assert.match(data, /featured,breaking,is_live,tags/)
  assert.match(data, /is_live: row\.is_live === true/)
})

test('homepage live panel provides watch-and-read actions and a follow control', async () => {
  const app = await read('../src/App.jsx')
  assert.match(app, /function LiveCoveragePanel/)
  assert.match(app, /Live Now/)
  assert.match(app, /Watch and read coverage/)
  assert.match(app, /\+ Follow coverage/)
  assert.match(app, /join the moderated discussion/)
})

test('live video is embedded only from the already validated article video URL without autoplay', async () => {
  const app = await read('../src/App.jsx')
  assert.match(app, /src=\{lead\.video\}/)
  assert.match(app, /sandbox="allow-scripts allow-same-origin allow-presentation"/)
  assert.match(app, /allowFullScreen/)
  assert.doesNotMatch(app.slice(app.indexOf('function LiveCoveragePanel'), app.indexOf('function HomepageCategorySection')), /autoplay/)
})

test('live coverage uses the existing newsroom is_live flag and local following state', async () => {
  const app = await read('../src/App.jsx')
  assert.match(app, /selectActiveLiveCoverage\(articles, 5\)/)
  assert.match(app, /readFollowedLiveCoverage\(getReaderPreferenceStorage\(\)\)/)
  assert.match(app, /toggleFollowedLiveCoverage\(getReaderPreferenceStorage\(\), articleId, current\)/)
  assert.match(app, /selected\.is_live && <span className="article-live-coverage-badge"/)
})

test('live newsroom panel has responsive layouts and reduced-motion support', async () => {
  const css = await read('../src/styles/primeMediaLiveNewsroom.css')
  assert.match(css, /prime-live-player/)
  assert.match(css, /prime-live-more/)
  assert.match(css, /@media \(max-width: 620px\)/)
  assert.match(css, /prefers-reduced-motion/)
})
