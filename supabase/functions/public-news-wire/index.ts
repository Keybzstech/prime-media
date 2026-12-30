import { cleanFeedText } from '../_shared/feedText.mjs'
import 'jsr:@supabase/functions-js/edge-runtime.d.ts'
import { createClient } from 'npm:@supabase/supabase-js@2'

function allowedOrigins(): string[] {
  const local = ['https://the-prime-media.pages.dev', 'https://the-prime-media.netlify.app', 'https://prime-media-c8eefc.netlify.app', 'http://localhost:5173', 'http://127.0.0.1:5173', 'http://localhost:5199', 'http://127.0.0.1:5199']
  const configured = [
    ...(Deno.env.get('NEWSROOM_PUBLIC_ORIGIN') || '').split(','),
    ...(Deno.env.get('NEWSROOM_ADMIN_ORIGIN') || '').split(',')
  ].map(value => value.trim().replace(/\/$/, '')).filter(Boolean)
  return [...new Set([...local, ...configured])]
}

function corsHeaders(origin: string): HeadersInit {
  return {
    ...(origin && allowedOrigins().includes(origin) ? { 'Access-Control-Allow-Origin': origin } : {}),
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info, x-supabase-api-version',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Max-Age': '300',
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Vary': 'Origin'
  }
}

function reply(origin: string, status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders(origin) })
}

function safePublicHttps(raw: unknown): string {
  try {
    if (typeof raw !== 'string' || raw.length > 2048) return ''
    const url = new URL(raw)
    const host = url.hostname.toLowerCase()
    if (
      url.protocol !== 'https:' || url.username || url.password || url.port ||
      !host.includes('.') || /^[\d.]+$/.test(host) || host.endsWith('.') ||
      /\.(localhost|local|internal|test|invalid|lan|home|onion)$/.test(host)
    ) return ''
    url.hash = ''
    return url.href
  } catch { return '' }
}

Deno.serve(async request => {
  const origin = request.headers.get('Origin') || ''
  if (origin && !allowedOrigins().includes(origin)) {
    return reply(origin, 403, { error: 'Website origin is not configured for the public news wire.' })
  }
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(origin) })
  if (request.method !== 'GET') return reply(origin, 405, { error: 'GET required.' })

  try {
    const root = Deno.env.get('SUPABASE_URL')
    const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
    if (!root || !service) return reply(origin, 503, { error: 'Public news wire is not configured.' })

    const db = createClient(root, service, { auth: { persistSession: false, autoRefreshToken: false } })
    const { data: sources, error: sourceError } = await db
      .from('newsroom_news_sources')
      .select('id,name,source_homepage')
      .eq('public_wire_enabled', true)
      .eq('enabled', true)
      .eq('usage_permission', 'approved')
      .neq('rights_status', 'revoked')
      .eq('source_type', 'rss')
      .limit(100)
    if (sourceError) throw sourceError

    const sourceRows = sources || []
    if (!sourceRows.length) return reply(origin, 200, { items: [], refreshed_at: new Date().toISOString() })

    const sourceNames = new Map(sourceRows.map(source => [source.id, source]))
    const now = Date.now()
    const oldest = new Date(now - 72 * 60 * 60 * 1000).toISOString()
    const { data: queue, error: queueError } = await db
      .from('newsroom_ingestion_queue')
      .select('source_id,title,original_url,source_published_at,fetched_at,review_status')
      .in('source_id', sourceRows.map(source => source.id))
      .neq('review_status', 'rejected')
      .gte('source_published_at', oldest)
      .lte('source_published_at', new Date(now).toISOString())
      .order('source_published_at', { ascending: false, nullsFirst: false })
      .order('fetched_at', { ascending: false })
      .limit(40)
    if (queueError) throw queueError

    const items: Array<{ title: string; source: string; url: string; published_at: string | null; fetched_at: string | null }> = []
    const seen = new Set<string>()
    for (const row of queue || []) {
      const title = typeof row.title === 'string' ? cleanFeedText(row.title, 240) : ''
      const url = safePublicHttps(row.original_url)
      const registry = sourceNames.get(row.source_id)
      const source = String(registry?.name || '').trim().slice(0, 120)
      const homepage = safePublicHttps(registry?.source_homepage)
      if (!title || !url || !source || !homepage || seen.has(url)) continue
      if (new URL(url).hostname.replace(/^www\./, '') !== new URL(homepage).hostname.replace(/^www\./, '')) continue
      const published = Date.parse(String(row.source_published_at || ''))
      if (!Number.isFinite(published) || published > now || published < Date.parse(oldest)) continue
      seen.add(url)
      items.push({
        title,
        source,
        url,
        published_at: typeof row.source_published_at === 'string' ? row.source_published_at : null,
        fetched_at: typeof row.fetched_at === 'string' ? row.fetched_at : null
      })
      if (items.length >= 12) break
    }

    return reply(origin, 200, { items, refreshed_at: new Date().toISOString() })
  } catch (error) {
    console.error('public-news-wire:', error instanceof Error ? error.message : 'unknown error')
    return reply(origin, 502, { error: 'Live headlines are temporarily unavailable.' })
  }
})
