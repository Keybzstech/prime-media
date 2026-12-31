import test from 'node:test'
import assert from 'node:assert/strict'
import { requestStructuredJson } from '../supabase/functions/_shared/aiProvider.mjs'
import { readFile } from 'node:fs/promises'

const migrationPath = new URL('../supabase/migrations/20261130000100_prime_media_distributed_local_ai_workers.sql', import.meta.url)

test('Ollama provider uses the central local-worker queue when explicitly enabled', async () => {
  const calls = []
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url: String(url), body: options.body ? JSON.parse(options.body) : null })
    if (String(url).includes('prime_media_enqueue_local_ai_job')) {
      return new Response(JSON.stringify('11111111-1111-4111-8111-111111111111'), { status: 200 })
    }
    if (String(url).includes('prime_media_get_local_ai_job_result')) {
      return new Response(JSON.stringify([{ status: 'completed', result_payload: { headline: 'Test headline', content: 'Test body', verification_checks: ['Verify source'] }, error_message: null }]), { status: 200 })
    }
    throw new Error(`Unexpected fetch: ${url}`)
  }
  const result = await requestStructuredJson({
    plan: [{ provider: 'ollama', model: 'qwen2.5:3b' }],
    sourceInput: { title: 'Example' }, prompt: 'Write an attributed draft',
    schemaName: 'editorial_draft', schema: { type: 'object', properties: { headline: { type: 'string' } } },
    maxOutputTokens: 1200,
    env: { PRIME_MEDIA_LOCAL_QUEUE_ENABLED: 'true', SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'test-only-key' },
    fetchImpl,
  })
  assert.equal(result.provider, 'ollama')
  assert.equal(result.value.headline, 'Test headline')
  assert.equal(calls.length, 2)
  assert.match(calls[0].url, /prime_media_enqueue_local_ai_job/)
  assert.match(calls[1].url, /prime_media_get_local_ai_job_result/)
})

test('distributed worker migration preserves legacy RPCs and restricts new RPCs to service role', async () => {
  const sql = await readFile(migrationPath, 'utf8')
  assert.match(sql, /CREATE TABLE IF NOT EXISTS private\.local_ai_workers/i)
  assert.match(sql, /prime_media_heartbeat_local_ai_job/i)
  assert.match(sql, /prime_media_enqueue_local_ai_job/i)
  assert.match(sql, /prime_media_get_local_ai_job_result/i)
  assert.match(sql, /FOR UPDATE SKIP LOCKED/i)
  assert.match(sql, /REVOKE ALL ON FUNCTION[\s\S]*FROM PUBLIC, anon, authenticated/i)
  assert.match(sql, /GRANT EXECUTE ON FUNCTION[\s\S]*TO service_role/i)
})
