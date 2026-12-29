import 'jsr:@supabase/functions-js/edge-runtime.d.ts'
import { createClient } from 'npm:@supabase/supabase-js@2'

function allowedOrigins(): string[] {
  const local = [
    'https://the-prime-media.pages.dev',
    'https://98b5f7b5.the-prime-media.pages.dev','https://the-prime-media.netlify.app', 'https://prime-media-c8eefc.netlify.app', 'http://localhost:5173', 'http://127.0.0.1:5173', 'http://localhost:5199', 'http://127.0.0.1:5199']
  const configured = (Deno.env.get('NEWSROOM_ADMIN_ORIGIN') || '').split(',').map(value => value.trim().replace(/\/$/, '')).filter(Boolean)
  return [...new Set([...local, ...configured])]
}

function corsHeaders(origin: string): HeadersInit {
  return {
    ...(origin && allowedOrigins().includes(origin) ? { 'Access-Control-Allow-Origin': origin } : {}),
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info, x-supabase-api-version, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version, x-supabase-client-version',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Max-Age': '300',
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Vary': 'Origin'
  }
}

function reply(origin: string, status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders(origin) })
}

const CC_LICENSES = new Set([
  'https://creativecommons.org/publicdomain/mark/1.0/',
  'https://creativecommons.org/publicdomain/zero/1.0/',
  'https://creativecommons.org/licenses/by/1.0/',
  'https://creativecommons.org/licenses/by/2.0/',
  'https://creativecommons.org/licenses/by/2.5/',
  'https://creativecommons.org/licenses/by/3.0/',
  'https://creativecommons.org/licenses/by/4.0/',
  'https://creativecommons.org/licenses/by-sa/1.0/',
  'https://creativecommons.org/licenses/by-sa/2.0/',
  'https://creativecommons.org/licenses/by-sa/2.5/',
  'https://creativecommons.org/licenses/by-sa/3.0/',
  'https://creativecommons.org/licenses/by-sa/4.0/'
])

async function searchOpenverse(query: string, db: ReturnType<typeof createClient>) {
  const params = new URLSearchParams({
    q: query,
    page_size: '24',
    category: 'photograph',
    license: 'by,by-sa,cc0,pdm',
    mature: 'false'
  })
  const { data: providerState, error: stateError } = await db
    .from('newsroom_image_provider_state')
    .select('cooldown_until,failure_count')
    .eq('provider','Openverse')
    .maybeSingle()
  if (stateError) throw new Error('Could not check Openverse provider cooldown: ' + stateError.message)
  const cooldownAt = providerState?.cooldown_until ? Date.parse(providerState.cooldown_until) : 0
  if (cooldownAt > Date.now()) throw new Error('Openverse cooling down until ' + new Date(cooldownAt).toISOString())

  const response = await fetch('https://api.openverse.org/v1/images/?' + params.toString(), {
    method: 'GET',
    redirect: 'error',
    signal: AbortSignal.timeout(20000),
    headers: {
      Accept: 'application/json',
      'User-Agent': 'PrimeMediaNewsroom/2.3 (+https://the-prime-media.netlify.app; licensed image search)'
    }
  })
  if (!response.ok) {
    if (response.status === 429 || response.status === 503) {
      const failures = Number(providerState?.failure_count || 0) + 1
      const retryAfter = response.headers.get('retry-after')
      const seconds = Number(retryAfter)
      const retryMs = Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : 0
      const delay = Math.max(retryMs, Math.min(6 * 60 * 60_000, 15 * 60_000 * (2 ** Math.min(5, failures - 1))))
      const now = new Date()
      const { error: saveError } = await db.from('newsroom_image_provider_state').upsert({
        provider:'Openverse',
        cooldown_until:new Date(now.getTime()+delay).toISOString(),
        failure_count:failures,
        last_status:response.status,
        last_error:'HTTP '+response.status,
        last_attempt_at:now.toISOString(),
        updated_at:now.toISOString()
      })
      if (saveError) throw new Error('Could not persist Openverse cooldown: '+saveError.message)
    }
    throw new Error('Openverse image search returned HTTP ' + response.status)
  }
  const payload = await response.json()
  const payloadError = payload && typeof payload === 'object'
    ? [payload.error, payload.detail, payload.message].map(value => typeof value === 'string' ? value : value ? JSON.stringify(value) : '').filter(Boolean).join(' ')
    : ''
  if (/overloaded|rate.?limit|too many requests|429|quota/i.test(payloadError)) {
    const failures = Number(providerState?.failure_count || 0) + 1
    const exponential = Math.min(6 * 60 * 60_000, 15 * 60_000 * (2 ** Math.min(5, failures - 1)))
    const retryMatch = payloadError.match(/retry after (\d+)\s*(seconds?|minutes?)/i)
    const retryMs = retryMatch ? Number(retryMatch[1]) * (/minute/i.test(retryMatch[2]) ? 60_000 : 1_000) : 0
    const now = new Date()
    const { error: saveError } = await db.from('newsroom_image_provider_state').upsert({
      provider:'Openverse',cooldown_until:new Date(now.getTime()+Math.max(exponential,retryMs)).toISOString(),
      failure_count:failures,last_status:429,last_error:payloadError.slice(0,500),
      last_attempt_at:now.toISOString(),updated_at:now.toISOString()
    })
    if (saveError) throw new Error('Could not persist Openverse catalogue cooldown: '+saveError.message)
    throw new Error('Openverse provider-wide cooldown recorded: '+payloadError)
  }
  const { error: clearError } = await db.from('newsroom_image_provider_state').upsert({
    provider:'Openverse',cooldown_until:null,failure_count:0,last_status:response.status,
    last_error:null,last_attempt_at:new Date().toISOString(),updated_at:new Date().toISOString()
  })
  if (clearError) throw new Error('Could not clear Openverse cooldown: '+clearError.message)
  const images: Array<Record<string, unknown>> = []
  for (const row of Array.isArray(payload.results) ? payload.results : []) {
    const url = safeHttps(row.url)
    const page = safeHttps(row.foreign_landing_url || row.source)
    const license = String(row.license || '').toLowerCase()
    const version = String(row.license_version || '').toLowerCase()
    const licenseUrl = safeHttps(row.license_url)
    const expectedPath = license === 'pdm'
      ? 'https://creativecommons.org/publicdomain/mark/1.0/'
      : license === 'cc0'
        ? 'https://creativecommons.org/publicdomain/zero/1.0/'
        : license === 'by' || license === 'by-sa'
          ? 'https://creativecommons.org/licenses/' + license + '/' + version + '/'
          : ''
    if (!url || !page || !licenseUrl || !expectedPath || licenseUrl !== expectedPath || !CC_LICENSES.has(licenseUrl)) continue
    images.push({
      url,
      page,
      description: String(row.title || row.description || '').slice(0, 300),
      title: String(row.title || '').slice(0, 300),
      creator: String(row.creator || '').slice(0, 160),
      license: license === 'pdm' ? 'Public domain' : license === 'cc0' ? 'CC0 1.0' : (license === 'by' ? 'CC BY ' : 'CC BY-SA ') + version,
      license_url: licenseUrl,
      width: Number.isFinite(Number(row.width)) ? Number(row.width) : null,
      height: Number.isFinite(Number(row.height)) ? Number(row.height) : null,
      provider: 'Openverse'
    })
    if (images.length >= 12) break
  }
  return images
}

function safeHttps(raw: unknown): string {
  try {
    if (typeof raw !== 'string' || raw.length > 2000) return ''
    const url = new URL(raw)
    const host = url.hostname.toLowerCase()
    if (
      url.protocol !== 'https:' || url.username || url.password || url.port ||
      !host.includes('.') || /^[\d.]+$/.test(host) || host.endsWith('.') ||
      /\.(localhost|local|internal|test|invalid|lan|home|onion)$/.test(host)
    ) return ''
    return url.href
  } catch { return '' }
}

Deno.serve(async request => {
  const origin = request.headers.get('Origin') || ''
  if (origin && !allowedOrigins().includes(origin)) {
    return reply(origin, 403, { error: 'Browser origin not allowed. Configure NEWSROOM_ADMIN_ORIGIN for the deployed website.' })
  }
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(origin) })
  if (request.method !== 'POST') return reply(origin, 405, { error: 'POST required.' })

  try {
    const token = request.headers.get('Authorization')?.match(/^Bearer\s+(.+)$/i)?.[1]
    if (!token) return reply(origin, 401, { error: 'Sign in again.' })

    const root = Deno.env.get('SUPABASE_URL')
    const anon = Deno.env.get('SUPABASE_ANON_KEY') || Deno.env.get('SUPABASE_PUBLISHABLE_KEY')
    const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
    if (!root || !anon || !service) {
      return reply(origin, 503, { error: 'Image search configuration is incomplete.' })
    }

    const user = createClient(root, anon, { auth: { persistSession: false, autoRefreshToken: false } })
    const { data: auth, error: authError } = await user.auth.getUser(token)
    if (
      authError || !auth.user || auth.user.is_anonymous === true ||
      auth.user.app_metadata?.provider === 'anonymous'
    ) return reply(origin, 401, { error: 'Session expired or reader-only sessions cannot use newsroom image search.' })

    const db = createClient(root, service, { auth: { persistSession: false, autoRefreshToken: false } })
    const { data: profile, error: profileError } = await db
      .from('profiles').select('role').eq('id', auth.user.id).maybeSingle()
    if (profileError || profile?.role !== 'admin') {
      return reply(origin, 403, { error: 'Administrator access required.' })
    }

    const body = await request.json().catch(() => ({}))
    const query = typeof body.query === 'string' ? body.query.trim() : ''
    if (query.length < 3 || query.length > 180) {
      return reply(origin, 400, { error: 'Search terms must be 3–180 characters.' })
    }

    const images = await searchOpenverse(query, db)
    return reply(origin, 200, {
      ok: true,
      images,
      provider: 'Openverse',
      fallback_used: false,
      attribution_required: true,
      licence_filter: ['CC BY', 'CC BY-SA', 'CC0', 'Public Domain']
    })
  } catch (error) {
    console.error('news-image-search:', error instanceof Error ? error.message : 'unknown error')
    return reply(origin, 502, { error: 'Image search failed; try another provider.' })
  }
})
