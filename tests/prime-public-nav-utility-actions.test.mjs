import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

test('public navigation exposes search and saved stories actions wired to existing flows', async () => {
  const source = await readFile(new URL('../src/App.jsx', import.meta.url), 'utf8')
  assert.match(source, /onFocusSearch = \(\) => \{\}/)
  assert.match(source, /onOpenSavedStories = \(\) => \{\}/)
  assert.match(source, /className="nav-utility-desktop-only" onClick=\{onFocusSearch\}>Search<\/button>/)
  assert.match(source, /className="nav-utility-desktop-only" onClick=\{onOpenSavedStories\}>Saved stories<\/button>/)
  assert.match(source, /onFocusSearch=\{focusPublicSearch\}/)
  assert.match(source, /onOpenSavedStories=\{openSavedStories\}/)
})

test('public header utility actions have visible keyboard focus styling and avoid mobile overflow', async () => {
  const css = await readFile(new URL('../src/styles/primeMediaHeaderBehavior.css', import.meta.url), 'utf8')
  assert.match(css, /\.site \.nav-utility-links button/)
  assert.match(css, /nav-utility-links button:hover/)
  assert.match(css, /nav-utility-links button:focus-visible/)
  assert.match(css, /@media \(max-width: 800px\)[\s\S]*?nav-utility-desktop-only/)
})
