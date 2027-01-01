/**
 * Resolve only browser-safe Supabase credentials.
 * Never read service-role, secret or private keys in browser code.
 *
 * The publishable key below is intentionally public: it is the browser API
 * key for this project, and database access remains protected by RLS.
 * Cloudflare Pages builds sometimes run without Vite environment variables;
 * the production fallback keeps the live reader connected in that case.
 */
const DEFAULT_PRODUCTION_URL = 'https://lmvvilcrnbjezzltgegz.supabase.co'
const DEFAULT_PRODUCTION_PUBLISHABLE_KEY = 'sb_publishable_NBfZ9Sqmx2cblkHG4wYX3A_K5LF3dwT'

function isValidBrowserKey(value) {
  const key = String(value || '').trim()
  return /^sb_publishable_[A-Za-z0-9_-]{20,}$/.test(key) ||
    (key.length >= 100 && /^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(key))
}

export function resolveSupabaseConfig(env = {}) {
  let url = String(env.VITE_SUPABASE_URL || '').trim()
  let key = String(env.VITE_SUPABASE_PUBLISHABLE_KEY || env.VITE_SUPABASE_ANON_KEY || '').trim()

  // Use the matching production pair only when the production project URL is
  // absent or already points at this project. Never pair its key with a
  // different custom Supabase project URL.
  if (env.PROD === true) {
    if (!url) {
      url = DEFAULT_PRODUCTION_URL
      key = DEFAULT_PRODUCTION_PUBLISHABLE_KEY
    } else if (url.replace(/\/$/, '') === DEFAULT_PRODUCTION_URL && !isValidBrowserKey(key)) {
      key = DEFAULT_PRODUCTION_PUBLISHABLE_KEY
    }
  }

  if (!url || !key) return { ready: false, reason: 'missing', url: '', key: '' }
  if (!isValidBrowserKey(key)) return { ready: false, reason: 'invalid-key', url: '', key: '' }

  try {
    const parsed = new URL(url)
    const loopbackHosts = new Set(['localhost', '127.0.0.1', '[::1]'])
    const localStagingAllowed = env.DEV === true &&
      String(env.VITE_LOCAL_STAGING || '').toLowerCase() === 'true' &&
      parsed.protocol === 'http:' &&
      loopbackHosts.has(parsed.hostname) &&
      parsed.port === '54321'
    if (parsed.protocol !== 'https:' && !localStagingAllowed) {
      return { ready: false, reason: 'https-required', url: '', key: '' }
    }
  } catch {
    return { ready: false, reason: 'invalid-url', url: '', key: '' }
  }

  return { ready: true, reason: '', url, key }
}
