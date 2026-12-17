/**
 * Resolve only browser-safe Supabase credentials.
 * Never read service-role, secret or private keys in browser code.
 */
export function resolveSupabaseConfig(env = {}) {
  const url = String(env.VITE_SUPABASE_URL || '').trim()
  const key = String(env.VITE_SUPABASE_PUBLISHABLE_KEY || env.VITE_SUPABASE_ANON_KEY || '').trim()
  if (!url || !key) return { ready: false, reason: 'missing', url: '', key: '' }

  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'https:') return { ready: false, reason: 'https-required', url: '', key: '' }
  } catch {
    return { ready: false, reason: 'invalid-url', url: '', key: '' }
  }

  return { ready: true, reason: '', url, key }
}
