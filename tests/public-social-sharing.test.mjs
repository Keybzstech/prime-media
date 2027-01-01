import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { buildArticleShareContent } from '../src/lib/publicSocialSharing.mjs'
import { buildPublicSeo } from '../src/lib/publicSeo.mjs'

const read = path => readFile(new URL(path, import.meta.url), 'utf8')

test('share preview combines clean headline, short summary and canonical full-story URL', () => {
  const share = buildArticleShareContent({
    title: 'County unveils new public transport plan',
    summary: '<p>The plan adds routes and new commuter services.</p><script>bad()</script>'
  }, 'https://the-prime-media.pages.dev/news/transport-plan')

  assert.equal(share.title, 'County unveils new public transport plan')
  assert.equal(share.summary, 'The plan adds routes and new commuter services.')
  assert.match(share.copyText, /County unveils new public transport plan/)
  assert.match(share.copyText, /The plan adds routes and new commuter services\./)
  assert.match(share.copyText, /https:\/\/the-prime-media\.pages\.dev\/news\/transport-plan/)
  assert.doesNotMatch(share.copyText, /<script>|bad\(\)/)
})

test('social share text stays compact and truncates long summaries safely', () => {
  const share = buildArticleShareContent({
    title: 'Breaking news headline',
    summary: 'A detailed summary '.repeat(30)
  }, 'https://example.com/news/story')

  assert.ok(share.summary.length <= 180)
  assert.ok(share.socialText.length <= 220)
  assert.ok(share.messageText.includes(share.title))
})

test('public SEO provides social preview image alt text for article cards', () => {
  const seo = buildPublicSeo({
    id: 'story-1',
    slug: 'transport-plan',
    title: 'County unveils new transport plan',
    summary: 'What readers should know about the new plan.',
    image: 'https://cdn.example.com/transport.jpg',
    hero_image_alt: 'Commuters boarding a city bus'
  }, 'https://the-prime-media.pages.dev')

  assert.equal(seo.imageAlt, 'Commuters boarding a city bus')
  assert.equal(seo.image, 'https://cdn.example.com/transport.jpg')
})

test('article share controls provide copied teaser text and social-platform links', async () => {
  const app = await read('../src/App.jsx')
  assert.match(app, /Copy story \+ link/)
  assert.match(app, /navigator\.clipboard\.writeText\(share\.copyText\)/)
  assert.match(app, /navigator\.share\(\{[\s\S]*?text: share\.summary/)
  assert.match(app, /facebook\.com\/sharer\/sharer\.php/)
  assert.match(app, /twitter\.com\/intent\/tweet\?text=\$\{encodedSocialText\}/)
  assert.match(app, /wa\.me\/\?text=\$\{encodedMessage\}/)
  assert.match(app, /t\.me\/share\/url/)
})

test('static prerender includes crawler-readable Open Graph and X card previews', async () => {
  const script = await read('../scripts/prerender-articles.mjs')
  assert.match(script, /og:title/)
  assert.match(script, /og:description/)
  assert.match(script, /og:image:secure_url/)
  assert.match(script, /twitter:card/)
  assert.match(script, /twitter:image:alt/)
  assert.match(script, /og:locale/)
})

test('article video is presented as an in-page watch section before article text', async () => {
  const app = await read('../src/App.jsx')
  assert.match(app, /aria-label="Watch article video"/)
  assert.match(app, /Watch the story/)
  assert.match(app, /Stay on this article while you watch/)
  assert.ok(app.indexOf('article-video-section') < app.indexOf('id="article-body-content"'))
})
