import { cleanFeedText } from '../_shared/feedText.mjs'
// THE PRIME MEDIA — NEWS AUTOMATION
// Supabase Edge Functions > news-automation > index.ts
// Copy this entire file into the Supabase function editor.
// Admin-only RSS ingestion. Never approves or publishes articles.

import 'jsr:@supabase/functions-js/edge-runtime.d.ts'
import { createClient } from 'npm:@supabase/supabase-js@2'
import { XMLParser } from 'npm:fast-xml-parser@4.5.3'
import { resolveRegisteredArticle, publisherFeedExcerpt, feedPublicationTimestamp, shouldRefreshFeedExcerpt } from '../_shared/publishingFeedIntake.mjs'

type FeedItem = Record<string, unknown>
type Source = { id: string; name: string; feed_url: string; source_homepage: string; notes?: string | null; full_text_research_allowed: boolean; commercial_republication_allowed: boolean; image_reuse_allowed: boolean; rights_reference: string | null; rights_status: string }

// CORS is an origin boundary, not an authorization mechanism. The request
// still requires a verified Supabase session and an administrator profile.
function allowedOrigins(): string[] {
  const local = [
    'https://the-prime-media.pages.dev',
    'https://98b5f7b5.the-prime-media.pages.dev',
    'https://the-prime-media.netlify.app', 'https://prime-media-c8eefc.netlify.app', 'http://localhost:5173',
    'http://127.0.0.1:5173',
    'http://localhost:5199',
    'http://127.0.0.1:5199'
  ]
  const configured = (Deno.env.get('NEWSROOM_ADMIN_ORIGIN') || '')
    .split(',')
    .map(value => value.trim().replace(/\/$/, ''))
    .filter(Boolean)
  return [...new Set([...local, ...configured])]
}

function corsHeaders(origin: string): HeadersInit {
  const allowed = allowedOrigins()
  return {
    ...(origin && allowed.includes(origin) ? { 'Access-Control-Allow-Origin': origin } : {}),
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info, x-supabase-api-version, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version, x-supabase-client-version',
    'Access-Control-Max-Age': '300',
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Vary': 'Origin'
  }
}

function respond(origin: string, status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders(origin) })
}

function constantTimeEquals(left: string, right: string): boolean {
  if (!left || !right || left.length !== right.length) return false
  let difference = 0
  for (let index = 0; index < left.length; index++) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index)
  }
  return difference === 0
}

function isPrivateV4(ip: string): boolean {
  const a = ip.split('.').map(Number)
  if (a.length !== 4 || a.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return true
  return a[0] === 0 || a[0] === 10 || a[0] === 127 || a[0] >= 224 ||
    (a[0] === 169 && a[1] === 254) || (a[0] === 172 && a[1] >= 16 && a[1] <= 31) ||
    (a[0] === 192 && a[1] === 168) || (a[0] === 100 && a[1] >= 64 && a[1] <= 127) ||
    (a[0] === 192 && a[1] === 0) || (a[0] === 198 && a[1] >= 18 && a[1] <= 19)
}

async function publiclyResolved(host: string): Promise<boolean> {
  try {
    const [v4, v6] = await Promise.all([
      Deno.resolveDns(host, 'A').catch(() => [] as string[]),
      Deno.resolveDns(host, 'AAAA').catch(() => [] as string[])
    ])
    if (!v4.length && !v6.length) return false
    if (v4.some(isPrivateV4)) return false
    if (v6.some(ip => {
      const value = ip.toLowerCase()
      return value === '::' || value === '::1' || value.startsWith('fc') || value.startsWith('fd') ||
        /^fe[89ab]/.test(value) || value.startsWith('::ffff:')
    })) return false
    return true
  } catch {
    return false
  }
}

function clean(value: unknown, max = 500): string {
  const input = value && typeof value === 'object'
    ? (value as Record<string, unknown>)['#text'] ?? ''
    : value
  return String(input ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
}

function publicHttpsUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 2048) return null
  try {
    const parsed = new URL(value.trim())
    const hostname = parsed.hostname.toLowerCase().replace(/\.$/, '')
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port) return null
    if (!hostname.includes('.') || hostname === 'localhost') return null
    if (hostname.endsWith('.local') || hostname.endsWith('.internal') || hostname.endsWith('.localhost')) return null
    if (/^[\d.]+$/.test(hostname) || hostname.startsWith('[')) return null
    return parsed.toString()
  } catch {
    return null
  }
}

function articleLink(item: FeedItem): string {
  if (typeof item.link === 'string') return item.link
  const list = Array.isArray(item.link) ? item.link : item.link ? [item.link] : []
  for (const raw of list) {
    if (raw && typeof raw === 'object') {
      const link = raw as FeedItem
      if (link['@_rel'] === 'alternate' && typeof link['@_href'] === 'string') return link['@_href']
      if (typeof link['#text'] === 'string' && link['#text'].trim()) return link['#text']
    }
  }
  for (const raw of list) {
    if (raw && typeof raw === 'object' && typeof (raw as FeedItem)['@_href'] === 'string') {
      return (raw as FeedItem)['@_href'] as string
    }
  }
  return ''
}

function extractFeedItems(xml: string): FeedItem[] {
  const parser = new XMLParser({ ignoreAttributes: false, trimValues: true, processEntities: false })
  const parsed = parser.parse(xml) as FeedItem
  const rss = parsed?.rss as FeedItem | undefined
  const channel = rss?.channel as FeedItem | undefined
  const atom = parsed?.feed as FeedItem | undefined
  const raw = channel?.item ?? atom?.entry ?? []
  return (Array.isArray(raw) ? raw : [raw]).filter(
    (item): item is FeedItem => !!item && typeof item === 'object'
  )
}

// These helpers extract material supplied directly by an RSS/Atom feed.
// They do not scrape publisher pages or bypass access restrictions.
function feedText(value: unknown, limit = 100_000): string {
  const raw = value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)['#text'] ?? ''
    : value
  return typeof raw === 'string' ? raw.slice(0, limit) : ''
}

function articleBodyFromFeed(item: FeedItem): string {
  const html = feedText(item['content:encoded'] ?? item.content, 100_000)
  // Store a readable plain-text copy. Never render feed HTML directly in React.
  return html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<(?:br|\/p|\/div|\/h[1-6]|\/li)\b[^>]*>/gi, '\n')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/[ \t]+/g, ' ').replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n').trim().slice(0, 60_000)
}

function pmDecodeHtml(value: string): string {
  return String(value || '')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#x([0-9a-f]+);/gi, (m, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#([0-9]+);/g, (m, n) => String.fromCodePoint(parseInt(n, 10)))
}

function pmImageUrl(value: unknown, base: string): string | null {
  if (typeof value !== 'string' || !value.trim()) return null
  try {
    const url = new URL(pmDecodeHtml(value.trim()), base)
    if (url.protocol === 'http:') url.protocol = 'https:'
    return publicHttpsUrl(url.href)
  } catch {
    return null
  }
}

function pmIsBadImage(value: string): boolean {
  try {
    return /(?:logo|icon|sprite|pixel|avatar|favicon|placeholder|badge|spacer)/i
      .test(new URL(value).pathname)
  } catch {
    return true
  }
}

function pmAttribute(tag: string, name: string): string {
  const match = tag.match(new RegExp(
    `\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'
  ))
  return pmDecodeHtml(match?.[1] ?? match?.[2] ?? match?.[3] ?? '')
}

function pmHtmlImages(html: string, base: string): string[] {
  const decoded = pmDecodeHtml(html)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gi, '$1')

  const priority: string[] = []
  const ordinary: string[] = []

  const add = (target: string[], raw: string) => {
    const url = pmImageUrl(raw, base)
    if (url && !pmIsBadImage(url)) target.push(url)
  }

  for (const tag of decoded.match(/<meta\b[^>]*>/gi) || []) {
    const key = (pmAttribute(tag, 'property') ||
      pmAttribute(tag, 'name')).toLowerCase()

    if (['og:image', 'og:image:url', 'twitter:image',
      'twitter:image:src'].includes(key)) {
      add(priority, pmAttribute(tag, 'content'))
    }
  }

  for (const tag of decoded.match(/<img\b[^>]*>/gi) || []) {
    add(ordinary, pmAttribute(tag, 'src'))
    add(ordinary, pmAttribute(tag, 'data-src'))
    add(ordinary, pmAttribute(tag, 'data-original'))

    const srcset = pmAttribute(tag, 'srcset')
    for (const item of srcset.split(',')) {
      const candidate = item.trim().split(/\s+/)[0]
      if (candidate) add(ordinary, candidate)
    }
  }

  return [...new Set([...priority, ...ordinary])].slice(0, 8)
}

function imageCandidatesFromFeed(item: FeedItem, articleUrl: string): string[] {
  const candidates: string[] = []

  const add = (entry: unknown) => {
    if (typeof entry === 'string') {
      const url = pmImageUrl(entry, articleUrl)
      if (url && !pmIsBadImage(url)) candidates.push(url)
      return
    }

    if (!entry || typeof entry !== 'object') return

    const object = entry as Record<string, unknown>
    const type = String(object['@_type'] ?? object.type ?? '').toLowerCase()

    if (type && !type.startsWith('image/')) return

    const raw = object['@_url'] ?? object['@_href'] ??
      object['@_src'] ?? object.url ?? object['#text']

    if (typeof raw === 'string') {
      const url = pmImageUrl(raw, articleUrl)
      if (url && !pmIsBadImage(url)) candidates.push(url)
    }
  }

  for (const field of ['media:content', 'media:thumbnail', 'enclosure']) {
    const raw = item[field]
    for (const entry of (Array.isArray(raw) ? raw : [raw])) add(entry)
  }

  for (const field of ['description', 'summary', 'content:encoded', 'content']) {
    const html = feedText(item[field], 100_000)
    if (html) {
      candidates.push(...pmHtmlImages(html, articleUrl))
    }
  }

  return [...new Set(candidates)].slice(0, 8)
}

async function imageCandidatesFromArticlePage(articleUrl: string): Promise<string[]> {
  let currentUrl = pmImageUrl(articleUrl, articleUrl)
  if (!currentUrl) return []

  for (let hop = 0; hop <= 3; hop++) {
    const host = new URL(currentUrl).hostname
    if (!await publiclyResolved(host)) return []

    try {
      const response = await fetch(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(9000),
        headers: { Accept: 'text/html,application/xhtml+xml;q=0.9' }
      })

      if ([301, 302, 303, 307, 308].includes(response.status)) {
        if (hop === 3) return []

        const location = response.headers.get('location')
        if (!location) return []

        const next = pmImageUrl(location, currentUrl)
        if (!next) return []

        currentUrl = next
        continue
      }

      if (!response.ok) return []

      const contentType = String(response.headers.get('content-type') || '')
      if (!/text\/html|application\/xhtml\+xml/i.test(contentType)) return []

      const html = await readLimited(response, 1_000_000)
      return pmHtmlImages(html, currentUrl)
    } catch {
      return []
    }
  }

  return []
}
async function readLimited(response: Response, limitBytes = 1_500_000): Promise<string> {
  const reader = response.body?.getReader()
  if (!reader) throw new Error('Feed response was empty')
  const parts: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > limitBytes) throw new Error('RSS feed exceeds the 1.5 MB limit')
      parts.push(value)
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
  const combined = new Uint8Array(total)
  let position = 0
  for (const part of parts) {
    combined.set(part, position)
    position += part.byteLength
  }
  return new TextDecoder().decode(combined)
}

Deno.serve(async (request: Request): Promise<Response> => {
  const origin = request.headers.get('Origin') || ''
  if (origin && !allowedOrigins().includes(origin)) {
    return respond(origin, 403, { error: 'Browser origin not allowed. Configure NEWSROOM_ADMIN_ORIGIN for the deployed website.' })
  }
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders(origin) })
  }
  if (request.method !== 'POST') return respond(origin, 405, { error: 'POST required' })

  const cronSecret = Deno.env.get('NEWSROOM_CRON_SECRET') || ''
  const suppliedCronSecret = request.headers.get('x-newsroom-cron-secret') || ''
  const scheduledRequest = cronSecret.length >= 32 &&
    constantTimeEquals(suppliedCronSecret, cronSecret)

  const supabaseUrl = Deno.env.get('SUPABASE_URL')
  const userKey = Deno.env.get('SUPABASE_ANON_KEY') || Deno.env.get('SUPABASE_PUBLISHABLE_KEY')
  const adminKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')

  if (!supabaseUrl || !adminKey || (!scheduledRequest && !userKey)) {
    console.error('news-automation: missing Supabase server environment variables')
    return respond(origin, 503, { error: 'Function configuration incomplete', hint: 'Check SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY in Edge Function environment' })
  }

  // This client is created only inside the Edge Function. Browser requests must
  // pass the administrator identity check below; scheduled requests must pass
  // the separate high-entropy cron secret and the database lease RPC.
  const db = createClient(supabaseUrl, adminKey, {
    auth: { autoRefreshToken: false, persistSession: false }
  })

  let scheduledRun = false

  try {
    if (scheduledRequest) {
      const { data: claimed, error: claimError } = await db.rpc(
        'newsroom_claim_scheduled_rss_fetch'
      )

      if (claimError) {
        console.error('news-automation: scheduled fetch claim failed', claimError.message)
        return respond(origin, 500, { error: 'Could not claim the scheduled RSS run.' })
      }

      if (claimed !== true) {
        return respond(origin, 200, {
          skipped: true,
          scheduled: true,
          message: 'Scheduled RSS fetch was not due or is already running.'
        })
      }

      scheduledRun = true
    } else {
      const bearer = request.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1]
      if (!bearer) {
        return respond(origin, 401, { error: 'Sign in as an administrator before fetching news' })
      }

      const userClient = createClient(supabaseUrl, userKey!, {
        auth: { autoRefreshToken: false, persistSession: false }
      })

      const { data: userData, error: userError } = await userClient.auth.getUser(bearer)
      if (
        userError ||
        !userData.user ||
        userData.user.is_anonymous === true ||
        userData.user.app_metadata?.provider === 'anonymous'
      ) {
        console.error('news-automation: user verification failed', userError?.message || 'no user')
        return respond(origin, 401, { error: 'Invalid or expired administrator session. Sign out and sign in again.' })
      }

      const { data: profile, error: profileError } = await db
        .from('profiles')
        .select('role')
        .eq('id', userData.user.id)
        .maybeSingle()

      if (profileError) {
        console.error('news-automation: profile lookup', profileError.message)
        return respond(origin, 500, { error: 'Unable to verify administrator role', code: profileError.code || 'PROFILE_LOOKUP' })
      }

      if (profile?.role !== 'admin') {
        return respond(origin, 403, { error: 'Administrator access required' })
      }
    }

    const { data: settings, error: settingsError } = await db
      .from('newsroom_automation_settings')
      .select('id,automation_enabled')
      .eq('id', 1)
      .maybeSingle()
    if (settingsError) {
      if (scheduledRun) {
        await db.rpc('newsroom_finish_scheduled_rss_fetch', { p_success: false })
      }
      console.error('news-automation: settings query', settingsError.message, settingsError.details)
      return respond(origin, 500, { error: 'Could not load automation settings', code: settingsError.code || 'SETTINGS_QUERY' })
    }
    if (!settings) {
      if (scheduledRun) {
        await db.rpc('newsroom_finish_scheduled_rss_fetch', { p_success: false })
      }
      return respond(origin, 404, { error: 'Automation settings row with id=1 was not found' })
    }
    if (!settings.automation_enabled) {
      if (scheduledRun) {
        await db.rpc('newsroom_finish_scheduled_rss_fetch', { p_success: false })
      }
      return respond(origin, 409, { error: 'Enable and save RSS fetching first' })
    }

    const { data: sources, error: sourcesError } = await db
      .from('newsroom_news_sources')
      .select('id,name,feed_url,source_homepage,full_text_research_allowed,commercial_republication_allowed,image_reuse_allowed,rights_reference,rights_status')
      .eq('enabled', true)
      .eq('usage_permission', 'approved')
      .eq('source_type', 'rss')
      .neq('rights_status','revoked')
      .order('research_priority', { ascending: true }).order('id')
      .limit(20)
    if (sourcesError) {
      if (scheduledRun) {
        await db.rpc('newsroom_finish_scheduled_rss_fetch', { p_success: false })
      }
      console.error('news-automation: sources query', sourcesError.message)
      return respond(origin, 500, { error: 'Could not load approved RSS sources', code: sourcesError.code || 'SOURCES_QUERY' })
    }

    const report = {
      sources_eligible: sources?.length ?? 0,
      sources_checked: 0,
      queued: 0,
      duplicates: 0,
      excerpts_refreshed: 0,
      skipped: 0,
      stale_skipped: 0,
      enriched: 0,
      enrichment_unavailable: 0,
      errors: [] as string[]
    }

    let pageLookups = 0

    // Bounded parallel source lanes prevent one slow feed from starving every later publisher.
    const collectSource = async (source: Source) => {
      let sourcePageLookups = 0
      const feedUrl = publicHttpsUrl(source.feed_url)
      if (!feedUrl) {
        report.errors.push(source.name + ': invalid public HTTPS feed URL')
        return
      }
      try {
        const feedHost = new URL(feedUrl).hostname
        if (!await publiclyResolved(feedHost)) throw new Error('Feed host did not resolve exclusively to public addresses')
        const response = await fetch(feedUrl, {
          method: 'GET',
          redirect: 'error',
          signal: AbortSignal.timeout(12000),
          headers: { Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml', 'Accept-Language': 'en-US,en;q=0.9', 'User-Agent': 'PrimeMediaNewsroom/2.2 (+https://the-prime-media.netlify.app; RSS feed reader)' }
        })
        if (!response.ok) throw new Error('RSS returned HTTP ' + response.status)
        const xml = await readLimited(response)
        const items = extractFeedItems(xml).slice(0, 25)
        if (items.length === 0) throw new Error('Feed had no RSS or Atom entries')
        report.sources_checked++

        for (const item of items) {
          const title = cleanFeedText(item.title, 500)
          const originalUrl = resolveRegisteredArticle(articleLink(item),source.source_homepage)
          if (!title || !originalUrl) {
            report.skipped++
            continue
          }
          const timestamp = feedPublicationTimestamp(item)
          const ageMs = Number.isFinite(timestamp) ? Date.now() - timestamp : Infinity
          if (!Number.isFinite(timestamp) || ageMs > 72 * 60 * 60_000 || ageMs < 0) {
            report.skipped++
            report.stale_skipped++
            continue
          }
          const externalId = clean(item.guid ?? item.id, 500) || originalUrl
          // Only explicit publisher-supplied summaries count as RSS excerpts.
          // Do not fall back to unrestricted full article content:encoded.
          const sourceExcerpt = publisherFeedExcerpt(item)
          // Full-text and images are kept private and are only stored when the
          // source record explicitly documents permission for those uses.
          const rightsEvidence = Boolean(String(source.rights_reference || '').trim()) && ['approved','partial'].includes(source.rights_status)
          const fullTextApproved = rightsEvidence && source.full_text_research_allowed === true && source.commercial_republication_allowed === true
          const imagesApproved = rightsEvidence && source.image_reuse_allowed === true
          const fullBody = fullTextApproved ? articleBodyFromFeed(item) : ''
          const feedImages = imageCandidatesFromFeed(item, originalUrl)

          let images = feedImages

          if (!images.length && pageLookups < 8 && sourcePageLookups < 2) {
            pageLookups++
            sourcePageLookups++
            images = await imageCandidatesFromArticlePage(originalUrl)
          }
          const baseRow = {
            source_id: source.id,
            source_name: source.name,
            external_id: externalId,
            original_url: originalUrl,
            title,
            source_excerpt: sourceExcerpt,
            source_published_at: Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null,
            review_status: 'pending',
            attribution_text: 'Source: ' + source.name + ' — ' + originalUrl,
            source_full_text: fullBody || null,
            source_images: images,
            full_text_permission: fullTextApproved ? 'approved' : 'not_approved',
            image_permission: imagesApproved ? 'approved' : 'not_approved'
          }
          const { error: insertError } = await db
            .from('newsroom_ingestion_queue')
            .insert(baseRow)
          if (!insertError && (fullBody || images.length)) report.enriched++

          if (!insertError) report.queued++
          else if (insertError.code === '23505') {
            report.duplicates++

            // Refresh only a same-story, longer publisher RSS summary. Never
            // touch an edited/research-ready/published item or overwrite text.
            if (sourceExcerpt.length > 20) {
              const {data: previous, error: lookupError} = await db.from('newsroom_ingestion_queue')
                .select('id,source_excerpt,source_published_at').eq('source_id',source.id)
                .eq('original_url',originalUrl).eq('review_status','pending')
                .is('reviewed_by',null).is('reviewed_at',null)
                .is('published_article_id',null).is('rewritten_draft',null)
                .eq('research_editorial_done',false).in('research_status',['pending','held']).maybeSingle()
              if (lookupError) console.warn('RSS excerpt lookup failed:',lookupError.message)
              if (previous && Date.parse(String(previous.source_published_at||''))===timestamp && shouldRefreshFeedExcerpt(previous.source_excerpt,sourceExcerpt)) {
                let update=db.from('newsroom_ingestion_queue').update({source_excerpt:sourceExcerpt,research_next_attempt_at:null})
                  .eq('id',previous.id).eq('review_status','pending')
                  .is('reviewed_by',null).is('reviewed_at',null)
                  .is('published_article_id',null).is('rewritten_draft',null)
                  .eq('research_editorial_done',false).in('research_status',['pending','held'])
                update=previous.source_excerpt==null ? update.is('source_excerpt',null) : update.eq('source_excerpt',previous.source_excerpt)
                const {data: changed,error: refreshError}=await update.select('id')
                if(refreshError) console.warn('RSS excerpt refresh failed:',refreshError.message)
                else report.excerpts_refreshed+=changed?.length||0
              }
            }

            if (images.length) {
              const { data: updated, error: updateError } = await db
                .from('newsroom_ingestion_queue')
                .update({ source_images: images })
                .eq('source_id', source.id)
                .eq('original_url', originalUrl)
                .eq('review_status', 'pending')
                .is('published_article_id', null)
                .or('source_images.is.null,source_images.eq.[]')
                .select('id')

              if (updateError) {
                console.error('Source image refresh failed', updateError.message)
              } else if (updated?.length) {
                report.enriched += updated.length
              }
            }
          }
          else {
            console.error('news-automation: queue insert', insertError.message)
            report.errors.push(source.name + ': queue insert failed (' + (insertError.code || 'unknown') + ')')
            break
          }
        }
      } catch (error) {
        const detail = error instanceof Error ? error.message : 'Unknown feed error'
        console.error('news-automation: RSS source', source.name, detail)
        report.errors.push(source.name + ': ' + detail)
      }
    }
    const registeredSources=(sources??[]) as Source[]
    for(let offset=0;offset<registeredSources.length;offset+=3) await Promise.all(registeredSources.slice(offset,offset+3).map(collectSource))

    if (scheduledRun) {
      const { error: finishError } = await db.rpc(
        'newsroom_finish_scheduled_rss_fetch',
        { p_success: true }
      )
      if (finishError) {
        throw new Error('RSS collection completed but its schedule record could not be saved.')
      }
    }

    return respond(origin, 200, {
      ...report,
      scheduled: scheduledRun,
      message: 'RSS fetching completed. All new stories remain pending review; nothing was approved or published.'
    })
  } catch (error) {
    if (scheduledRun) {
      try {
        await db.rpc(
          'newsroom_finish_scheduled_rss_fetch',
          { p_success: false }
        )
      } catch {
        console.error('news-automation: scheduled fetch lease will expire automatically')
      }
    }

    console.error('news-automation: unexpected error', error instanceof Error ? error.message : String(error))
    return respond(origin, 500, { error: 'Unexpected news automation error. See Edge Function logs.' })
  }
})

