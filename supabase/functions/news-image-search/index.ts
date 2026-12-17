import 'jsr:@supabase/functions-js/edge-runtime.d.ts'
import { createClient } from 'npm:@supabase/supabase-js@2'

function allowedOrigins(): string[] {
  const local = ['http://localhost:5173', 'http://127.0.0.1:5173', 'http://localhost:5199', 'http://127.0.0.1:5199']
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
    const tavilyKey = Deno.env.get('TAVILY_API_KEY')?.trim() || ''
    if (!root || !anon) {
      return reply(origin, 503, { error: 'Secure image-search authentication is not configured.' })
    }

    const user = createClient(root, anon, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false, autoRefreshToken: false }
    })
    const { data: auth, error: authError } = await user.auth.getUser(token)
    if (
      authError || !auth.user || auth.user.is_anonymous === true ||
      auth.user.app_metadata?.provider === 'anonymous'
    ) return reply(origin, 401, { error: 'Session expired or reader-only sessions cannot use newsroom image search.' })

    const { data: canManageImages, error: accessError } = await user.rpc('prime_media_can_manage_images')
    if (accessError || canManageImages !== true) {
      return reply(origin, 403, { error: 'Image discovery is not included in this newsroom account’s permissions.' })
    }

    // Tavily is an optional enrichment provider. A missing key must never
    // block the free Wikimedia Commons and Openverse providers in the client.
    if (!tavilyKey) {
      return reply(origin, 200, {
        ok: true,
        images: [],
        provider: 'Tavily',
        provider_status: 'not_configured',
        message: 'Tavily is not configured. Free Commons and Openverse search remain available.'
      })
    }

    const body = await request.json().catch(() => ({}))
    const query = typeof body.query === 'string' ? body.query.trim() : ''
    if (query.length < 3 || query.length > 180) {
      return reply(origin, 400, { error: 'Search terms must be 3–180 characters.' })
    }

    const response = await fetch('https://api.tavily.com/search', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tavilyKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, search_depth: 'basic', max_results: 5, include_images: true, include_image_descriptions: true }),
      signal: AbortSignal.timeout(25000)
    })
    if (!response.ok) return reply(origin, 502, { error: `Tavily image search failed (HTTP ${response.status}).` })

    const payload = await response.json()
    const images: Array<{ url: string; page: string; description: string }> = []
    const add = (value: unknown, parent = '') => {
      const item = typeof value === 'string' ? { url: value } : value && typeof value === 'object' ? value as Record<string, unknown> : {}
      const imageUrl = safeHttps(item.url || item.image_url)
      if (!imageUrl || images.some(image => image.url === imageUrl) || images.length >= 12) return
      images.push({
        url: imageUrl,
        page: safeHttps(item.source_url || item.page_url || parent),
        description: typeof item.description === 'string' ? item.description.slice(0, 300) : ''
      })
    }

    for (const row of Array.isArray(payload.results) ? payload.results : []) {
      for (const item of Array.isArray(row.images) ? row.images : []) add(item, row.url)
    }
    for (const item of Array.isArray(payload.images) ? payload.images : []) add(item)

    return reply(origin, 200, { ok: true, images })
  } catch (error) {
    console.error('news-image-search:', error instanceof Error ? error.message : 'unknown error')
    return reply(origin, 502, { error: 'Image search failed; try another provider.' })
  }
})
