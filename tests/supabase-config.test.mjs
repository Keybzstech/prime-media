import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveSupabaseConfig } from '../src/lib/supabaseConfig.mjs'

const production = { PROD: true }
const projectUrl = 'https://lmvvilcrnbjezzltgegz.supabase.co'

test('production builds have a safe default connection when Pages variables are absent', () => {
  const config = resolveSupabaseConfig(production)
  assert.equal(config.ready, true)
  assert.equal(config.url, projectUrl)
  assert.match(config.key, /^sb_publishable_[A-Za-z0-9_-]{20,}$/)
})

test('production repairs a short stale key only for the canonical project URL', () => {
  const config = resolveSupabaseConfig({
    ...production,
    VITE_SUPABASE_URL: projectUrl,
    VITE_SUPABASE_PUBLISHABLE_KEY: 'short-invalid-key'
  })
  assert.equal(config.ready, true)
  assert.equal(config.url, projectUrl)
  assert.match(config.key, /^sb_publishable_[A-Za-z0-9_-]{20,}$/)
})

test('production never pairs the default key with a different project URL', () => {
  const config = resolveSupabaseConfig({
    ...production,
    VITE_SUPABASE_URL: 'https://another-project.supabase.co',
    VITE_SUPABASE_PUBLISHABLE_KEY: 'short-invalid-key'
  })
  assert.equal(config.ready, false)
  assert.equal(config.reason, 'invalid-key')
})

test('development still requires explicit valid Supabase configuration', () => {
  assert.equal(resolveSupabaseConfig({ DEV: true }).reason, 'missing')
  assert.equal(resolveSupabaseConfig({
    DEV: true,
    VITE_SUPABASE_URL: projectUrl,
    VITE_SUPABASE_PUBLISHABLE_KEY: 'short-invalid-key'
  }).reason, 'invalid-key')
})

test('a valid explicit browser configuration remains supported', () => {
  const config = resolveSupabaseConfig({
    PROD: true,
    VITE_SUPABASE_URL: projectUrl,
    VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_12345678901234567890'
  })
  assert.equal(config.ready, true)
  assert.equal(config.key, 'sb_publishable_12345678901234567890')
})

test('article prerendering uses the same validated production fallback as the browser client', async () => {
  const { readFile } = await import('node:fs/promises')
  const script = await readFile(new URL('../scripts/prerender-articles.mjs', import.meta.url), 'utf8')
  assert.match(script, /resolveSupabaseConfig\(\{ \.\.\.env, PROD: true \}\)/)
  assert.match(script, /supabaseConfig\.ready \? supabaseConfig\.url/)
  assert.match(script, /supabaseConfig\.ready \? supabaseConfig\.key/)
})
