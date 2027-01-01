import test from 'node:test'
import assert from 'node:assert/strict'
import { PREVIEW_FEATURE_ARTICLES, getPreviewFeatureBySlug } from '../src/data/previewFeatureArticles.mjs'
import { readSavedIds, toggleSavedId, READING_LIST_KEY } from '../src/lib/readingList.mjs'

function memoryStorage() {
  const values = new Map()
  return {
    getItem: key => values.has(key) ? values.get(key) : null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: key => values.delete(key)
  }
}

test('publication preview contains exactly ten original feature drafts', () => {
  assert.equal(PREVIEW_FEATURE_ARTICLES.length, 10)
  assert.equal(new Set(PREVIEW_FEATURE_ARTICLES.map(item => item.slug)).size, 10)
  assert.ok(PREVIEW_FEATURE_ARTICLES.every(item => item.previewOnly === true && item.status === 'draft'))
})

test('every preview feature has editorial structure and enough copy to exercise article layout', () => {
  for (const article of PREVIEW_FEATURE_ARTICLES) {
    assert.ok(article.title.length >= 35, `${article.slug}: title`)
    assert.ok(article.summary.length >= 60, `${article.slug}: summary`)
    assert.ok(article.author, `${article.slug}: byline`)
    assert.ok(article.category, `${article.slug}: category`)
    assert.ok(article.tags.length >= 2, `${article.slug}: tags`)
    assert.ok(article.paragraphs.length >= 4, `${article.slug}: paragraphs`)
    const words = article.paragraphs.join(' ').trim().split(/\s+/).length
    assert.ok(words >= 100, `${article.slug}: only ${words} words`)
  }
})

test('preview lookup is exact and unknown slugs do not resolve', () => {
  assert.equal(getPreviewFeatureBySlug('community-libraries-learning-hubs')?.id, 'preview-feature-01')
  assert.equal(getPreviewFeatureBySlug('not-a-real-preview'), null)
})

test('reading-list helper adds, reads and removes a saved article without database access', () => {
  const storage = memoryStorage()
  assert.deepEqual(readSavedIds(storage), [])
  assert.equal(toggleSavedId('article-1', storage), true)
  assert.deepEqual(readSavedIds(storage), ['article-1'])
  assert.equal(toggleSavedId('article-1', storage), false)
  assert.deepEqual(readSavedIds(storage), [])
  assert.equal(storage.getItem(READING_LIST_KEY), '[]')
})

test('reading-list helper deduplicates and limits stored ids', () => {
  const storage = memoryStorage()
  storage.setItem(READING_LIST_KEY, JSON.stringify(['a', 'a', 4, 'b']))
  assert.deepEqual(readSavedIds(storage), ['a', 'b'])
  for (let i = 0; i < 110; i += 1) toggleSavedId(`id-${i}`, storage)
  assert.equal(readSavedIds(storage).length, 100)
})
