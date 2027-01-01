import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const app = fs.readFileSync(path.join(root, 'src/App.jsx'), 'utf8')
const css = fs.readFileSync(path.join(root, 'src/styles/primeMediaHomepage15.css'), 'utf8')

test('App imports Homepage Experience 15 stylesheet', () => {
  assert.match(app, /import\s+['"]\.\/styles\/primeMediaHomepage15\.css['"];?/)
})

test('desktop latest grid keeps balanced two-column layout by default', () => {
  assert.match(css, /\.site \.home-layout \.article-grid\s*\{[^}]*grid-template-columns:\s*repeat\(2,/s)
})

test('desktop latest grid expands to three columns when six or more stories exist', () => {
  assert.match(css, /\.article-grid:has\(\.news-card:nth-child\(6\)\)\s*\{[^}]*grid-template-columns:\s*repeat\(3,/s)
})

test('tablet latest grid remains two columns', () => {
  assert.match(css, /@media\s*\(min-width:\s*761px\)\s*and\s*\(max-width:\s*1239px\)/)
})

test('mobile latest cards become a single-column list with thumbnail layout', () => {
  assert.match(css, /@media\s*\(max-width:\s*760px\)/)
  assert.match(css, /grid-template-columns:\s*116px\s+minmax\(0,\s*1fr\)/)
})

test('narrow phones receive a smaller thumbnail width', () => {
  assert.match(css, /@media\s*\(max-width:\s*420px\)/)
  assert.match(css, /grid-template-columns:\s*104px\s+minmax\(0,\s*1fr\)/)
})

test('news card images use a consistent crop', () => {
  assert.match(css, /\.news-card > \.news-card-image\s*\{[^}]*aspect-ratio:\s*16\s*\/\s*9/s)
  assert.match(css, /object-fit:\s*cover/)
})

test('broken news images have a visible accessible placeholder treatment', () => {
  assert.match(css, /\.news-card > \.image-placeholder/)
  assert.match(css, /Photograph unavailable|image-placeholder/)
  assert.match(app, /Photograph unavailable/)
})

test('sidebar stories use consistent image thumbnails', () => {
  assert.match(css, /\.right-sidebar \.top-story-image/)
  assert.match(css, /width:\s*92px/)
  assert.match(css, /height:\s*70px/)
})

test('category desks remain responsive with a three-column desktop grid', () => {
  assert.match(css, /\.homepage-category-grid\s*\{[^}]*repeat\(3,/s)
  assert.match(css, /@media\s*\(max-width:\s*1020px\)/)
})

test('keyboard focus is visible on interactive story controls', () => {
  assert.match(css, /:focus-visible/)
  assert.match(css, /outline:\s*3px solid/)
})

test('reduced-motion preference is respected', () => {
  assert.match(css, /prefers-reduced-motion:\s*reduce/)
})

test('no database, auth, publication or credential code is added to the presentation stylesheet', () => {
  assert.doesNotMatch(css, /service_role|SUPABASE_SERVICE_ROLE_KEY|createClient\(|\.from\(['"]articles/)
})
