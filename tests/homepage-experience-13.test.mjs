import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHomepageEditorialPlan } from '../src/lib/homepageEditorialPlan.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const app = fs.readFileSync(path.join(root, 'src/App.jsx'), 'utf8')
const css = fs.readFileSync(path.join(root, 'src/styles/primeMediaHomepage13.css'), 'utf8')

function sampleStories() {
  return [
    { id: '1', category: 'News', featured: true },
    { id: '2', category: 'News' },
    { id: '3', category: 'Politics' },
    { id: '4', category: 'Business' },
    { id: '5', category: 'Sports' },
    { id: '6', category: 'Technology' },
    { id: '7', category: 'Health' },
    { id: '8', category: 'Entertainment' },
    { id: '9', category: 'Politics' },
    { id: '10', category: 'News' },
    { id: '11', category: 'Business' },
    { id: '12', category: 'Sports' }
  ]
}

test('homepage allocates each story to one slot without repeating the lead', () => {
  const stories = sampleStories()
  const plan = createHomepageEditorialPlan(stories, stories[0], { latestLimit: 4, moreLimit: 3, categoryLimit: 3 })
  const slots = [
    plan.featured ? [plan.featured] : [],
    plan.latest,
    plan.moreStories,
    ...Object.values(plan.categorySections)
  ].flat()
  const ids = slots.map(item => item.id)
  assert.equal(new Set(ids).size, ids.length)
  assert.equal(ids.includes('1'), true)
  assert.equal(plan.latest.length, 4)
  assert.equal(plan.moreStories.length, 3)
  assert.equal(ids.length, 12)
})

test('duplicate and malformed article IDs are ignored safely', () => {
  const stories = [
    { id: 1, category: 'News', title: 'First' },
    { id: '1', category: 'News', title: 'Duplicate' },
    { id: '', category: 'News', title: 'No ID' },
    { id: 2, category: 'Business', title: 'Second' }
  ]
  const plan = createHomepageEditorialPlan(stories, stories[0], { latestLimit: 5, moreLimit: 5, categoryLimit: 5 })
  const ids = [plan.featured, ...plan.latest, ...plan.moreStories, ...Object.values(plan.categorySections).flat()]
    .filter(Boolean).map(item => String(item.id))
  assert.deepEqual(ids, ['1', '2'])
})

test('canonical category order is respected and unfamiliar categories remain discoverable', () => {
  const stories = [
    { id: '1', category: 'Local' },
    { id: '2', category: 'News' },
    { id: '3', category: 'Local' },
    { id: '4', category: 'World' }
  ]
  const plan = createHomepageEditorialPlan(stories, null, { latestLimit: 0, moreLimit: 0, categoryLimit: 3, categoryOrder: ['News'] })
  assert.deepEqual(Object.keys(plan.categorySections), ['News', 'Local', 'World'])
  assert.equal(plan.categorySections.Local.length, 2)
})

test('homepage removes the duplicate latest rail and uses unique editorial slots', () => {
  assert.match(app, /createHomepageEditorialPlan\(/)
  assert.match(app, /homepagePlan\.latest/)
  assert.match(app, /homepagePlan\.moreStories/)
  assert.match(app, /Object\.entries\(homepagePlan\.categorySections\)/)
  assert.doesNotMatch(app, /<LatestSidebar/)
  assert.match(app, /MORE FROM PRIME MEDIA/)
})

test('broken or missing image URLs produce an accessible photograph placeholder', () => {
  assert.match(app, /function PublicArticleImage\(/)
  assert.match(app, /onError=\{\(\) => setFailedSrc\(src\)\}/)
  assert.match(app, /Photograph unavailable/)
  assert.match(app, /fallbackClassName="homepage-category-placeholder"/)
  assert.match(app, /fallbackClassName="top-story-placeholder"/)
})

test('homepage layout gives the story grid room and collapses sidebars on smaller screens', () => {
  assert.match(css, /grid-template-columns:\s*minmax\(0, 1fr\) minmax\(250px, 310px\)/)
  assert.match(css, /@media \(max-width: 820px\)/)
  assert.match(css, /@media \(max-width: 560px\)/)
  assert.match(css, /prefers-reduced-motion: reduce/)
})
