import test from 'node:test'
import assert from 'node:assert/strict'
import { buildPublicSitemap } from '../src/lib/publicSitemap.mjs'

test('public sitemap uses the canonical origin and only valid article routes', () => {
  const xml = buildPublicSitemap([
    { slug: 'kenya-budget-2026', published_at: '2026-12-28T10:00:00Z' },
    { id: 'story&analysis', updated_at: '2026-12-29T12:30:00Z' },
    { slug: '../private' },
    { slug: '' },
  ], 'https://the-prime-media.pages.dev/path-ignored')

  assert.match(xml, /<loc>https:\/\/the-prime-media\.pages\.dev\/<\/loc>/)
  assert.match(xml, /<loc>https:\/\/the-prime-media\.pages\.dev\/news\/kenya-budget-2026<\/loc>/)
  assert.match(xml, /<lastmod>2026-12-28T10:00:00\.000Z<\/lastmod>/)
  assert.match(xml, /story%26analysis/)
  assert.doesNotMatch(xml, /private/)
})

test('public sitemap remains valid when no articles are published', () => {
  const xml = buildPublicSitemap([], 'https://the-prime-media.pages.dev')
  assert.match(xml, /<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/)
  assert.match(xml, /<loc>https:\/\/the-prime-media\.pages\.dev\/<\/loc>/)
})
