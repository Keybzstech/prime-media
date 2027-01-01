import test from 'node:test'
import assert from 'node:assert/strict'
import { formatRelativeNewsTime } from '../src/lib/homepageEditorial.mjs'
import { readFile } from 'node:fs/promises'

const app = await readFile(new URL('../src/App.jsx', import.meta.url), 'utf8')
const styles = await readFile(new URL('../src/styles/primeMediaEditorialHome.css', import.meta.url), 'utf8')
const nextStyles = await readFile(new URL('../src/styles/primeMediaHomepage13.css', import.meta.url), 'utf8')
const timeHelper = await readFile(new URL('../src/lib/homepageEditorial.mjs', import.meta.url), 'utf8')
const planHelper = await readFile(new URL('../src/lib/homepageEditorialPlan.mjs', import.meta.url), 'utf8')

test('homepage uses one main editorial feed and a non-repeating secondary story rail', () => {
  assert.match(app, /"page-layout home-layout"/)
  assert.doesNotMatch(app, /function LatestSidebar\(/)
  assert.doesNotMatch(app, /className="sidebar latest-sidebar"/)
  assert.match(app, /className="sidebar right-sidebar"/)
  assert.match(app, /MORE FROM PRIME MEDIA/)
  assert.match(nextStyles, /grid-template-columns:\s*minmax\(0, 1fr\) minmax\(250px, 310px\)/)
})

test('homepage category modules use the existing canonical subject taxonomy and unique allocated stories', () => {
  assert.match(app, /function HomepageCategorySection\(/)
  assert.match(app, /stories=\{stories\}/)
  assert.match(app, /className="homepage-category-section"/)
  assert.match(app, /homepage-category-card/)
  assert.match(app, /sectionPath\(category\)/)
  assert.match(app, /categoryOrder: \['News', 'Politics', 'Business', 'Sports', 'Technology', 'Health', 'Entertainment'\]/)
  assert.match(planHelper, /const used = new Set/)
})

test('homepage modules use live public article data and preserve article navigation', () => {
  assert.match(app, /onOpen=\{open\}/)
  assert.match(app, /articlePath\(item\)/)
  assert.match(app, /isOrdinaryArticleClick\(event\)/)
  assert.match(app, /createHomepageEditorialPlan\(\s*articles,/)
})

test('homepage does not mislabel recency as popularity metrics', () => {
  assert.match(app, /MORE FROM PRIME MEDIA/)
  assert.doesNotMatch(app, /TOP STORIES|MOST SHARED|TRENDING NOW|MOST READ/)
})

test('editorial homepage adapts to tablet and mobile without horizontal overflow', () => {
  assert.match(styles, /@media \(max-width: 1180px\)/)
  assert.match(nextStyles, /@media \(max-width: 820px\)/)
  assert.match(nextStyles, /@media \(max-width: 560px\)/)
  assert.match(nextStyles, /grid-template-columns:\s*1fr/)
  assert.match(nextStyles, /prefers-reduced-motion: reduce/)
})

test('latest and category cards use relative publication timestamps', () => {
  assert.match(app, /formatRelativeNewsTime\(item\.datePublished \|\| item\.date\)/)
  assert.match(timeHelper, /Intl\.RelativeTimeFormat/)
  assert.match(timeHelper, /Just now/)
  assert.match(timeHelper, /Latest update/)
})

test('relative newsroom timestamps are deterministic, localised and handle invalid or future dates', () => {
  const now = Date.parse('2026-12-23T18:00:00Z')
  assert.equal(formatRelativeNewsTime('2026-12-23T17:59:00Z', now), '1 minute ago')
  assert.equal(formatRelativeNewsTime('2026-12-23T17:00:00Z', now), '1 hour ago')
  assert.equal(formatRelativeNewsTime('2026-12-23T18:02:00Z', now), 'Recently published')
  assert.equal(formatRelativeNewsTime('not-a-date', now), 'Latest update')
})
