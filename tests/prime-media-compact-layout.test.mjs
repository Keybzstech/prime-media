import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const read = path => readFile(new URL(path, import.meta.url), 'utf8')

test('compact layout uses more available desktop width and reduces oversized outer gaps', async () => {
  const css = await read('../src/styles/primeMediaCompactLayout.css')
  assert.match(css, /width: min\(calc\(100% - 36px\), 1640px\)/)
  assert.match(css, /grid-template-columns: minmax\(0, 1fr\) minmax\(238px, 286px\)/)
  assert.match(css, /margin: 18px auto 34px/)
})

test('homepage story cards use denser desktop grid and compact spacing', async () => {
  const css = await read('../src/styles/primeMediaCompactLayout.css')
  assert.match(css, /@media \(min-width: 1450px\)[\s\S]*?grid-template-columns: repeat\(3, minmax\(0, 1fr\)\)/)
  assert.match(css, /\.home-layout \.news-card \.card-content[\s\S]*?padding: 11px 12px 12px/)
  assert.match(css, /-webkit-line-clamp: 2/)
})

test('mobile layout preserves readable compact cards and avoids horizontal overflow', async () => {
  const css = await read('../src/styles/primeMediaCompactLayout.css')
  assert.match(css, /@media \(max-width: 560px\)/)
  assert.match(css, /grid-template-columns: 104px minmax\(0, 1fr\)/)
  assert.match(css, /overflow-x: auto/)
  assert.match(css, /width: calc\(100% - 16px\)/)
})

test('article text remains comfortably readable while outer layout is tightened', async () => {
  const css = await read('../src/styles/primeMediaCompactLayout.css')
  assert.match(css, /\.article-body \{[\s\S]*?max-width: 78ch/)
  assert.match(css, /line-height: 1\.76/)
})

test('compact layout stylesheet is loaded after other page styling', async () => {
  const app = await read('../src/App.jsx')
  assert.ok(app.indexOf("import './styles/primeMediaCompactLayout.css'") > app.indexOf("import './styles/primeMediaSocialReader.css'"))
})
