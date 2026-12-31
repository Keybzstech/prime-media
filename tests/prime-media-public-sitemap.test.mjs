import test from 'node:test'
import assert from 'node:assert/strict'
import { buildPublicSitemap } from '../src/lib/publicSitemap.mjs'
import { buildPublicSeo } from '../src/lib/publicSeo.mjs'
import { articlePath } from '../src/lib/publicRoutes.mjs'

test('public sitemap uses the canonical origin and only valid article routes', () => {
  const xml = buildPublicSitemap([
    { slug: 'kenya-budget-2026', published_at: '2026-12-28T10:00:00Z' },
    { id: 'story&analysis', updated_at: '2026-12-29T12:30:00Z' },
    { slug: '../private' },
    { slug: '' },
  ], 'https://the-prime-media.pages.dev/path-ignored')

  assert.match(xml, /<loc>https:\/\/the-prime-media\.pages\.dev\/<\/loc>/)
  assert.match(xml, /<loc>https:\/\/the-prime-media\.pages\.dev\/news\/kenya-budget-2026\/<\/loc>/)
  assert.match(xml, /<lastmod>2026-12-28T10:00:00\.000Z<\/lastmod>/)
  assert.match(xml, /story%26analysis\//)
  assert.doesNotMatch(xml, /private/)
})

test('public sitemap remains valid when no articles are published', () => {
  const xml = buildPublicSitemap([], 'https://the-prime-media.pages.dev')
  assert.match(xml, /<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/)
  assert.match(xml, /<loc>https:\/\/the-prime-media\.pages\.dev\/<\/loc>/)
})


test('article routes and SEO canonical URLs share the trailing-slash form', () => {
  const article = { id: '1', slug: 'story-123', title: 'A test headline', summary: 'A test summary', datePublished: '2026-12-30T10:00:00Z' }
  assert.equal(articlePath(article), '/news/story-123/')
  const seo = buildPublicSeo(article, 'https://the-prime-media.pages.dev')
  assert.equal(seo.canonical, 'https://the-prime-media.pages.dev/news/story-123/')
  assert.equal(seo.structuredData.mainEntityOfPage['@id'], seo.canonical)
})
