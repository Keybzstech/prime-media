import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { readPublicRoute, editionPath, validEditionDate, availableEditions, editionStories } from '../src/lib/publicDiscovery.mjs'

const read = path => readFile(new URL(path, import.meta.url), 'utf8')

test('Daily ePaper routes parse and generate valid date URLs', () => {
  assert.deepEqual(readPublicRoute({ pathname: '/edition/', search: '' }), { type: 'edition', date: '', search: '' })
  assert.deepEqual(readPublicRoute({ pathname: '/edition/2026-12-27/', search: '' }), { type: 'edition', date: '2026-12-27', search: '' })
  assert.deepEqual(readPublicRoute({ pathname: '/edition/not-a-date/', search: '' }), { type: 'edition', date: '', search: '' })
  assert.equal(editionPath('2026-12-27'), '/edition/2026-12-27/')
  assert.equal(editionPath('invalid'), '/edition/')
  assert.equal(validEditionDate('2026-12-27'), true)
  assert.equal(validEditionDate('2026-02-30'), false)
})

test('Daily ePaper groups only the selected Nairobi publication date', () => {
  const articles = [
    { id: '1', title: 'Morning report', datePublished: '2026-12-27T02:00:00Z' },
    { id: '2', title: 'Evening report', datePublished: '2026-12-27T18:00:00Z' },
    { id: '3', title: 'Previous report', datePublished: '2026-12-26T18:00:00Z' }
  ]
  assert.deepEqual(availableEditions(articles), ['2026-12-27', '2026-12-26'])
  assert.deepEqual(editionStories(articles, '2026-12-27').map(item => item.id), ['1', '2'])
})

test('Daily ePaper route is mounted in App, uses the public article headline and is not treated as homepage', async () => {
  const app = await read('../src/App.jsx')
  const component = await read('../src/components/DailyEdition.jsx')
  const css = await read('../src/styles/primeMediaDailyEdition.css')
  assert.match(app, /import DailyEdition from '\.\/components\/DailyEdition\.jsx'/)
  assert.match(app, /readPublicRoute\(window\.location\)\.type/)
  assert.match(app, /routeKind === 'edition'/)
  assert.match(app, /const isHomepage = routeKind === 'home'/)
  assert.match(app, /Daily ePaper/)
  assert.match(component, /isWebsiteTestArticle/)
  assert.match(component, /getPublicArticleHeadline\(story\)/)
  assert.match(css, /@media print/)
  assert.match(css, /\.edition-print-link \{ display: none/)
})

test('Daily ePaper has its own canonical CollectionPage metadata', async () => {
  const app = await read('../src/App.jsx')
  assert.match(app, /title: `Daily ePaper/)
  assert.match(app, /'@type': 'CollectionPage'/)
  assert.match(app, /editionCanonical/)
  assert.match(app, /editionStories\(publicEditionArticles, seoEditionDate\)/)
})
