import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

test('desktop public navigation exposes search and saved stories actions', async () => {
  const source = await readFile(new URL('../src/App.jsx', import.meta.url), 'utf8')
  assert.match(source, /onFocusSearch = \(\) => \{\}/)
  assert.match(source, /onOpenSavedStories = \(\) => \{\}/)
  assert.match(source, /<button type="button" onClick=\{onFocusSearch\}>Search<\/button>/)
  assert.match(source, /<button type="button" onClick=\{onOpenSavedStories\}>Saved stories<\/button>/)
  assert.match(source, /onFocusSearch=\{focusPublicSearch\}/)
  assert.match(source, /onOpenSavedStories=\{openSavedStories\}/)
})
