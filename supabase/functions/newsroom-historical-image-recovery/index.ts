import 'jsr:@supabase/functions-js/edge-runtime.d.ts'
import { createClient } from 'npm:@supabase/supabase-js@2'
import { checkProvider, checkCatalogue, deferProvider, MIN_RELEVANCE_SCORE, scorePhotoRelevance, historicalImageQueries } from '../_shared/scheduledPhotoDiscovery.mjs'
// The shared scorer and query builder keep browser and scheduled recovery decisions consistent.
// Candidates require distinct whole-word matches across the article headline and subject context;
// provider query overlap alone must never qualify an image for editorial review.

type Article = {
  attempt_id: string
  claim_token: string
  article_id: string
  title: string
  category?: string | null
  summary?: string | null
  excerpt?: string | null
  tags?: unknown
  published_at?: string | null
  slug?: string | null
  original_url?: string | null
  location?: string | null
  body?: string | null
}

type Candidate = {
  article_id: string
  provider: 'Wikimedia Commons' | 'Openverse'
  provider_id: string
  title: string
  description: string | null
  image_url: string
  thumbnail_url: string | null
  source_page: string
  creator: string | null
  licence: string
  licence_url: string | null
  width: number | null
  height: number | null
  relevance_score: number
  query_text: string
}

const MAX_BATCH_SIZE = 2
const MAX_CANDIDATES_PER_ARTICLE = 12
const PROVIDER_MIN_INTERVAL_MS = 1200

let nextProviderRequestAt = 0
let providerPacingQueue: Promise<void> = Promise.resolve()
const LICENSE_URLS: Record<string, string> = {
  'public domain': 'https://creativecommons.org/publicdomain/mark/1.0/',
  'cc0 1.0': 'https://creativecommons.org/publicdomain/zero/1.0/',
  'cc by 1.0': 'https://creativecommons.org/licenses/by/1.0/',
  'cc by 2.0': 'https://creativecommons.org/licenses/by/2.0/',
  'cc by 2.5': 'https://creativecommons.org/licenses/by/2.5/',
  'cc by 3.0': 'https://creativecommons.org/licenses/by/3.0/',
  'cc by 4.0': 'https://creativecommons.org/licenses/by/4.0/',
  'cc by-sa 1.0': 'https://creativecommons.org/licenses/by-sa/1.0/',
  'cc by-sa 2.0': 'https://creativecommons.org/licenses/by-sa/2.0/',
  'cc by-sa 2.5': 'https://creativecommons.org/licenses/by-sa/2.5/',
  'cc by-sa 3.0': 'https://creativecommons.org/licenses/by-sa/3.0/',
  'cc by-sa 4.0': 'https://creativecommons.org/licenses/by-sa/4.0/'
}

function response(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    }
  })
}

function constantTimeEqual(left: string, right: string): boolean {
  if (!left || !right || left.length !== right.length) return false
  let difference = 0
  for (let index = 0; index < left.length; index += 1) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index)
  }
  return difference === 0
}

function safeHttps(value: unknown): string {
  try {
    if (typeof value !== 'string' || value.length > 2000) return ''
    const url = new URL(value.trim())
    const host = url.hostname.toLowerCase()
    if (
      url.protocol !== 'https:' || url.username || url.password || url.port ||
      !host.includes('.') || /^[\d.]+$/.test(host) || host.endsWith('.') ||
      /\.(localhost|local|internal|test|invalid|lan|home|onion)$/.test(host)
    ) return ''
    return url.href
  } catch {
    return ''
  }
}

function plain(value: unknown, max = 500): string {
  return String(value ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;|&#x27;/gi, "'")
    .replace(/&#(\d+);/g, (_match, code) => {
      const point = Number(code)
      return Number.isInteger(point) && point >= 0 && point <= 0x10ffff ? String.fromCodePoint(point) : ' '
    })
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
}

function expectedLicenseUrl(label: string): string | null {
  return LICENSE_URLS[label.trim().toLowerCase()] || null
}

function validLicense(label: string, url: string): boolean {
  const normalized = label.trim().toLowerCase()
  const expected = expectedLicenseUrl(label)
  if (!expected) return false
  if (normalized === 'public domain') return !url || url === expected
  return Boolean(url && url === expected)
}


function parseRetryAfterMs(value: string | null): number | null {
  if (!value) return null
  const seconds = Number(value.trim())
  if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds * 1000)
  const date = Date.parse(value)
  return Number.isFinite(date) ? Math.max(0, date - Date.now()) : null
}

async function waitForProviderSlot(): Promise<void> {
  let release: () => void = () => undefined
  const previous = providerPacingQueue
  providerPacingQueue = new Promise(resolve => { release = resolve })
  await previous
  try {
    const wait = Math.max(0, nextProviderRequestAt - Date.now())
    if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait))
    nextProviderRequestAt = Date.now() + PROVIDER_MIN_INTERVAL_MS
  } finally {
    release()
  }
}

async function fetchProviderWithRetry(url: string, provider: string): Promise<Response> {
  let lastError: unknown
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    checkProvider(provider)
    await waitForProviderSlot()
    checkProvider(provider)
    let result: Response
    try {
      result = await fetch(url, {
        headers: { Accept: 'application/json', 'User-Agent': 'PrimeMediaNewsroom/2.1 (historical image discovery)' },
        redirect: 'error',
        signal: AbortSignal.timeout(20000)
      })
    } catch (error) {
      lastError = error
      const message = error instanceof Error ? error.message : String(error)
      const retryable = /failed to fetch|fetch failed|error sending request|network|timeout|timed out|connection|dns|temporarily unavailable/i.test(message)
      if (!retryable || attempt === 3) {
        if (retryable) {
          throw new Error(`${provider} network request failed after ${attempt} attempt(s); check Supabase Edge Function outbound connectivity and provider availability.`)
        }
        throw error
      }
      await new Promise(resolve => setTimeout(resolve, Math.min(8000, attempt * 1500)))
      continue
    }

    if (result.ok) return result
    const retryAfter = parseRetryAfterMs(result.headers.get('retry-after'))
    if (result.status === 429 || result.status === 503 || retryAfter !== null) {
      await result.body?.cancel().catch(() => undefined)
      deferProvider(provider, fetch, retryAfter ?? 60000)
    }
    const retryable = result.status === 408 || result.status === 425 || result.status === 429 || result.status >= 500
    if (!retryable || attempt === 3) {
      await result.body?.cancel().catch(() => undefined)
      throw new Error(`${provider} returned HTTP ${result.status}${result.status === 429 ? ' (rate limited)' : ''}.`)
    }

    await result.body?.cancel().catch(() => undefined)
    const backoff = retryAfter ?? Math.min(8000, attempt * attempt * 1200)
    await new Promise(resolve => setTimeout(resolve, backoff))
  }
  throw lastError instanceof Error ? lastError : new Error(`${provider} request failed.`)
}

// Backward-compatible provider entrypoint: searchCommons(query)
async function searchCommons(query: string, article: Article): Promise<Candidate[]> {
  const params = new URLSearchParams({
    action: 'query',
    generator: 'search',
    gsrsearch: query,
    gsrnamespace: '6',
    gsrlimit: '48',
    prop: 'imageinfo',
    iiprop: 'url|size|mime|extmetadata',
    iiurlwidth: '400',
    iiextmetadatafilter: 'Artist|LicenseShortName|LicenseUrl|ImageDescription',
    format: 'json',
    formatversion: '2'
  })
  const result = await fetchProviderWithRetry(
    `https://commons.wikimedia.org/w/api.php?${params}`, 'Wikimedia Commons'
  )
  const payload = await result.json()
  checkCatalogue(payload, 'Wikimedia Commons')
  return (Array.isArray(payload?.query?.pages) ? payload.query.pages : []).flatMap((page: Record<string, any>) => {
    const info = page?.imageinfo?.[0]
    const metadata = info?.extmetadata || {}
    if (!info || !['image/jpeg', 'image/png', 'image/webp'].includes(String(info.mime || '').toLowerCase())) return []

    const imageUrl = safeHttps(info.url)
    const thumbnailUrl = safeHttps(info.thumburl)
    const sourcePage = safeHttps(info.descriptionurl)
    if (!imageUrl || !thumbnailUrl || !sourcePage) return []
    if (new URL(imageUrl).hostname !== 'upload.wikimedia.org' || new URL(sourcePage).hostname !== 'commons.wikimedia.org') return []

    const title = plain(String(page.title || '').replace(/^File:/, ''), 500)
    const description = plain(metadata.ImageDescription?.value, 2000)
    const licence = plain(metadata.LicenseShortName?.value, 120)
    const licenceUrl = safeHttps(metadata.LicenseUrl?.value)
    const creator = plain(metadata.Artist?.value, 600)
    const width = Number(info.width)
    const height = Number(info.height)
    const score = scorePhotoRelevance(article, title, description)
    const noAttribution = ['public domain', 'cc0 1.0'].includes(licence.toLowerCase())

    if (score < MIN_RELEVANCE_SCORE || !Number.isInteger(width) || !Number.isInteger(height) || width < 800 || height < 400 || width * height > 40000000) return []
    if (!validLicense(licence, licenceUrl) || (!noAttribution && !creator)) return []

    return [{
      article_id: '',
      provider: 'Wikimedia Commons' as const,
      provider_id: String(page.pageid),
      title,
      description: description || null,
      image_url: imageUrl,
      thumbnail_url: thumbnailUrl,
      source_page: sourcePage,
      creator: creator || null,
      licence,
      licence_url: licenceUrl || null,
      width,
      height,
      relevance_score: score,
      query_text: query
    }]
  })
}

function openverseLicense(kind: string, version: string): string {
  if (kind === 'pdm') return 'Public domain'
  if (kind === 'cc0') return 'CC0 1.0'
  if (kind === 'by' || kind === 'by-sa') return `CC ${kind.toUpperCase()} ${version}`
  return ''
}

// Backward-compatible provider entrypoint: searchOpenverse(query)
async function searchOpenverse(query: string, article: Article): Promise<Candidate[]> {
  const params = new URLSearchParams({
    q: query,
    page_size: '20',
    category: 'photograph',
    license: 'by,by-sa,cc0,pdm',
    mature: 'false'
  })
  const result = await fetchProviderWithRetry(
    `https://api.openverse.org/v1/images/?${params}`,
    'Openverse'
  )
  const payload = await result.json()

  checkCatalogue(payload, 'Openverse')
  return (Array.isArray(payload?.results) ? payload.results : []).flatMap((item: Record<string, any>) => {
    if (item?.mature === true || item?.category !== 'photograph') return []
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(item.id || ''))) return []
    const fileType = String(item.filetype || '').toLowerCase()
    const mimeType = String(item.mimetype || '').toLowerCase()

    const supportedImage = fileType
      ? ['jpg', 'jpeg', 'png', 'webp'].includes(fileType)
      : ['image/jpeg', 'image/png', 'image/webp'].includes(mimeType)

    if (!supportedImage) return []
    const imageUrl = safeHttps(item.url)
    const sourcePage = safeHttps(item.foreign_landing_url)
    const thumbnailUrl = safeHttps(item.thumbnail)
    const licence = openverseLicense(String(item.license || '').toLowerCase(), String(item.license_version || ''))
    const licenceUrl = safeHttps(item.license_url)
    const creator = plain(item.creator, 600)
    const title = plain(item.title, 500) || 'Untitled photograph'
    const width = Number(item.width)
    const height = Number(item.height)
    const score = scorePhotoRelevance(article, title, plain(item.description, 2000))
    const noAttribution = ['Public domain', 'CC0 1.0'].includes(licence)

    if (!imageUrl || !sourcePage || !licence || !validLicense(licence, licenceUrl)) return []
    if (!score || (!noAttribution && !creator)) return []
    if (score < MIN_RELEVANCE_SCORE || !Number.isInteger(width) || !Number.isInteger(height) || width < 800 || height < 400 || width * height > 40000000) return []

    return [{
      article_id: '',
      provider: 'Openverse' as const,
      provider_id: `ov-${String(item.id || '')}`,
      title,
      description: plain(item.description, 2000) || null,
      image_url: imageUrl,
      thumbnail_url: thumbnailUrl || null,
      source_page: sourcePage,
      creator: creator || null,
      licence,
      licence_url: licenceUrl || null,
      width,
      height,
      relevance_score: score,
      query_text: query
    }]
  })
}

function mergeCandidates(groups: Candidate[][]): Candidate[] {
  const seen = new Set<string>()
  return groups.flat()
    .sort((a, b) =>
      b.relevance_score - a.relevance_score ||
      Number(b.width !== null && b.width >= 1200) - Number(a.width !== null && a.width >= 1200) ||
      (b.width || 0) - (a.width || 0)
    )
    .filter(candidate => {
      if (seen.has(candidate.image_url)) return false
      seen.add(candidate.image_url)
      return true
    })
    .slice(0, MAX_CANDIDATES_PER_ARTICLE)
}

async function discover(article: Article): Promise<{ queries: string[]; candidates: Candidate[]; errors: string[] }> {
  const queries = historicalImageQueries(article)
  if (!queries.length) return { queries: [], candidates: [], errors: ['No meaningful search terms could be generated from this article.'] }

  const collected: Candidate[][] = []
  const errors: string[] = []
  for (const query of queries) {
    // Keep provider traffic sequential. The per-isolate request pacer below
    // also spaces retries and requests made by other articles in this batch.
    for (const [provider, search] of [
      ['Wikimedia Commons', () => searchCommons(query, article)],
      ['Openverse', () => searchOpenverse(query, article)]
    ] as const) {
      try {
        collected.push(await search())
      } catch (error) {
        errors.push(`${provider}: ${error instanceof Error ? error.message : 'search failed'}`)
      }
    }
    if (mergeCandidates(collected).length >= 8) break
  }

  return { queries, candidates: mergeCandidates(collected), errors }
}

async function finishAttempt(
  db: ReturnType<typeof createClient>,
  article: Article,
  status: 'candidates_found' | 'no_matches' | 'failed',
  queryText: string,
  candidateCount: number,
  errorText: string | null
) {
  const { error } = await db.rpc('prime_media_finish_historical_image_recovery_attempt', {
    p_attempt_id: article.attempt_id,
    p_claim_token: article.claim_token,
    p_status: status,
    p_query_text: queryText.slice(0, 500),
    p_candidate_count: candidateCount,
    p_error: errorText?.slice(0, 1000) || null
  })
  if (error) throw new Error(`Could not persist recovery completion: ${error.message}`)
}

async function processArticle(db: ReturnType<typeof createClient>, article: Article) {
  let queryText = ''
  try {
    const discovery = await discover(article)
    queryText = discovery.queries.join(' | ')
    const records = discovery.candidates.map(candidate => ({
      ...candidate,
      article_id: article.article_id,
      query_text: queryText.slice(0, 500)
    }))

    if (records.length) {
      const { error } = await db
        .from('newsroom_historical_image_candidates')
        .upsert(records, { onConflict: 'article_id,provider,provider_id' })
      if (error) throw new Error(`Candidate persistence failed: ${error.message}`)
    }
    const { count, error: countError } = await db
      .from('newsroom_historical_image_candidates')
      .select('id', { count: 'exact', head: true })
      .eq('article_id', article.article_id).eq('status', 'pending').gte('relevance_score', 2)
    if (countError) throw new Error(`Candidate count failed: ${countError.message}`)
    const pendingCount = count || 0

    const providerCoverageIncomplete = discovery.queries.length === 0 || discovery.errors.length > 0
    const status = pendingCount > 0
      ? 'candidates_found'
      : providerCoverageIncomplete
        ? 'failed'
        : 'no_matches'
    const errorText = discovery.errors.join(' | ').slice(0, 1000) || null

    await finishAttempt(db, article, status, queryText, pendingCount, errorText)
    return { status, candidates: pendingCount }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Historical image discovery failed.'
    try {
      await finishAttempt(db, article, 'failed', queryText, 0, message)
    } catch (finishError) {
      console.error('Historical recovery completion persistence failed:', finishError instanceof Error ? finishError.message : 'unknown error')
    }
    return { status: 'failed', candidates: 0 }
  }
}

async function runWithConcurrency<T>(items: T[], concurrency: number, worker: (item: T) => Promise<unknown>) {
  let cursor = 0
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (cursor < items.length) {
      const item = items[cursor]
      cursor += 1
      await worker(item)
    }
  })
  await Promise.all(workers)
}

Deno.serve(async request => {
  if (request.method !== 'POST') return response(405, { error: 'POST required.' })

  const expectedSecret = Deno.env.get('NEWSROOM_CRON_SECRET') || ''
  const suppliedSecret = request.headers.get('x-newsroom-cron-secret') || ''
  if (!constantTimeEqual(suppliedSecret, expectedSecret)) {
    return response(401, { error: 'Scheduled newsroom authentication failed.' })
  }

  const root = Deno.env.get('SUPABASE_URL') || ''
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || ''
  if (!root || !serviceRoleKey) {
    return response(503, { error: 'Historical recovery service configuration is incomplete.' })
  }

  const db = createClient(root, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  })

  let schedulerLockToken: string | null = null
  try {
    const lock = await db.rpc('prime_media_acquire_historical_image_recovery_lock', {
      p_lease_seconds: 900
    })
    if (lock.error) throw new Error(`Could not acquire the historical recovery scheduler lock: ${lock.error.message}`)
    schedulerLockToken = typeof lock.data === 'string' ? lock.data : null
    if (!schedulerLockToken) {
      return response(200, {
        ok: true,
        skipped: 'another_historical_recovery_run_is_active',
        claimed: 0,
        candidates: 0,
        no_matches: 0,
        failed: 0
      })
    }

    const { data, error } = await db.rpc('prime_media_claim_historical_image_recovery_batch', {
      p_batch_size: MAX_BATCH_SIZE,
      p_lease_minutes: 20
    })
    if (error) throw new Error(`Could not claim a historical recovery batch: ${error.message}`)

    const claimed = (Array.isArray(data) ? data : []) as Article[]
    if (!claimed.length) return response(200, { ok: true, claimed: 0, candidates: 0, no_matches: 0, failed: 0 })

    const results: Array<{ status: string; candidates: number }> = []
    await runWithConcurrency(claimed, 1, async article => {
      results.push(await processArticle(db, article))
    })

    const summary = results.reduce((acc, result) => {
      if (result.status === 'candidates_found') acc.candidates += result.candidates
      else if (result.status === 'no_matches') acc.no_matches += 1
      else acc.failed += 1
      return acc
    }, { candidates: 0, no_matches: 0, failed: 0 })

    return response(200, { ok: summary.failed === 0, claimed: claimed.length, ...summary })
  } catch (error) {
    console.error('newsroom-historical-image-recovery:', error instanceof Error ? error.message : 'unknown error')
    return response(500, { error: 'Historical image recovery batch failed. Unfinished claims will expire and become retryable.' })
  } finally {
    if (schedulerLockToken) {
      const { error: releaseError } = await db.rpc('prime_media_release_historical_image_recovery_lock', {
        p_lock_token: schedulerLockToken
      })
      if (releaseError) {
        console.error('Historical recovery scheduler lock release failed:', releaseError.message)
      }
    }
  }
})
