import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const read = path => readFile(new URL(path, import.meta.url), 'utf8')

test('public article RPC migration aligns all three functions with complete publication visibility', async () => {
  const sql = await read('../supabase/migrations/20261227074938_prime_media_public_rpc_publication_guards.sql')
  for (const name of [
    'prime_media_public_article_gallery',
    'prime_media_public_comment_replies',
    'record_article_view'
  ]) {
    assert.match(sql, new RegExp(`CREATE OR REPLACE FUNCTION public\\.${name}\\(`))
  }
  assert.equal((sql.match(/published_at IS NOT NULL/g) || []).length, 3)
  assert.equal((sql.match(/published_at <= now\(\)/g) || []).length, 3)
  assert.equal((sql.match(/length\(btrim\(coalesce\(/g) || []).length, 3)
  assert.match(sql, /status = 'published'/g)
  assert.match(sql, /is_public IS TRUE/g)
})

test('public RPC patch preserves the current function security mode and grants', async () => {
  const sql = await read('../supabase/migrations/20261227074938_prime_media_public_rpc_publication_guards.sql')
  assert.equal((sql.match(/SECURITY DEFINER/g) || []).length, 3)
  assert.equal((sql.match(/SET search_path = ''/g) || []).length, 3)
  assert.doesNotMatch(sql, /\b(?:GRANT|REVOKE)\s+EXECUTE\b/i)
  assert.match(sql, /NOTIFY pgrst, 'reload schema'/)
})

test('public comment reply and article view functions reject invalid article identifiers safely', async () => {
  const sql = await read('../supabase/migrations/20261227074938_prime_media_public_rpc_publication_guards.sql')
  assert.match(sql, /A valid article ID is required/)
  assert.match(sql, /RETURN 0;/)
  assert.match(sql, /AND r\.status = 'published'/)
  assert.match(sql, /AND c\.status = 'approved'/)
})
