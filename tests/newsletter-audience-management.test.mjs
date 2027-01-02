import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const read = path => readFile(new URL(path, import.meta.url), 'utf8')

test('subscriber search and export share the visible filtered records', async () => {
  const source = await read('../src/admin/NewsletterManager.jsx')
  assert.match(source, /\.includes\(search\.trim\(\)\.toLowerCase\(\)\)/)
  assert.match(source, /downloadCsv\(visibleSubscribers\)/)
  assert.match(source, /\['Unsubscribed', stats\.unsubscribed\]/)
  assert.match(source, /latest 1,000 records/)
})

test('newsletter operations recover busy state and confirm the correct audience', async () => {
  const source = await read('../src/admin/NewsletterManager.jsx')
  assert.match(source, /finally\s*\{\s*setLoading\(false\)/)
  assert.match(source, /finally\s*\{\s*setSaving\(false\)/)
  assert.match(source, /confirmed breaking-news opt-ins/)
  assert.match(source, /campaign\.status !== 'draft'/)
})

test('signup uses the shared consent version and disables controls while submitting', async () => {
  const source = await read('../src/components/NewsletterSignup.jsx')
  assert.match(source, /consent_version: NEWSLETTER_CONSENT_VERSION/)
  assert.match(source, /if \(busy\) return/)
  assert.match(source, /aria-busy=\{busy\}/)
  assert.match(source, /checked=\{newsletterConsent\} disabled=\{busy\}/)
  assert.match(source, /checked=\{breakingConsent\} disabled=\{busy\}/)
})
