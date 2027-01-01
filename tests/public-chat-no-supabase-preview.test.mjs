import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

test('public private chat safely disables itself when Supabase is not configured', () => {
  const source = readFileSync(new URL('../src/components/PrivateReaderChat.jsx', import.meta.url), 'utf8')
  const authCall = source.indexOf('supabase.auth.getSession()')
  const guard = source.indexOf('if (!supabase)', source.indexOf('useEffect(() => {'))

  assert.notEqual(authCall, -1, 'the authenticated chat session check remains present')
  assert.notEqual(guard, -1, 'the initialization effect checks for a missing Supabase client')
  assert.ok(guard < authCall, 'the missing-client guard runs before auth is accessed')
  assert.match(source, /if \(!supabase\) return null/, 'the chat widget is hidden until Supabase is configured')
})
