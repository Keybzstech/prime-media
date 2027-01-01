/**
 * Build browser-safe PostgREST headers for public prerender queries.
 * Supabase publishable keys (sb_publishable_...) belong in the apikey
 * header only; they are not JWTs and must not be sent as Bearer tokens.
 * Legacy anon keys are JWTs and remain supported as Bearer credentials.
 */
export function buildSupabaseRestHeaders(publicKey, additionalHeaders = {}) {
  const key = String(publicKey || '').trim()
  if (!key) throw new Error('A Supabase public API key is required for prerendering.')
  if (/^sb_secret_/i.test(key) || /service_role/i.test(key)) {
    throw new Error('Privileged Supabase credentials are not permitted in public prerender requests.')
  }

  const headers = {
    apikey: key,
    Accept: 'application/json',
    ...additionalHeaders
  }

  if (!key.startsWith('sb_publishable_')) {
    headers.Authorization = `Bearer ${key}`
  }

  return headers
}
