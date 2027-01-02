import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

test('article create, revision and preview safely handle nullable byline values', async () => {
  const source = await readFile(new URL('../src/admin/AdminDashboard.jsx', import.meta.url), 'utf8')
  assert.equal((source.match(/String\(articleForm\.author_name \?\? ''\)\.trim\(\)/g) || []).length, 3)
  assert.match(source, /value=\{articleForm\.author_name \?\? ''\}/)
  assert.doesNotMatch(source, /articleForm\.author_name\.trim\(\)/)
})

test('article video and tags controls safely handle nullable values', async () => {
  const source = await readFile(new URL('../src/admin/AdminDashboard.jsx', import.meta.url), 'utf8')
  assert.match(source, /value=\{articleForm\.video_url \?\? ''\}/)
  assert.match(source, /value=\{articleForm\.tags \?\? ''\}/)
  assert.equal((source.match(/String\(articleForm\.tags \?\? ''\)/g) || []).length, 2)
  assert.doesNotMatch(source, /articleForm\.tags\.split\(','\)/)
})
