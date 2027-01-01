import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { safeVideoEmbedUrl } from '../src/lib/safeVideoEmbed.mjs'
import {
  getOrCreateReaderVisitorId,
  readLikedArticleIds,
  rememberLikedArticleId
} from '../src/lib/readerEngagementStorage.mjs'
import { buildPublicHomeSeo, buildPublicSeo } from '../src/lib/publicSeo.mjs'
import { buildPublicCatalogue } from '../src/lib/publicCatalogue.mjs'

function memoryStorage() {
  const values = new Map()
  return {
    getItem: key => values.has(key) ? values.get(key) : null,
    setItem: (key, value) => values.set(key, String(value))
  }
}

test('video embeds allow only HTTPS YouTube and Vimeo URLs and normalize to privacy-safe players', () => {
  assert.equal(safeVideoEmbedUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0')
  assert.equal(safeVideoEmbedUrl('https://youtu.be/dQw4w9WgXcQ'), 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0')
  assert.equal(safeVideoEmbedUrl('https://www.youtube.com/shorts/dQw4w9WgXcQ'), 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0')
  assert.equal(safeVideoEmbedUrl('https://vimeo.com/12345678'), 'https://player.vimeo.com/video/12345678')
  assert.equal(safeVideoEmbedUrl('https://player.vimeo.com/video/12345678'), 'https://player.vimeo.com/video/12345678')
  assert.equal(safeVideoEmbedUrl('http://www.youtube.com/watch?v=dQw4w9WgXcQ'), '')
  assert.equal(safeVideoEmbedUrl('javascript:alert(1)'), '')
  assert.equal(safeVideoEmbedUrl('https://evil.example/embed/dQw4w9WgXcQ'), '')
  assert.equal(safeVideoEmbedUrl('https://user:pass@youtube.com/watch?v=dQw4w9WgXcQ'), '')
  assert.equal(safeVideoEmbedUrl('https://youtube.com/watch?v=short'), '')
})

test('reader like identity is created only when needed and remains stable', () => {
  const store = memoryStorage()
  let calls = 0
  const cryptoApi = { randomUUID: () => { calls += 1; return '123e4567-e89b-42d3-a456-426614174000' } }
  const first = getOrCreateReaderVisitorId(store, cryptoApi)
  const second = getOrCreateReaderVisitorId(store, cryptoApi)
  assert.equal(first, '123e4567-e89b-42d3-a456-426614174000')
  assert.equal(second, first)
  assert.equal(calls, 1)
})

test('reader engagement storage failures do not throw or block public reading', () => {
  const blocked = {
    getItem() { throw new Error('storage disabled') },
    setItem() { throw new Error('storage disabled') }
  }
  const cryptoApi = { randomUUID: () => '123e4567-e89b-42d3-a456-426614174000' }
  assert.equal(getOrCreateReaderVisitorId(blocked, cryptoApi), '')
  assert.deepEqual(readLikedArticleIds(blocked), [])
  assert.equal(rememberLikedArticleId('article-1', blocked), false)
})

test('liked article IDs are safely stored, deduplicated and bounded', () => {
  const store = memoryStorage()
  assert.equal(rememberLikedArticleId('article-1', store), true)
  assert.equal(rememberLikedArticleId('article-1', store), true)
  assert.equal(rememberLikedArticleId('article-2', store), true)
  assert.deepEqual(readLikedArticleIds(store), ['article-1', 'article-2'])
})

test('public SEO metadata respects custom SEO title and description without replacing the article headline', () => {
  const seo = buildPublicSeo({
    id: '1',
    slug: 'kenya-policy-update',
    title: 'Government announces new policy',
    seo_title: 'Kenya policy update: what readers need to know',
    seo_description: 'A concise explanation of the policy and its likely impact.',
    summary: 'Short newsroom summary.',
    author: 'Prime Media Editorial Desk',
    datePublished: '2026-12-24T08:00:00Z'
  }, 'https://prime.example')
  assert.equal(seo.title, 'Kenya policy update: what readers need to know | THE PRIME MEDIA')
  assert.equal(seo.description, 'A concise explanation of the policy and its likely impact.')
  assert.equal(seo.structuredData.headline, 'Government announces new policy')
})

test('RSS summaries are emitted as sanitized plain text', () => {
  const files = buildPublicCatalogue([{
    id: 'a',
    slug: 'story',
    title: 'Safe story',
    summary: '<p>Public summary</p><script>alert(1)</script>',
    status: 'published',
    is_public: true,
    published_at: '2026-12-24T08:00:00Z'
  }], 'https://prime.example', new Date('2026-12-24T10:00:00Z'))
  assert.match(files['feed.xml'], /<description>Public summary<\/description>/)
  assert.doesNotMatch(files['feed.xml'], /<script>|alert\(1\)/)
})

test('public reader queries use explicit safe projections and do not enumerate visitor IDs', () => {
  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8')
  const data = readFileSync(new URL('../src/data/articles.js', import.meta.url), 'utf8')
  const comments = app.slice(app.indexOf("from('article_comments')"), app.indexOf("from('article_comments')") + 220)
  assert.match(comments, /\.select\('id,article_id,author_name,comment,created_at,parent_id'\)/)
  assert.doesNotMatch(app, /\.from\('article_comments'\)\.select\('\*'\)/)
  assert.doesNotMatch(app, /\.eq\('visitor_id'/)
  assert.match(app, /\.from\('ads'\)[\s\S]{0,120}\.select\('id,title,image_url,video_url,link_url,placement,is_active,created_at,media_type,media_url,display_style,start_date,end_date,article_position'\)/)
  assert.match(data, /seo_title,seo_description/)
  assert.match(data, /safeVideoEmbedUrl\(row\.video_url\)/)
})

test('production prerender writes the sitemap, Google News sitemap, RSS and robots catalogue', () => {
  const script = readFileSync(new URL('../scripts/prerender-articles.mjs', import.meta.url), 'utf8')
  assert.match(script, /import \{ buildPublicCatalogue \}/)
  assert.match(script, /buildPublicCatalogue\(catalogueRows, origin\)/)
  assert.match(script, /sitemap, news sitemap, RSS and robots/)
  assert.match(script, /seo_title,seo_description/)
  assert.match(script, /status,is_public/)
})

test('public video embeds are sandboxed and admin saves reject unsupported providers', () => {
  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8')
  const admin = readFileSync(new URL('../src/admin/AdminDashboard.jsx', import.meta.url), 'utf8')
  assert.match(app, /sandbox="allow-scripts allow-same-origin allow-presentation"/)
  assert.match(app, /referrerPolicy="strict-origin-when-cross-origin"/)
  assert.match(admin, /safeVideoEmbedUrl\(videoInput\)/)
  assert.match(admin, /Other embed hosts are not supported/)
})


test('homepage SEO publishes an HTTPS canonical, NewsMediaOrganization and searchable WebSite schema', () => {
  const seo = buildPublicHomeSeo('https://www.prime.example/path/ignored')
  assert.equal(seo.canonical, 'https://www.prime.example/')
  assert.match(seo.title, /THE PRIME MEDIA/)
  assert.equal(seo.structuredData['@context'], 'https://schema.org')
  const [organization, website] = seo.structuredData['@graph']
  assert.equal(organization['@type'], 'NewsMediaOrganization')
  assert.equal(organization.name, 'THE PRIME MEDIA')
  assert.equal(website['@type'], 'WebSite')
  assert.equal(website.inLanguage, 'en-KE')
  assert.equal(website.potentialAction['@type'], 'SearchAction')
  assert.equal(website.potentialAction.target, 'https://www.prime.example/?q={search_term_string}')
})

test('homepage SEO refuses non-HTTPS production origins', () => {
  assert.throws(() => buildPublicHomeSeo('http://prime.example'), /must use HTTPS/)
})

test('production prerender applies homepage SEO before generating article pages', () => {
  const script = readFileSync(new URL('../scripts/prerender-articles.mjs', import.meta.url), 'utf8')
  assert.match(script, /buildPublicHomeSeo/)
  assert.match(script, /function addHomeSeoHead\(/)
  assert.match(script, /const baseHtml = addHomeSeoHead\(sourceHtml, homeSeo\)/)
  assert.match(script, /await fs\.writeFile\(indexPath, baseHtml, 'utf8'\)/)
  assert.match(script, /max-image-preview:large/)
  assert.match(script, /application\/rss\+xml/)
  assert.match(script, /prime-media-structured-data/)
})

test('homepage advertises its installable manifest and RSS feed', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8')
  const manifest = JSON.parse(readFileSync(new URL('../public/site.webmanifest', import.meta.url), 'utf8'))
  assert.match(html, /rel="manifest" href="\/site\.webmanifest"/)
  assert.match(html, /type="application\/rss\+xml"/)
  assert.equal(manifest.scope, '/')
  assert.equal(manifest.start_url, '/')
})
