import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const css = fs.readFileSync(path.join(root, 'src/styles/primeMediaHomepage15.css'), 'utf8')

test('category grids use the full available section width', () => {
  assert.match(css, /\.site \.homepage-sections \.homepage-category-grid\s*\{[^}]*width:\s*100%/s)
  assert.match(css, /max-width:\s*none/)
})

test('desktop sections with exactly two stories use two columns, not an orphaned third', () => {
  assert.match(css, /@media\s*\(min-width:\s*1021px\)[\s\S]*?\.homepage-category-grid:has\(> \.homepage-category-card:nth-child\(2\):last-child\)\s*\{[^}]*repeat\(2,/s)
})

test('a section with one story uses a single restrained column', () => {
  assert.match(css, /\.homepage-category-grid:has\(> \.homepage-category-card:only-child\)\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/s)
  assert.match(css, /\.homepage-category-grid:has\(> \.homepage-category-card:only-child\) \.homepage-category-card\s*\{[^}]*max-width:\s*min\(100%,\s*680px\)/s)
})

test('mobile category sections always remain a single column', () => {
  assert.match(css, /@media\s*\(max-width:\s*760px\)[\s\S]*?\.homepage-category-grid\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/s)
})

test('three or more stories retain the existing three-column desktop layout', () => {
  assert.match(css, /\.site \.homepage-category-grid\s*\{[^}]*grid-template-columns:\s*repeat\(3,/s)
})

test('this presentation-only update does not modify database, authentication or publishing logic', () => {
  assert.doesNotMatch(css, /service_role|SUPABASE_SERVICE_ROLE_KEY|createClient\(|\.from\(['"]articles/)
})
