import { createClient } from '@supabase/supabase-js'
import { resolveSupabaseConfig } from './lib/supabaseConfig.mjs'

const config = resolveSupabaseConfig(import.meta.env)

export const supabase = config.ready
  ? createClient(config.url, config.key, {
      auth: {
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: true
      }
    })
  : null

export const supabaseReady = Boolean(supabase)

// Password-reset links must be verified in an isolated client. This prevents
// URL credentials from replacing or persisting over an existing newsroom session.
export const createRecoveryClient = () => config.ready
  ? createClient(config.url, config.key, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
    })
  : null


if (!supabaseReady) {
  console.warn(
    config.reason === 'missing'
      ? '[Prime Media] Supabase is not configured. Public development preview is available; newsroom actions require .env.local.'
      : '[Prime Media] Supabase configuration is invalid. Use an HTTPS project URL and a publishable/anon key.'
  )
}
