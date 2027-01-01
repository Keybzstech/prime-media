import test from 'node:test'
import assert from 'node:assert/strict'
import {
  getPublicArticleCategory,
  getPublicArticleHeadline,
  isWebsiteTestArticle
} from '../src/lib/publicPresentation.mjs'
import { getHomepageFeed } from '../src/lib/homepageEditorial.mjs'

test('test-only headline prefix is removed without hiding its test identity', () => {
  const article = { title: 'Website Test: Public Spaces That Welcome Everyone', tags: ['Website test'] }
  assert.equal(isWebsiteTestArticle(article), true)
  assert.equal(getPublicArticleHeadline(article), 'Public Spaces That Welcome Everyone')
})

test('ordinary published headlines are not rewritten', () => {
  const article = { title: 'Website Test: A real product name', tags: ['Technology'] }
  assert.equal(isWebsiteTestArticle(article), false)
  assert.equal(getPublicArticleHeadline(article), article.title)
})

test('only explicitly labelled test articles receive curated category corrections', () => {
  assert.equal(getPublicArticleCategory({ slug: 'small-business-digital-storefront', category: 'Entertainment', tags: ['Website test'] }), 'Business')
  assert.equal(getPublicArticleCategory({ slug: 'grassroots-sport-community-belonging', category: 'News', tags: ['Website test'] }), 'Sports')
  assert.equal(getPublicArticleCategory({ slug: 'public-spaces-belong-to-everyone', category: 'Entertainment', tags: ['Website test'] }), 'News')
  assert.equal(getPublicArticleCategory({ slug: 'public-spaces-belong-to-everyone', category: 'Entertainment', tags: ['Culture'] }), 'Entertainment')
})

test('homepage lead story is not duplicated in the latest feed', () => {
  const stories = [{ id: 'lead' }, { id: 'a' }, { id: 'b' }]
  assert.deepEqual(getHomepageFeed(stories, stories[0], true).map(item => item.id), ['a', 'b'])
})

test('category pages retain all filtered stories, including their first result', () => {
  const stories = [{ id: 'lead' }, { id: 'a' }]
  assert.deepEqual(getHomepageFeed(stories, stories[0], false), stories)
})

test('feed helper safely handles missing article arrays and missing lead stories', () => {
  assert.deepEqual(getHomepageFeed(null, null, true), [])
  const stories = [{ id: 'a' }]
  assert.deepEqual(getHomepageFeed(stories, null, true), stories)
})
