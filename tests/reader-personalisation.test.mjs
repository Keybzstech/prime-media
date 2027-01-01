import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import {
  READER_PREFERENCES_KEY,
  RECENTLY_READ_KEY,
  normalizeFollowedCategories,
  readFollowedCategories,
  toggleFollowedCategory,
  readRecentlyReadIds,
  rememberRecentlyReadId,
  clearRecentlyReadIds,
  selectFollowedStories,
  selectRecentlyReadArticles
} from '../src/lib/readerPersonalisation.mjs'

class MemoryStorage {
  constructor() { this.values = new Map() }
  getItem(key) { return this.values.has(key) ? this.values.get(key) : null }
  setItem(key, value) { this.values.set(key, String(value)) }
  removeItem(key) { this.values.delete(key) }
}

const read = path => readFile(new URL(path, import.meta.url), 'utf8')

test('followed sections are deduplicated and limited to real available categories', () => {
  assert.deepEqual(
    normalizeFollowedCategories(['Politics', 'Sports', 'Politics', 'Fake'], ['Politics', 'Sports']),
    ['Politics', 'Sports']
  )
})

test('reader can follow and unfollow sections with preferences persisted locally', () => {
  const storage = new MemoryStorage()
  const categories = ['Politics', 'Sports']
  let followed = toggleFollowedCategory(storage, 'Politics', [], categories)
  assert.deepEqual(followed, ['Politics'])
  assert.deepEqual(readFollowedCategories(storage, categories), ['Politics'])
  followed = toggleFollowedCategory(storage, 'Politics', followed, categories)
  assert.deepEqual(followed, [])
  assert.deepEqual(readFollowedCategories(storage, categories), [])
  assert.ok(storage.values.has(READER_PREFERENCES_KEY))
})

test('unknown sections cannot be stored as followed topics', () => {
  const storage = new MemoryStorage()
  const result = toggleFollowedCategory(storage, 'Unpublished Desk', [], ['Politics'])
  assert.deepEqual(result, [])
  assert.deepEqual(readFollowedCategories(storage, ['Politics']), [])
})

test('recently read list puts newest first, removes duplicates and is capped', () => {
  const storage = new MemoryStorage()
  for (let i = 1; i <= 10; i++) rememberRecentlyReadId(storage, `story-${i}`, 8)
  rememberRecentlyReadId(storage, 'story-7', 8)
  assert.deepEqual(readRecentlyReadIds(storage, 8), ['story-7', 'story-10', 'story-9', 'story-8', 'story-6', 'story-5', 'story-4', 'story-3'])
  assert.ok(storage.values.has(RECENTLY_READ_KEY))
})

test('recent reading history can be cleared from local storage', () => {
  const storage = new MemoryStorage()
  rememberRecentlyReadId(storage, 'story-1')
  assert.deepEqual(clearRecentlyReadIds(storage), [])
  assert.deepEqual(readRecentlyReadIds(storage), [])
})

test('followed story selection returns only followed desks and excludes current article', () => {
  const articles = [
    { id: '1', category: 'Politics' },
    { id: '2', category: 'Sports' },
    { id: '3', category: 'Technology' }
  ]
  assert.deepEqual(
    selectFollowedStories(articles, ['Politics', 'Sports'], '1', 4).map(item => item.id),
    ['2']
  )
})

test('recent stories are restored in reading order and exclude missing/current records', () => {
  const articles = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]
  assert.deepEqual(
    selectRecentlyReadArticles(articles, ['c', 'missing', 'b', 'a'], 'c', 4).map(item => item.id),
    ['b', 'a']
  )
})

test('reader personalisation UI exposes follow controls and local privacy note', async () => {
  const app = await read('../src/App.jsx')
  assert.match(app, /Make your news feed yours/)
  assert.match(app, /Your choices stay on this device/)
  assert.match(app, /aria-pressed=\{isFollowing\}/)
  assert.match(app, /Stories from your followed desks/)
})

test('reader history is recorded when a published article is opened and can be cleared', async () => {
  const app = await read('../src/App.jsx')
  assert.match(app, /rememberRecentlyReadId\(getReaderPreferenceStorage\(\), selectedId\)/)
  assert.match(app, /Pick up where you left off/)
  assert.match(app, /Clear history/)
  assert.match(app, /clearRecentlyReadIds\(getReaderPreferenceStorage\(\)\)/)
})

test('personalisation is shown only on the unfiltered homepage and styles remain responsive', async () => {
  const app = await read('../src/App.jsx')
  assert.match(app, /isHomepage && !search && \([\s\S]*?<ReaderPersonalisationPanel/)
  const css = await read('../src/styles/primeMediaReaderPersonalisation.css')
  assert.match(css, /reader-follow-topics/)
  assert.match(css, /reader-personalised-grid/)
  assert.match(css, /reader-recent-list/)
  assert.match(css, /@media \(max-width: 760px\)/)
})
