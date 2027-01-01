import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { buildReaderTrendData, buildMostDiscussedData } from '../src/lib/readerTrends.mjs'

const read = path => readFile(new URL(path, import.meta.url), 'utf8')

const articles = [
  { id: 'story-a', title: 'Story A', datePublished: '2026-12-20T08:00:00Z' },
  { id: 'story-b', title: 'Story B', datePublished: '2026-12-22T08:00:00Z' },
  { id: 'story-c', title: 'Story C', datePublished: '2026-12-21T08:00:00Z' },
  { id: 'story-d', title: 'Story D', datePublished: '2026-12-23T08:00:00Z' }
]

test('trending stories rank by actual likes plus approved comments', () => {
  const likes = [
    { article_id: 'story-a' }, { article_id: 'story-a' },
    { article_id: 'story-b' },
    { article_id: 'story-c' }, { article_id: 'story-c' }, { article_id: 'story-c' }
  ]
  const comments = [
    { article_id: 'story-a' },
    { article_id: 'story-b' }, { article_id: 'story-b' }
  ]
  const result = buildReaderTrendData(articles, likes, comments)
  assert.deepEqual(result.map(item => item.article.id), ['story-b', 'story-a', 'story-c'])
  assert.deepEqual(result.map(item => [item.likeCount, item.commentCount, item.engagementCount]), [
    [1, 2, 3], [2, 1, 3], [3, 0, 3]
  ])
})

test('stories with no verified engagement are not presented as trending', () => {
  const result = buildReaderTrendData(articles, [], [])
  assert.deepEqual(result, [])
})

test('trending results respect the requested display limit', () => {
  const likes = articles.map(article => ({ article_id: article.id }))
  assert.equal(buildReaderTrendData(articles, likes, [], 2).length, 2)
})

test('most discussed ranking uses approved comment rows only and counts per story', () => {
  const approved = [
    { article_id: 'story-b' }, { article_id: 'story-b' }, { article_id: 'story-b' },
    { article_id: 'story-a' }, { article_id: 'story-a' }
  ]
  const result = buildMostDiscussedData(articles, approved)
  assert.deepEqual(result.map(item => item.article.id), ['story-b', 'story-a'])
  assert.deepEqual(result.map(item => item.commentCount), [3, 2])
})

test('ranking ignores malformed engagement rows and unknown article IDs', () => {
  const likes = [{}, { article_id: '' }, { article_id: 'unknown' }, { article_id: 'story-c' }]
  const comments = [null, { article_id: 'story-c' }]
  const result = buildReaderTrendData(articles, likes, comments)
  assert.deepEqual(result.map(item => item.article.id), ['story-c'])
  assert.equal(result[0].engagementCount, 2)
})

test('equal engagement is ordered by comment count then publication recency', () => {
  const comments = [{ article_id: 'story-a' }, { article_id: 'story-b' }]
  const likes = [{ article_id: 'story-a' }, { article_id: 'story-b' }]
  const result = buildReaderTrendData(articles, likes, comments)
  assert.deepEqual(result.map(item => item.article.id), ['story-b', 'story-a'])
})

test('homepage trend queries use public article IDs and approved comments only', async () => {
  const app = await read('../src/App.jsx')
  assert.match(app, /readEngagementRows\('article_likes'\)/)
  assert.match(app, /readEngagementRows\('article_comments', true\)/)
  assert.match(app, /\.select\('article_id'\)/)
  assert.match(app, /request = request\.eq\('status', 'approved'\)/)
})

test('homepage labels its ranking source and separates most discussed stories', async () => {
  const app = await read('../src/App.jsx')
  assert.match(app, /Trending with readers/)
  assert.match(app, /Ranked using recorded likes and newsroom-approved comments/)
  assert.match(app, /Most discussed/)
  assert.match(app, /approved \{item\.commentCount/)
})

test('trending panel is responsive and does not use fabricated placeholder metrics', async () => {
  const app = await read('../src/App.jsx')
  assert.match(app, /buildReaderTrendData\(articles, likes, approvedComments, 5\)/)
  assert.match(app, /buildMostDiscussedData\(articles, approvedComments, 5\)/)
  const css = await read('../src/styles/primeMediaReaderTrends.css')
  assert.match(css, /reader-trending-layout/)
  assert.match(css, /reader-most-discussed/)
  assert.match(css, /@media \(max-width: 760px\)/)
})
