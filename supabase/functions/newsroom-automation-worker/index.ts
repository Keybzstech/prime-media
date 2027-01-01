// THE PRIME MEDIA — scheduled AI editorial preparation worker.
// Prepares private queue drafts and schedules eligible attributed trusted-source reports.
// It never verifies its own output or publishes directly. In manual approval mode, pending human editorial approval remains the publication gate.
import 'jsr:@supabase/functions-js/edge-runtime.d.ts'
import { createClient } from 'npm:@supabase/supabase-js@2'
import { chooseAutomatedDraftAction, isEligibleForAutomatedPreparation, scheduledResearchPayload, planResearchLanes, planRoutineResearchLanes, authorizedResearchSource, rankResearchQueueCandidates, researchHoldRetryMinutes } from '../_shared/automationPolicy.mjs'
import { calculateAutomationRunStatus } from '../_shared/automationRunStatus.mjs'
import { processTrustedPublicationBatch } from '../_shared/publicationHandoff.mjs'
import { processManualVerificationDrafts, retainPrivateSourceContext } from '../_shared/manualVerificationDraft.mjs'

import { rankPhotoLeads, discoverPhotoLeads, availablePhotoProviders, photoRecoveryProviders, oldestPhotoRow, cataloguePayloadError, isCatalogueOverload, PHOTO_DISCOVERY_RETRY_MS, PHOTO_NO_MATCH_RETRY_MS } from '../_shared/scheduledPhotoDiscovery.mjs'

const RESEARCH_ENDPOINT_TIMEOUT_MS = 35_000
const RESEARCH_START_MIN_REMAINING_MS = 50_000

type QueueItem = {
  id: string
  title: string
  source_excerpt: string | null
  source_full_text: string | null
  full_text_permission: string | null
  review_status: string
  rewritten_draft: string | null
  editorial_auto_attempts: number | null
}

function constantTimeEquals(left: string, right: string): boolean {
  let difference = left.length ^ right.length
  const length = Math.max(left.length, right.length)
  for (let i = 0; i < length; i++) {
    difference |= (left.charCodeAt(i) || 0) ^ (right.charCodeAt(i) || 0)
  }
  return difference === 0
}

function json(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
  })
}

function imageProviderForUrl(input: RequestInfo | URL): 'Wikimedia Commons' | 'Openverse' | null {
  try {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
    if (url.hostname === 'commons.wikimedia.org') return 'Wikimedia Commons'
    if (url.hostname === 'api.openverse.org') return 'Openverse'
    return null
  } catch { return null }
}

function retryAfterMilliseconds(value: string | null): number | null {
  if (!value) return null
  const seconds = Number(value)
  if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds * 1000)
  const date = Date.parse(value)
  return Number.isFinite(date) ? Math.max(0, date - Date.now()) : null
}

let openverseAccessToken = ''
let openverseExpiresAt = 0

async function authenticatedOpenverseFetch(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<Response> {

  const url = new URL(
    typeof input === 'string'
      ? input
      : input instanceof URL
        ? input.href
        : input.url
  )

  if (
    url.protocol !== 'https:' ||
    url.hostname !== 'api.openverse.org' ||
    url.username || url.password || url.port
  ) {
    throw new Error('Invalid Openverse request')
  }

  const clientId = Deno.env.get('OPENVERSE_CLIENT_ID')
  const clientSecret = Deno.env.get('OPENVERSE_CLIENT_SECRET')

  if (!clientId || !clientSecret) {
    throw new Error('Openverse credentials missing')
  }

  if (!openverseAccessToken || Date.now() >= openverseExpiresAt) {
    const response = await fetch(
      'https://api.openverse.org/v1/auth_tokens/token/',
      {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded'
        },
        body: new URLSearchParams({
          grant_type: 'client_credentials',
          client_id: clientId,
          client_secret: clientSecret
        })
      }
    )

    if ([429, 503].includes(response.status)) return response

    if (!response.ok) {
      throw new Error('Openverse authentication HTTP ' + response.status)
    }

    const token = await response.json()

    if (!token.access_token) {
      throw new Error('Openverse token unavailable')
    }

    openverseAccessToken = token.access_token
    openverseExpiresAt =
      Date.now() +
      Math.max(0, Number(token.expires_in || 300) - 30) * 1000
  }

  const headers = new Headers(init?.headers)
  headers.set('Authorization', 'Bearer ' + openverseAccessToken)

  const response = await fetch(input, {
    ...init,
    headers,
    redirect: 'error'
  })

  if (response.status === 401) {
    openverseAccessToken = ''
    openverseExpiresAt = 0
  }

  return response
}
async function persistentPhotoFetch(
  db: ReturnType<typeof createClient<any>>,
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<Response> {
  const provider = imageProviderForUrl(input)
  if (!provider) throw new Error('Unregistered image provider host blocked.')
  const { data: state, error: stateError } = await db
    .from('newsroom_image_provider_state')
    .select('cooldown_until,failure_count')
    .eq('provider', provider)
    .maybeSingle()
  if (stateError) throw new Error(`Could not check ${provider} provider cooldown: ${stateError.message}`)
  const until = state?.cooldown_until ? Date.parse(state.cooldown_until) : 0
  if (until > Date.now()) throw new Error(`${provider} cooling down until ${new Date(until).toISOString()}`)

  let response: Response
  try {
    response = provider === 'Openverse'
      ? await authenticatedOpenverseFetch(input, init)
      : await fetch(input, init)
  } catch (error) {
    const failures = Number(state?.failure_count || 0) + 1
    const delay = Math.min(60 * 60_000, 5 * 60_000 * (2 ** Math.min(3, failures - 1)))
    const now = new Date()
    const { error: saveError } = await db.from('newsroom_image_provider_state').upsert({
      provider, cooldown_until: new Date(now.getTime() + delay).toISOString(),
      failure_count: failures, last_status: null,
      last_error: (error instanceof Error ? error.message : 'Network failure').slice(0, 500),
      last_attempt_at: now.toISOString(), updated_at: now.toISOString()
    })
    if (saveError) throw new Error(`Could not persist ${provider} network cooldown: ${saveError.message}`)
    throw error
  }

  // REST overload can arrive as HTTP 500 and must survive a cold start.
  const errorPayload = response.status >= 500
    ? cataloguePayloadError(await response.clone().json().catch(() => null)) : ''
  if (response.status === 429 || response.status === 503 || isCatalogueOverload(errorPayload)) {
    const failures = Number(state?.failure_count || 0) + 1
    const exponential = Math.min(6 * 60 * 60_000, 15 * 60_000 * (2 ** Math.min(5, failures - 1)))
    const delay = Math.max(retryAfterMilliseconds(response.headers.get('retry-after')) || 0, exponential)
    const now = new Date()
    const { error: saveError } = await db.from('newsroom_image_provider_state').upsert({
      provider, cooldown_until: new Date(now.getTime() + delay).toISOString(),
      failure_count: failures, last_status: response.status,
      last_error: (errorPayload || `HTTP ${response.status}`).slice(0, 500),
      last_attempt_at: now.toISOString(), updated_at: now.toISOString()
    })
    if (saveError) throw new Error(`Could not persist ${provider} rate-limit cooldown: ${saveError.message}`)
    return response
  }

  if (response.ok) {
    const payload = await response.clone().json().catch(() => null)
    const payloadError = cataloguePayloadError(payload)
    if (payloadError) {
      const isRateLimit = isCatalogueOverload(payloadError)
      const failures = Number(state?.failure_count || 0) + 1
      const exponential = isRateLimit
        ? Math.min(6 * 60 * 60_000, 15 * 60_000 * (2 ** Math.min(5, failures - 1)))
        : 60_000
      const retryMatch = payloadError.match(/retry after (\d+)\s*(seconds?|minutes?)/i)
      const retryMs = retryMatch
        ? Number(retryMatch[1]) * (/minute/i.test(retryMatch[2]) ? 60_000 : 1_000)
        : 0
      const now = new Date()
      const { error: saveError } = await db.from('newsroom_image_provider_state').upsert({
        provider, cooldown_until: new Date(now.getTime() + Math.max(exponential, retryMs)).toISOString(),
        failure_count: failures, last_status: isRateLimit ? 429 : response.status,
        last_error: payloadError.slice(0, 500),
        last_attempt_at: now.toISOString(), updated_at: now.toISOString()
      })
      if (saveError) throw new Error(`Could not persist ${provider} catalogue error: ${saveError.message}`)
      return response
    }
    const { error: clearError } = await db.from('newsroom_image_provider_state').upsert({
      provider, cooldown_until: null, failure_count: 0, last_status: response.status,
      last_error: null, last_attempt_at: new Date().toISOString(), updated_at: new Date().toISOString()
    })
    if (clearError) throw new Error(`Could not clear ${provider} cooldown: ${clearError.message}`)
  }
  return response
}

const visionHosts = new Set([
  'assets.citizen.digital',
  'ichef.bbci.co.uk',
  's.france24.com',
  's.rfi.fr',
  'cdn.standardmedia.co.ke',
  'static.dw.com',
  'images.theconversation.com',
  'www.aljazeera.com'
])

function visionImage(images: unknown): string | null {
  if (!Array.isArray(images)) return null

  for (const entry of images) {
    try {
      const value = typeof entry === 'string'
        ? entry
        : entry?.url || entry?.image_url || entry?.src

      const url = new URL(value)

      if (
        url.protocol === 'https:' &&
        !url.username &&
        !url.password &&
        !url.port &&
        visionHosts.has(url.hostname)
      ) return url.href
    } catch {}
  }

  return null
}

async function processSourceVision(
  db: ReturnType<typeof createClient<any>>, automatic=false
): Promise<void> {

  const eligible = () => (automatic ? db.from('newsroom_ingestion_queue').select('id,title,source_images,photo_discovery').eq('research_status','candidate_ready') : db.from('newsroom_ingestion_queue').select('id,title,source_images,photo_discovery')) 
    .eq('review_status','pending')
    .is('selected_media_id',null)
    .is('published_article_id',null)

  const { data: pending, error: pendingError } = await eligible()
    .eq('photo_discovery->vision->>status','queued')
    .limit(1)
    .maybeSingle()

  if (pendingError) throw pendingError

  if (pending) {
    const state = pending.photo_discovery?.vision

    const { data: rawResult, error } = await db
      .rpc('prime_media_get_local_ai_job_result', {
        p_job_id: state.job_id
      })
      .maybeSingle()

    if (error) throw error
    const data = rawResult as {
      status: string
      result_payload?: {
        description?: string
      } | null
      error_message?: string | null
    } | null

    // A removed/missing job must not block the entire vision queue forever.
    const visionAge = Date.now() - Date.parse(state.queued_at || '')
    if (!data && visionAge < 3 * 60_000) return
    if (data && ['queued','processing'].includes(data.status) && visionAge < 3 * 60_000) return

    const description = String(
      data?.result_payload?.description || ''
    ).trim().slice(0,2000)

    const completed =
      data?.status === 'completed' && Boolean(description)

    const next = {
      ...pending.photo_discovery,
      vision: {
        ...state,
        status: completed ? 'ready' : 'failed',
        description: completed ? description : '',
        completed_at: new Date().toISOString(),
        error: completed ? null : String(
          data?.error_message || 'Vision inference unavailable'
        ).slice(0,300)
      }
    }

    const { error: saveError } = await db
      .from('newsroom_ingestion_queue')
      .update({
        photo_discovery: next,
        photo_discovery_attempted_at:null
      })
      .eq('id',pending.id)
      .eq('review_status','pending')
      .is('published_article_id',null)
      .is('selected_media_id',null)
      .eq('photo_discovery->vision->>job_id',state.job_id)

    if (saveError) throw saveError

    return
  }

  const candidates = () => eligible()
    .is('photo_discovery->vision->status',null)
    .is('photo_discovery->leads->0',null)
    .not('source_images->0','is',null)
    .order('fetched_at',{ascending:false})
    .limit(100)

  // Prepare photo search hints for actual drafts before processing backlog.
  // Only the existing allowlisted hosts are eligible; no rights rule changes.
  const prepared = await candidates().not('rewritten_draft','is',null)
  if (prepared.error) throw prepared.error
  let selected = (prepared.data || []).find(row => Boolean(visionImage(row.source_images)))
  if (!selected) {
    // Only evidence-ready stories receive proactive vision if no draft needs one.
    const backlog = await candidates().eq('research_status','candidate_ready')
    if (backlog.error) throw backlog.error
    selected = (backlog.data || []).find(row => Boolean(visionImage(row.source_images)))
  }

  if (!selected) return

  const imageUrl = visionImage(selected.source_images)

  const { data: jobId, error: jobError } = await db.rpc(
    'prime_media_enqueue_or_reuse_local_ai_job',
    {
      p_request_key: 'source-vision-v1:' + selected.id,
      p_model: 'moondream:v2',
      p_request_payload: {
        image_url: imageUrl,
        prompt: 'Describe visible subjects, objects, clothing, surroundings and activities for editorial image search. Do not guess identities, dates, locations or event details.'
      }
    }
  )

  if (jobError) throw jobError

  const { error: saveError } = await db
    .from('newsroom_ingestion_queue')
    .update({
      photo_discovery: {
        ...(selected.photo_discovery || {}),
        vision: {
          job_id: jobId,
          status: 'queued',
          source_image_url: imageUrl,
          queued_at: new Date().toISOString()
        }
      }
    })
    .eq('id',selected.id)
    .eq('review_status','pending')
    .is('published_article_id',null)
    .is('selected_media_id',null)
    .is('photo_discovery->vision->status',null)

  if (saveError) throw saveError
}
function isoAfter(minutes: number): string {
  return new Date(Date.now() + minutes * 60_000).toISOString()
}

function retryDelayMinutes(attempt: number): number {
  // 15, 30, 60, 120, 240, then a maximum six-hour retry delay.
  return Math.min(360, 15 * (2 ** Math.max(0, attempt - 1)))
}

async function updateQueueState(
  db: ReturnType<typeof createClient<any>>,
  item: QueueItem,
  values: Record<string, unknown>,
  draftAlreadySaved = false
): Promise<void> {
  let query = db
    .from('newsroom_ingestion_queue')
    .update({ ...values, updated_at: new Date().toISOString() })
    .eq('id', item.id)
    .eq('review_status', 'pending')
  if (!draftAlreadySaved) query = query.is('rewritten_draft', null)
  const { error } = await query
  if (error) throw new Error(`Could not update automation state for ${item.id}: ${error.message}`)
}


function imageDimensions(bytes: Uint8Array, mime: string): { width: number; height: number } {
  if (mime === 'image/png') {
    if (bytes.length < 24) throw new Error('PNG image header is incomplete.')
    const width = (bytes[16] * 0x1000000 + (bytes[17] << 16) + (bytes[18] << 8) + bytes[19]) >>> 0
    const height = (bytes[20] * 0x1000000 + (bytes[21] << 16) + (bytes[22] << 8) + bytes[23]) >>> 0
    return { width, height }
  }

  if (mime === 'image/jpeg') {
    let offset = 2
    const sof = new Set([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf])
    while (offset + 8 < bytes.length) {
      if (bytes[offset] !== 0xff) { offset += 1; continue }
      while (offset < bytes.length && bytes[offset] === 0xff) offset += 1
      const marker = bytes[offset++]
      if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue
      if (offset + 2 > bytes.length) break
      const length = (bytes[offset] << 8) | bytes[offset + 1]
      if (length < 2 || offset + length > bytes.length) break
      if (sof.has(marker)) {
        const height = (bytes[offset + 3] << 8) | bytes[offset + 4]
        const width = (bytes[offset + 5] << 8) | bytes[offset + 6]
        return { width, height }
      }
      offset += length
    }
  }

  if (mime === 'image/webp' && bytes.length >= 30) {
    const chunk = String.fromCharCode(...bytes.slice(12,16))
    if (chunk === 'VP8X') {
      const width = 1 + bytes[24] + (bytes[25] << 8) + (bytes[26] << 16)
      const height = 1 + bytes[27] + (bytes[28] << 8) + (bytes[29] << 16)
      return { width, height }
    }
    if (chunk === 'VP8L' && bytes[20] === 0x2f) {
      const width = 1 + bytes[21] + ((bytes[22] & 0x3f) << 8)
      const height = 1 + ((bytes[22] >> 6) & 0x03) + (bytes[23] << 2) + ((bytes[24] & 0x0f) << 10)
      return { width, height }
    }
    if (chunk === 'VP8 ' && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
      const width = ((bytes[26] | (bytes[27] << 8)) & 0x3fff)
      const height = ((bytes[28] | (bytes[29] << 8)) & 0x3fff)
      return { width, height }
    }
  }
  throw new Error('Could not read the verified photograph dimensions.')
}

// Advance through the ranked, verified discovery leads instead of retrying the
// same three indefinitely. Cursor state is private queue metadata; no publication
// or image-rights status is modified.
function isPermanentPhotoCandidateFailure(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error || '')
  return /Verified image dimensions are outside the newsroom media limits/i.test(message)
}

function photoImportRetryBatch(leads: any[], rawCursor: unknown, limit = 3): { batch: any[]; nextCursor: number } {
  if (!Array.isArray(leads) || !leads.length) return { batch: [], nextCursor: 0 }
  const parsed = Number(rawCursor)
  const start = Number.isSafeInteger(parsed) && parsed >= 0 ? parsed % leads.length : 0
  const count = Math.min(limit, leads.length)
  const batch = Array.from({ length: count }, (_, index) => leads[(start + index) % leads.length])
  return { batch, nextCursor: (start + count) % leads.length }
}

async function importVerifiedPhoto(
  db: any,
  queueItem: any,
  lead: any,
  serviceKey: string,
  cronSecret: string,
  supabaseUrl: string,
  requireResearchReady = false
): Promise<'imported' | 'duplicate' | 'skipped'> {
  let phase = 'candidate validation'
  try {
  if (!lead || !['Wikimedia Commons','Openverse'].includes(String(lead.provider || '')) ||
      !String(lead.id || '').trim() || !String(lead.url || '').startsWith('https://') ||
      !String(lead.page || '').startsWith('https://') ||
      !String(lead.licenceUrl || '').startsWith('https://')) return 'skipped'

  // Fully automatic publication may only attach a direct subject match.
  // Illustrative candidates remain available for human selection, never auto-attached.
  if (requireResearchReady && String(lead.match_type || '').toLowerCase() !== 'direct') return 'skipped'

  phase = 'checking article queue row'
  const existingDraft = await db.from('newsroom_ingestion_queue')
    .select('id,selected_media_id,review_status,published_article_id,research_status,source_published_at')
    .eq('id', queueItem.id).maybeSingle()
  if (existingDraft.error) throw existingDraft.error
  if (!existingDraft.data || existingDraft.data.review_status !== 'pending' ||
      existingDraft.data.published_article_id || existingDraft.data.selected_media_id ||
      (requireResearchReady && (existingDraft.data.research_status !== 'candidate_ready' || !existingDraft.data.source_published_at || !Number.isFinite(Date.parse(existingDraft.data.source_published_at)) || Date.parse(existingDraft.data.source_published_at) < Date.now()-72*60*60000 || Date.parse(existingDraft.data.source_published_at)>Date.now()))) return 'skipped'

  // Respect the provider-wide cooldown already recorded by the discovery worker.
  // Rights verification makes another provider request; it must not bypass a 429 backoff.
  phase = 'checking image provider cooldown'
  const providerState = await db.from('newsroom_image_provider_state')
    .select('cooldown_until').eq('provider', String(lead.provider)).maybeSingle()
  if (providerState.error) throw providerState.error
  const cooldownUntil = Date.parse(providerState.data?.cooldown_until || '')
  if (Number.isFinite(cooldownUntil) && cooldownUntil > Date.now()) return 'skipped'

  phase = 'requesting rights-verified image download'
  const downloadResponse = await fetch(`${supabaseUrl.replace(/\/$/, '')}/functions/v1/news-image-download`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${serviceKey}`,
      'x-newsroom-cron-secret': cronSecret,
      'Content-Type': 'application/json',
      Accept: 'application/octet-stream'
    },
    body: JSON.stringify({
      queue_id: queueItem.id,
      image_url: lead.url,
      source_page: lead.page,
      provider: lead.provider,
      provider_id: lead.id,
      licence: lead.licence,
      licence_url: lead.licenceUrl,
      rights_basis: 'licensed_provider'
    }),
    signal: AbortSignal.timeout(12000)
  })
  if (!downloadResponse.ok) {
    const reason = await downloadResponse.clone().text().catch(() => '')
    throw new Error(`Rights-verified image download failed (${downloadResponse.status}): ${reason.slice(0,180)}`)
  }
  if (downloadResponse.headers.get('X-Prime-Media-Rights-Verified') !== 'true') {
    throw new Error('Image download did not return independent rights verification.')
  }

  const creatorHeader = downloadResponse.headers.get('X-Prime-Media-Verified-Creator') || ''
  let creator = ''
  try { creator = decodeURIComponent(creatorHeader).replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim().slice(0,450) } catch { creator = '' }
  phase = 'reading downloaded image bytes'
  const imageBytes = new Uint8Array(await downloadResponse.arrayBuffer())
  const contentType = String(downloadResponse.headers.get('X-Original-Content-Type') || '').split(';')[0].trim().toLowerCase()
  const extension = contentType === 'image/jpeg' ? 'jpg' : contentType === 'image/png' ? 'png' : contentType === 'image/webp' ? 'webp' : ''
  if (!extension || !imageBytes.length || imageBytes.byteLength > 5 * 1024 * 1024) {
    throw new Error('The verified image format or file size is outside the newsroom media limit.')
  }
  phase = 'reading image dimensions'
  const dimensions = imageDimensions(imageBytes, contentType)
  if (dimensions.width < 800 || dimensions.height < 400 || dimensions.width > 1920 || dimensions.height > 1920) {
    throw new Error('Verified image dimensions are outside the newsroom media limits.')
  }

  phase = 'hashing image bytes'
  const digest = await crypto.subtle.digest('SHA-256', imageBytes)
  const sha256 = Array.from(new Uint8Array(digest)).map(value=>value.toString(16).padStart(2,'0')).join('')
  const objectPath = `verified/${sha256}.${extension}`

  phase = 'checking duplicate media record'
  const existingMedia = await db.from('newsroom_verified_media')
    .select('id,rights_status,object_path,rights_expires_at')
    .eq('sha256', sha256).maybeSingle()
  if (existingMedia.error) throw existingMedia.error
  let mediaId = existingMedia.data?.id || null

  if (mediaId) {
    if (existingMedia.data.rights_status !== 'verified' || existingMedia.data.object_path !== objectPath || (existingMedia.data.rights_expires_at != null && !(Date.parse(existingMedia.data.rights_expires_at)>Date.now()))) {
      throw new Error('A duplicate media record exists but is not independently verified.')
    }
  } else {
    phase = 'uploading image to Storage'
    const { error: uploadError } = await db.storage.from('news-images').upload(objectPath, imageBytes, {
      contentType,
      cacheControl: '31536000',
      upsert: false
    })
    if (uploadError) {
      const duplicateCheck = await db.from('newsroom_verified_media').select('id,rights_status,object_path,rights_expires_at').eq('sha256',sha256).maybeSingle()
      if (duplicateCheck.error || !duplicateCheck.data || duplicateCheck.data.rights_status !== 'verified' || duplicateCheck.data.object_path !== objectPath || (duplicateCheck.data.rights_expires_at != null && !(Date.parse(duplicateCheck.data.rights_expires_at)>Date.now()))) throw uploadError
      mediaId = duplicateCheck.data.id
    } else {
      const noAttribution = ['Public domain','CC0 1.0'].includes(String(lead.licence || ''))
      const credit = creator || (noAttribution ? `${lead.licence} — no attribution required` : '')
      if (!credit) {
        await db.storage.from('news-images').remove([objectPath])
        throw new Error('The verified licence requires a creator credit, but the provider returned none.')
      }
      const altText = String(lead.description || lead.title || queueItem.title || 'News photograph').replace(/\s+/g,' ').trim().slice(0,500) || 'News photograph'
      const caption = (lead.match_type === 'illustrative' ? `Illustrative photograph: ${String(lead.description || lead.title || 'Editorial context image')}. Photo: ${credit}` : `File photograph: ${String(lead.title || 'Editorial context image')}. Photo: ${credit}`).slice(0,500)
      phase = 'inserting verified media record'
      const { data: inserted, error: insertError } = await db.from('newsroom_verified_media').insert({
        sha256,
        object_path: objectPath,
        title: String(lead.title || queueItem.title || 'News photograph').slice(0,500),
        original_url: String(lead.url).slice(0,2000),
        source_page: String(lead.page).slice(0,2000),
        credit: credit.slice(0,600),
        licence: String(lead.licence),
        licence_url: String(lead.licenceUrl),
        alt_text: altText,
        caption,
        width: dimensions.width,
        height: dimensions.height,
        bytes: imageBytes.byteLength,
        created_by: null,
        rights_status: 'verified',
        created_via: 'automation'
      }).select('id').single()
      if (insertError) {
        await db.storage.from('news-images').remove([objectPath])
        const duplicate = await db.from('newsroom_verified_media').select('id,rights_status,object_path,rights_expires_at').eq('sha256',sha256).maybeSingle()
        if (duplicate.error || !duplicate.data || duplicate.data.rights_status !== 'verified' || duplicate.data.object_path !== objectPath || (duplicate.data.rights_expires_at != null && !(Date.parse(duplicate.data.rights_expires_at)>Date.now()))) throw insertError
        mediaId = duplicate.data.id
      } else {
        mediaId = inserted.id
      }
    }
  }

  if (!mediaId) throw new Error('Verified media record was not created.')
  phase = 'attaching image to article queue row'
  let attachmentQuery = db.from('newsroom_ingestion_queue')
    .update({ selected_media_id: mediaId, updated_at: new Date().toISOString() })
    .eq('id', queueItem.id).eq('review_status','pending')
    .is('published_article_id',null).is('selected_media_id',null)
  if(requireResearchReady) attachmentQuery=attachmentQuery.eq('research_status','candidate_ready').gte('source_published_at',new Date(Date.now()-72*60*60000).toISOString()).lte('source_published_at',new Date().toISOString())
  const {data:attached,error:attachError}=await attachmentQuery.select('id').maybeSingle()
  if (attachError) throw attachError
  if (!attached) return 'skipped'
  return existingMedia.data ? 'duplicate' : 'imported'

  } catch (error) {
    let detail = ''
    try {
      detail = error instanceof Error
        ? error.name + ': ' + error.message
        : JSON.stringify(error) || String(error)
    } catch {
      detail = String(error)
    }
    console.error('NEWSROOM_PHOTO_IMPORT_FAILURE', JSON.stringify({
      queue_item_id: queueItem?.id,
      lead_id: lead?.id,
      phase,
      error_type: typeof error,
      detail,
      stack: error instanceof Error ? error.stack : undefined
    }))
    throw new Error('Photo import failed at ' + phase + ': ' + detail)
  }
}

Deno.serve(async (request: Request): Promise<Response> => {
  if (request.method !== 'POST') return json(405, { error: 'POST required' })

  const expected = Deno.env.get('NEWSROOM_CRON_SECRET') || ''
  const supplied = request.headers.get('x-newsroom-cron-secret') || ''
  if (expected.length < 32 || !constantTimeEquals(expected, supplied)) {
    return json(401, { error: 'Valid server cron authentication required.' })
  }

  const url = Deno.env.get('SUPABASE_URL')
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !serviceKey) return json(503, { error: 'Supabase service configuration is incomplete.' })

  const db = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } })
  // Keep scheduled work below the observed hosted-worker wall-clock cutoff.
  // Reserve time for writing the run log and releasing the editorial lease.
  const runStartedAt = Date.now()
  const runBudgetMs = 70_000
  const hasRunBudget = (minimumRemainingMs: number) => Date.now() - runStartedAt + minimumRemainingMs <= runBudgetMs
  let claimed = false
  let runStatus: 'success' | 'partial' | 'failed' | 'skipped' = 'failed'
  const report = {
    photo_discovery_attempted: 0,
    photo_discovery_leads: 0,
    photo_discovery_errors: 0,
    photo_discovery_deferred: 0,
    photo_discovery_import_attempted: 0,
    photo_discovery_imported: 0,
    photo_discovery_import_errors: 0,
    photo_discovery_import_skipped: 0,
    photo_discovery_no_direct_lead: 0,
    research_attempted: 0,
    run_budget_deferred: 0,
    research_continuation_selected: 0,
    research_shortlisted: 0,
    research_preview_rows: 0,
    research_authorized_selected: 0,
    research_ready: 0,
    research_held: 0,
    manual_verification_submitted: 0,
    manual_verification_pending: 0,
    manual_verification_saved: 0,
    manual_verification_screened_out: 0,
    scanned: 0,
    attempted: 0,
    drafted: 0,
    briefings_saved: 0,
    article_drafts_saved: 0,
    held: 0,
    retried: 0,
    local_jobs_pending: 0,
    errors: [] as string[],
    mode: 'manual',
    approval_mode: 'manual',
    approval_mode_mismatch: false,
    system_authorization_pending: 0,
    publication_scheduled: 0,
    publication_held: 0,
    publication_awaiting_readiness: null as number | null,
    publication_handoff_skipped: true,
    editorial_work_created: 0,
    fallback_used_count: 0,
    providers_used: [] as string[]
  }
  const maxDraftsPerRun = 2
  const scanLimit = 25
  const maxRequestsPerRun = 3
  const maxAutomationAttempts = 5
  const scheduledWebResearchEnabled = Deno.env.get('PRIME_MEDIA_SCHEDULED_WEB_RESEARCH') === 'true'
  let configFailure = false

  try {
    const { data: settings, error: settingsError } = await db
      .from('newsroom_automation_settings')
      .select('editorial_auto_enabled,publishing_mode,approval_mode,editorial_interval_minutes,ai_primary_provider,ai_primary_model')
      .eq('id', 1)
      .maybeSingle()
    if (settingsError) throw new Error(`Could not load newsroom automation settings: ${settingsError.message}`)
    if (!settings || !isEligibleForAutomatedPreparation(settings)) {
      return json(200, { ok: true, skipped: true, message: 'Scheduled editorial preparation is disabled or the selected publishing mode is invalid.' })
    }
    report.mode = settings.publishing_mode
    // publishing_mode is the canonical product selection. The database migration
    // keeps approval_mode synchronized; record any stale mismatch for diagnosis.
    report.approval_mode = settings.publishing_mode === 'automatic' ? 'automatic' : 'manual'
    const approvalModeMismatch = settings.approval_mode !== report.approval_mode
    report.approval_mode_mismatch = approvalModeMismatch

    const { data: claim, error: claimError } = await db.rpc('newsroom_claim_scheduled_editorial_run')
    if (claimError) throw new Error(`Could not claim editorial run: ${claimError.message}`)
    if (claim !== true) {
      return json(200, { ok: true, skipped: true, message: 'Editorial preparation is not due or another worker holds the lease.' })
    }
    claimed = true

    // Schedule eligible, attributed trusted-source reports. Do this before
    // slower generation work so unrelated AI failures cannot starve publication.
    try {
      const handoff = await processTrustedPublicationBatch(db, settings, 1)
      report.publication_scheduled = handoff.scheduled
      report.publication_held = handoff.held
      report.publication_awaiting_readiness = handoff.skipped ? null : handoff.awaiting_readiness
      report.publication_handoff_skipped = handoff.skipped
    } catch (error) {
      report.errors.push(error instanceof Error ? error.message : 'Trusted-source publication handoff failed')
    }

    // In manual mode, use held authorized article captures for private verification
    // drafts only. No evidence gate, source permission, or approval is changed.
    // This lane runs before slow independent research, with a bounded local-only batch.
    if (settings.publishing_mode === 'manual' && Deno.env.get('PRIME_MEDIA_LOCAL_QUEUE_ENABLED') === 'true') {
      try {
        const verification = await processManualVerificationDrafts(db, settings)
        report.manual_verification_submitted = verification.submitted
        report.manual_verification_pending = verification.pending
        report.manual_verification_saved = verification.saved
        report.manual_verification_screened_out = verification.screened_out
        report.local_jobs_pending += verification.pending
        report.drafted += verification.saved
        report.article_drafts_saved += verification.saved
        if (verification.saved > 0) report.providers_used.push('ollama/qwen2.5:3b')
        for (const error of verification.errors) report.errors.push('Manual verification draft: ' + error)
      } catch (error) {
        report.errors.push('Manual verification draft: ' + (error instanceof Error ? error.message : 'Preparation failed'))
      }
    }

    if (settings.publishing_mode === 'manual') {
    const now = new Date().toISOString()
    const queueColumns = 'id,title,source_excerpt,source_full_text,full_text_permission,review_status,rewritten_draft,editorial_auto_attempts'

    // Resume due local jobs first, before historical retries or new ingestion.
    // Use the existing private-draft endpoint so permissions and exact request reuse
    // remain enforced. Never copy unvalidated result payloads directly into drafts.
    const waitingMessage = 'Waiting for local Qwen; the existing job resumes on the next due run.'
    const { data: continuations, error: continuationError } = await db
      .from('newsroom_ingestion_queue')
      .select(queueColumns)
      .eq('review_status', 'pending')
      .is('rewritten_draft', null)
      .is('published_article_id', null)
      .eq('full_text_permission', 'approved')
      .not('source_full_text', 'is', null)
      .eq('editorial_auto_status', 'retry')
      .eq('editorial_auto_last_error', waitingMessage)
      .lte('editorial_auto_next_attempt_at', now)
      .order('editorial_auto_next_attempt_at', { ascending: true })
      .limit(scanLimit)
    if (continuationError) throw new Error(`Could not load local AI continuations: ${continuationError.message}`)
    // Limit priority group to two; remaining candidates retain the normal FIFO order.
    const prioritized = ((continuations || []) as QueueItem[]).slice(0, maxRequestsPerRun - 1)
    const priorityIds = new Set(prioritized.map(item => item.id))
    // Then process new and retryable items.
    const { data: readyItems, error: readyError } = await db
      .from('newsroom_ingestion_queue')
      .select(queueColumns)
      .eq('review_status', 'pending')
      .is('rewritten_draft', null)
      .is('published_article_id', null)
      .eq('full_text_permission', 'approved')
      .not('source_full_text', 'is', null)
      .in('editorial_auto_status', ['queued', 'retry'])
      .or(`editorial_auto_next_attempt_at.is.null,editorial_auto_next_attempt_at.lte.${now}`)
      .order('fetched_at', { ascending: true })
      .limit(scanLimit)
    if (readyError) throw new Error(`Could not load queued editorial items: ${readyError.message}`)

    let pending = [...prioritized, ...((readyItems || []) as QueueItem[]).filter(item => !priorityIds.has(item.id))].slice(0, scanLimit)
    if (pending.length < scanLimit) {
      const remaining = scanLimit - pending.length
      const { data: heldItems, error: heldError } = await db
        .from('newsroom_ingestion_queue')
        .select(queueColumns)
        .eq('review_status', 'pending')
        .is('rewritten_draft', null)
        .is('published_article_id', null)
        .eq('full_text_permission', 'approved')
        .not('source_full_text', 'is', null)
        .eq('editorial_auto_status', 'held')
        .lte('editorial_auto_next_attempt_at', now)
        .order('fetched_at', { ascending: true })
        .limit(remaining)
      if (heldError) throw new Error(`Could not load held editorial items: ${heldError.message}`)
      pending = [...pending, ...((heldItems || []) as QueueItem[])]
    }

    for (const item of pending) {
      if (!hasRunBudget(60_000)) { report.run_budget_deferred++; break }
      if (report.drafted >= maxDraftsPerRun || report.attempted >= maxRequestsPerRun) break
      report.scanned++
      const action = chooseAutomatedDraftAction(settings.publishing_mode, item)
      if (!action) {
        // RSS-only items enter the independent-research stage first.
        // Do not create a short briefing or count it as an article draft.
        continue
      }

      const nextAttempt = Number(item.editorial_auto_attempts || 0) + 1
      let draftSaved = false
      let retryStateRecorded = false
      report.attempted++
      try {
        const endpoint = `${url.replace(/\/$/, '')}/functions/v1/news-editorial-draft`
        const response = await fetch(endpoint, {
          method: 'POST',
          signal: AbortSignal.timeout(45_000),
          headers: {
            'Content-Type': 'application/json',
            'apikey': serviceKey,
            'Authorization': `Bearer ${serviceKey}`,
            'x-newsroom-cron-secret': expected
          },
          body: JSON.stringify({ action, item_id: item.id })
        })
        const payload = await response.json().catch(() => ({})) as Record<string, unknown>
        if (response.status === 202 && payload.pending === true && payload.error_code === 'AI_LOCAL_JOB_PENDING') {
          await updateQueueState(db, item, { editorial_auto_status: 'retry', editorial_auto_next_attempt_at: isoAfter(2), editorial_auto_last_error: 'Waiting for local Qwen; the existing job resumes on the next due run.' })
          report.local_jobs_pending++
          continue
        }
        if (!response.ok || payload.ok !== true || payload.draft_saved !== true) {
          const message = typeof payload.error === 'string' ? payload.error : `Editorial draft endpoint returned HTTP ${response.status}`
          report.errors.push(`${item.id}: ${message}`)
          // 401/503 mean the draft endpoint is misconfigured (cron secret, gateway JWT
          // check, missing OPENAI_API_KEY). That is a run-level problem, not a story
          // problem: stop the run and leave every item's attempt counter untouched.
          if (response.status === 401 || response.status === 503) {
            configFailure = true
            report.errors.push(`Run stopped: ${message} Check NEWSROOM_CRON_SECRET, AI provider settings and the news-editorial-draft deployment.`)
            break
          }
          const transient = response.status === 408 || response.status === 429 || response.status >= 500
          if (transient && nextAttempt < maxAutomationAttempts) {
            await updateQueueState(db, item, {
              editorial_auto_status: 'retry',
              editorial_auto_attempts: nextAttempt,
              editorial_auto_next_attempt_at: isoAfter(retryDelayMinutes(nextAttempt)),
              editorial_auto_last_error: message.slice(0, 1200)
            })
            report.retried++
            retryStateRecorded = true
          } else {
            await updateQueueState(db, item, {
              editorial_auto_status: 'held',
              editorial_auto_attempts: nextAttempt,
              editorial_auto_next_attempt_at: isoAfter(1440),
              editorial_auto_last_error: (transient ? `Retry limit (${maxAutomationAttempts}) reached. ` : '') + message.slice(0, 1150)
            })
            report.held++
          }
          continue
        }

        draftSaved = true
        report.drafted++
        if (payload.draft_type === 'briefing') report.briefings_saved++
        if (payload.draft_type === 'article') report.article_drafts_saved++
        if (payload.fallback_used === true) report.fallback_used_count++
        if (typeof payload.ai_provider === 'string' && payload.ai_provider) {
          const providerLabel = `${payload.ai_provider}/${typeof payload.ai_model === 'string' ? payload.ai_model : 'unknown'}`
          if (!report.providers_used.includes(providerLabel)) report.providers_used.push(providerLabel)
        }
        if (typeof payload.editorial_work_id === 'string' && payload.editorial_work_id) {
          report.editorial_work_created++
          if (report.approval_mode === 'automatic') report.system_authorization_pending++
        }
        try {
          await updateQueueState(db, item, {
          editorial_auto_status: 'drafted',
          editorial_auto_attempts: nextAttempt,
          editorial_auto_next_attempt_at: null,
          editorial_auto_last_error: null,
          editorial_auto_prepared_at: new Date().toISOString()
          }, true)
        } catch (stateError) {
          const stateMessage = stateError instanceof Error ? stateError.message : 'Automation state update failed'
          report.errors.push(`${item.id}: draft saved but automation tracking update failed: ${stateMessage}`)
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Draft request failed'
        report.errors.push(`${item.id}: ${message}`)
        if (draftSaved || retryStateRecorded) continue
        if (nextAttempt >= maxAutomationAttempts) {
          report.held++
          await updateQueueState(db, item, {
            editorial_auto_status: 'held',
            editorial_auto_attempts: nextAttempt,
            editorial_auto_next_attempt_at: isoAfter(1440),
            editorial_auto_last_error: `Retry limit (${maxAutomationAttempts}) reached. ${message}`.slice(0, 1200)
          })
        } else {
          report.retried++
          await updateQueueState(db, item, {
            editorial_auto_status: 'retry',
            editorial_auto_attempts: nextAttempt,
            editorial_auto_next_attempt_at: isoAfter(retryDelayMinutes(nextAttempt)),
            editorial_auto_last_error: message.slice(0, 1200)
          })
        }
      }
    }

    } // End manual single-source drafting lane.

    let blogQueueAvailable = false
    // Continue a researched draft with its own bounded retry clock.
    if (!configFailure && hasRunBudget(60_000)) {
      try {
        const continuationBase = () => db.from('newsroom_ingestion_queue')
          .select('id,research_editorial_attempts').eq('review_status','pending').eq('research_status','candidate_ready')
          .is('rewritten_draft',null).is('published_article_id',null)
          .eq('research_editorial_done',false)
          .lt('research_editorial_attempts',5)
          .or(`research_editorial_due_at.is.null,research_editorial_due_at.lte.${new Date().toISOString()}`)
        const automatic = settings.publishing_mode === 'automatic'
        const freshBase = () => automatic
          ? continuationBase().gte('source_published_at',new Date(Date.now()-72*60*60000).toISOString()).lte('source_published_at',new Date().toISOString())
          : continuationBase()
        const ordered = (query: any) => query.order('research_editorial_due_at',{ascending:true,nullsFirst:false}).order('source_published_at',{ascending:false,nullsFirst:false}).order('id').limit(1)
        let resultRows = await ordered(automatic && settings.require_featured_image !== false ? freshBase().not('selected_media_id','is',null) : freshBase())
        if (resultRows.error) throw resultRows.error
        if (automatic && settings.require_featured_image !== false && !resultRows.data?.length) {
          resultRows = await ordered(freshBase())
          if (resultRows.error) throw resultRows.error
        }
        const candidate = resultRows.data?.[0]
        if (candidate) report.research_continuation_selected++
        if (candidate) {
          const res = await fetch(`${url.replace(/\/$/, '')}/functions/v1/news-editorial-draft`, {
            method:'POST', headers:{Authorization:`Bearer ${serviceKey}`,apikey:serviceKey,'Content-Type':'application/json','x-newsroom-cron-secret':expected},
            body:JSON.stringify({action:'continue_researched_article',item_id:candidate.id}), signal:AbortSignal.timeout(45_000)
          }).catch(() => new Response('{}', {status:504}))
          const result = await res.json().catch(()=>({}))
          const pending = res.status === 202 && result.error_code === 'AI_LOCAL_JOB_PENDING'
          const done = res.ok && result.draft_saved === true && Boolean(result.editorial_work_id)
          const attempts = Number(candidate.research_editorial_attempts || 0) + 1
          const qualityRetry = res.status === 422
          const staleEvidence = res.status === 403 || (res.status === 422 && /research evidence|publisher authorization|research source authorization|research gate/i.test(String(result.error || ''))) 
          const {error: updateError} = await db.from('newsroom_ingestion_queue').update({...(staleEvidence ? {research_status:'held',research_next_attempt_at:isoAfter(30),research_attempted_at:null} : {}), research_editorial_attempts: pending ? candidate.research_editorial_attempts : attempts, research_editorial_due_at:done ? null : isoAfter(pending || qualityRetry ? 2 : retryDelayMinutes(attempts)),research_editorial_error:done || pending ? null : String(result.error || `Continuation HTTP ${res.status}`).slice(0,1000)}).eq('id',candidate.id)
          if(updateError) throw updateError
          if(done) {
            report.drafted++
            report.editorial_work_created++
            report.article_drafts_saved++
            if (report.approval_mode === 'automatic') report.system_authorization_pending++
            if (result.ai_provider) { const label = `${result.ai_provider}/${result.ai_model || 'unknown'}`; if (!report.providers_used.includes(label)) report.providers_used.push(label) }
            if (result.fallback_used === true) report.fallback_used_count++
          }
          else if(pending) report.local_jobs_pending++
          else if(qualityRetry && !staleEvidence) { report.held++; report.publication_held++ }
          else report.errors.push(`Research editorial continuation HTTP ${res.status}`)
        }
      } catch(error) { report.errors.push(`Research editorial continuation: ${error instanceof Error ? error.message : 'request failed'}`) }
    } else if (!configFailure) {
      report.run_budget_deferred++
    }

    if (!configFailure && settings.publishing_mode === 'automatic' && report.publication_scheduled === 0 && report.article_drafts_saved > 0) {
      try {
        const handoff=await processTrustedPublicationBatch(db,settings,1)
        report.publication_scheduled+=handoff.scheduled
        report.publication_held+=handoff.held
        report.publication_awaiting_readiness=handoff.awaiting_readiness
      } catch(error) { report.errors.push('Blog publication handoff: '+(error instanceof Error ? error.message : String(error))) }
    }



    // Import discovered leads on a research-qualified automatic candidate even while
    // local drafting is pending; manual-mode imports still wait for a draft.
    // This path is independent of discovery so a temporary provider/optimizer outage does not strand a draft.
    if (!configFailure && Deno.env.get('PRIME_MEDIA_FREE_PHOTO_DISCOVERY') !== 'false' && hasRunBudget(30_000)) {
      const retryCutoff = new Date(Date.now() - 30 * 60 * 1000).toISOString()
      const retryBase = db.from('newsroom_ingestion_queue').select('id,title,original_url,source_name,source_excerpt,source_images,photo_discovery,photo_discovery_attempted_at,photo_import_retry_at,rewritten_draft')
      const retryQuery = settings.publishing_mode === 'automatic' ? retryBase.eq('research_status','candidate_ready') : retryBase.not('rewritten_draft','is',null)
      const scopedRetryQuery = settings.publishing_mode === 'automatic'
        ? retryQuery.gte('source_published_at',new Date(Date.now()-72*60*60000).toISOString()).lte('source_published_at',new Date().toISOString()).contains('photo_discovery', {leads:[{match_type:'direct',usable:true}]})
        : retryQuery
      const retryRows = await scopedRetryQuery.eq('review_status','pending')
        .is('published_article_id',null).is('selected_media_id',null)
        .not('photo_discovery->leads->0','is',null)
        .or('photo_import_retry_at.is.null,photo_import_retry_at.lt.' + retryCutoff)
        .order('photo_discovery_attempted_at',{ascending:true,nullsFirst:true})
        .limit(1)
      if (retryRows.error) {
        report.errors.push('Photo import retry lookup: ' + retryRows.error.message)
      } else {
        const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || ''
        const cronSecret = Deno.env.get('NEWSROOM_CRON_SECRET') || ''
        const projectUrl = Deno.env.get('SUPABASE_URL') || ''
        for (const item of retryRows.data || []) {
          if (!serviceKey || cronSecret.length < 32 || !projectUrl) {
            report.photo_discovery_import_errors++
            report.errors.push('Photo import retry: server-side image import credentials are incomplete.')
            break
          }
          // Claim and timestamp the retry before downloading. This makes the 30-minute
          // retry cutoff effective after failures and prevents overlapping runs retrying
          // the same row. Do not change editorial status or image verification state.
          const retryAt = new Date().toISOString()
          const discovery = item.photo_discovery || {}
          const allLeads = Array.isArray(discovery.leads) ? discovery.leads : []
          // Remember candidates that repeatedly fail verified binary-dimension checks.
          // This is only an import-quality exclusion; provider rights metadata and
          // editorial review state remain unchanged.
          const rejectedLeadIds = Array.isArray(discovery.rejected_import_lead_ids)
            ? discovery.rejected_import_lead_ids.filter((id: unknown): id is string => typeof id === 'string').slice(-100)
            : []
          const rejectedLeadSet = new Set(rejectedLeadIds)
          const eligibleLeads = allLeads.filter((lead: any) => !rejectedLeadSet.has(String(lead?.id || '')))
          const leads = settings.publishing_mode==='automatic'
            ? eligibleLeads.filter((lead: any)=>String(lead?.match_type || '').toLowerCase()==='direct' && lead?.usable===true)
            : eligibleLeads
          const { batch, nextCursor } = photoImportRetryBatch(leads, discovery.import_retry_cursor, 1)
          const permanentlyRejectedThisRun: string[] = []
          if (!batch.length) {
            report.photo_discovery_deferred++
            report.photo_discovery_no_direct_lead++
            // Still claim this row below, so it cannot starve other candidates.
          }
          // Compare the saved discovery timestamp so a discovery refresh, a successful
          // attachment or another retry cannot be overwritten by a stale queue snapshot.
          let retryQuery = db.from('newsroom_ingestion_queue')
            .update({
              photo_import_retry_at: retryAt,
              photo_discovery: { ...discovery, import_retry_cursor: nextCursor }
            })
            .eq('id', item.id).eq('title', item.title).eq('review_status','pending')
            .is('published_article_id',null).is('selected_media_id',null)
            .not('photo_discovery->leads->0','is',null)
          retryQuery = item.photo_discovery_attempted_at == null
            ? retryQuery.is('photo_discovery_attempted_at',null)
            : retryQuery.eq('photo_discovery_attempted_at',item.photo_discovery_attempted_at)
          if(settings.publishing_mode==='automatic') retryQuery=retryQuery.eq('research_status','candidate_ready').gte('source_published_at',new Date(Date.now()-72*60*60000).toISOString()).lte('source_published_at',new Date().toISOString()).contains('photo_discovery', {leads:[{match_type:'direct',usable:true}]})
          else retryQuery=retryQuery.not('rewritten_draft','is',null)
          retryQuery = item.photo_import_retry_at == null
            ? retryQuery.is('photo_import_retry_at', null)
            : retryQuery.eq('photo_import_retry_at', item.photo_import_retry_at)
          const { data: retryClaim, error: retryClaimError } = await retryQuery.select('id').maybeSingle()
          if (retryClaimError) {
            report.photo_discovery_import_errors++
            report.errors.push('Photo import retry claim: ' + retryClaimError.message)
            continue
          }
          if (!retryClaim) continue
          let attached = false
          const failures: string[] = []
          for (const lead of batch) {
            report.photo_discovery_import_attempted++
            try {
              const outcome = await importVerifiedPhoto(db,item,lead,serviceKey,cronSecret,projectUrl,settings.publishing_mode==='automatic')
              if (outcome === 'imported' || outcome === 'duplicate') { report.photo_discovery_imported++; attached = true; break }
                   report.photo_discovery_import_skipped++
            } catch (error) {
              if (isPermanentPhotoCandidateFailure(error)) {
                // Persist the candidate exclusion so later scheduled runs do not
                // cycle back to the same image after the cursor wraps around.
                const rejectedId = String(lead?.id || '').trim()
                if (rejectedId && !rejectedLeadSet.has(rejectedId)) {
                  rejectedLeadSet.add(rejectedId)
                  permanentlyRejectedThisRun.push(rejectedId)
                }
                report.photo_discovery_import_skipped++
                continue
              }
              failures.push(error instanceof Error ? error.message.slice(0,160) : 'import failed')
            }
          }
          if (permanentlyRejectedThisRun.length) {
            const persistedRejectedIds = [...rejectedLeadSet].slice(-100)
            const { error: rejectionSaveError } = await db.from('newsroom_ingestion_queue')
              .update({
                photo_discovery: {
                  ...discovery,
                  import_retry_cursor: nextCursor,
                  rejected_import_lead_ids: persistedRejectedIds
                },
                updated_at: new Date().toISOString()
              })
              .eq('id', item.id)
              .eq('photo_import_retry_at', retryAt)
              .eq('review_status', 'pending')
              .is('published_article_id', null)
              .is('selected_media_id', null)
            if (rejectionSaveError) {
              report.photo_discovery_import_errors++
              report.errors.push('Could not persist rejected photo candidates for ' + item.id + ': ' + rejectionSaveError.message.slice(0,160))
            }
          }
          if (!attached && failures.length) {
            report.photo_discovery_import_errors++
            report.errors.push('Photo import retry for ' + item.id + ': ' + failures.join(' | ').slice(0,220))
          }
        }
      }
    } else if (!configFailure && Deno.env.get('PRIME_MEDIA_FREE_PHOTO_DISCOVERY') !== 'false') {
      report.run_budget_deferred++
    }

    if (!configFailure && settings.publishing_mode === 'automatic' && report.photo_discovery_imported > 0 && report.publication_scheduled === 0) {
      try {
        const handoff = await processTrustedPublicationBatch(db,settings,1)
        report.publication_scheduled+=handoff.scheduled
        report.publication_held+=handoff.held
        report.publication_awaiting_readiness=handoff.awaiting_readiness
      } catch(error) { report.errors.push('Image-ready publication handoff: '+(error instanceof Error ? error.message : String(error))) }
    }

    // Research one fresh and one older due brief per free-only run, concurrently.
    // Paid mode keeps a one-request cap, with a second distinct free-only job.
    // Never interpret research candidates as independently verified facts.
    // Never block new free research on a candidate waiting for the local editor/photo desk.
    // When automatic work is already available, keep one free-only lane and suppress paid search.
    if (!configFailure && hasRunBudget(RESEARCH_START_MIN_REMAINING_MS)) {
      try {
        const { data: researchSources, error: researchSourcesError } = await db
          .from('newsroom_news_sources')
          .select('id,enabled,usage_permission,rights_status,full_text_research_allowed,rights_reference,source_homepage,rights_management_mode,rights_expires_at')
          .eq('enabled', true)
          .eq('usage_permission', 'approved')
          .neq('rights_status', 'revoked')
        if (researchSourcesError) throw researchSourcesError
        const sourceRegistry = researchSources || []
        const researchSourceIds = (researchSources || []).map((source: { id: string }) => source.id)
        const researchNow = new Date().toISOString()
        const researchCutoff = new Date(Date.now()-60*60000).toISOString()
        const dueResearch = () => db
          .from('newsroom_ingestion_queue')
          .select('id,title,source_id,original_url,source_published_at,fetched_at,research_attempted_at,research_status,research_summary:research_evidence->research_summary')
          .in('source_id', researchSourceIds)
          .eq('review_status', 'pending')
          .is('rewritten_draft', null)
          .is('published_article_id', null)
          .neq('research_status', 'candidate_ready')
          .eq('research_editorial_done', false)
          // Never spend research effort on stale or future-dated RSS items.
          .gte('source_published_at', new Date(Date.now()-72*60*60000).toISOString())
          .lte('source_published_at', researchNow)
          .or(`research_next_attempt_at.is.null,research_next_attempt_at.lte.${researchNow}`)
          .or(`research_attempted_at.is.null,research_attempted_at.lt.${researchCutoff}`)
        if (researchSourceIds.length) {
          const authIds = (researchSources || []).filter(authorizedResearchSource).map(source => source.id)
          // Bounded metadata shortlists. Never send previews to Qwen or
          // mark them as evidence; the research endpoint rechecks every gate.
          const untriedFirst = (query: any) => query.order('research_attempted_at', { ascending: true, nullsFirst: true })
          const newestQuery = untriedFirst(dueResearch()).order('fetched_at', { ascending: false }).order('id').limit(80)
          const oldestQuery = untriedFirst(dueResearch()).order('fetched_at', { ascending: true }).order('id').limit(80)
          const authorizedQuery = authIds.length ? untriedFirst(dueResearch().in('source_id',authIds)).order('fetched_at',{ascending:false}).order('id').limit(40) : Promise.resolve({data:[],error:null})
          // Revisit previously corroborated stories at most once per six hours in this priority lane.
          // Keep both regular bounded lanes and the existing one-paid-request cap.
          const revisitQuery = settings.publishing_mode==='automatic'
            ? dueResearch().eq('research_status','held')
              .filter('research_evidence->research_summary->>independent_source_count','gt','0')
              .lt('research_attempted_at',new Date(Date.now()-6*60*60000).toISOString())
              .order('source_published_at',{ascending:false}).limit(40)
            : Promise.resolve({data:[],error:null})
          const [newest, oldest, authorized, revisit] = await Promise.all([newestQuery, oldestQuery, authorizedQuery, revisitQuery])
          if (newest.error) throw newest.error
          if (oldest.error) throw oldest.error
          if (authorized.error) throw authorized.error
          const loadPreview = async (items: any[]) => {
            const dates = items.map(item=>Date.parse(item.source_published_at || '')).filter(Number.isFinite)
            if (!dates.length) return []
            const start = new Date(Math.min(...dates)-3*86400000).toISOString()
            const end = new Date(Math.max(...dates)+3*86400000).toISOString()
            const {data,error} = await db.from('newsroom_ingestion_queue')
              .select('id,source_id,title,original_url,source_published_at,source_excerpt')
              .in('source_id',researchSourceIds).neq('review_status','rejected').gte('source_published_at',start).lte('source_published_at',end)
              .order('source_published_at',{ascending:false}).limit(1000)
            // Prefilter failure is not a research failure; retain FIFO fallback.
            return error ? [] : data || []
          }
          const [freshPreview, oldPreview, authorizedPreview] = await Promise.all([
            loadPreview(newest.data || []),loadPreview(oldest.data || []),loadPreview(authorized.data || [])
          ])
          const options = {automatic:settings.publishing_mode==='automatic'}
          const revisits = revisit.error ? [] : revisit.data || []
          const revisitPreview = await loadPreview(revisits)
          const freshRows=[...(newest.data||[]),...(authorized.data||[]),...revisits]
          const olderRows=oldest.data||[]
          const allPreview=[...new Map([...freshPreview,...oldPreview,...authorizedPreview,...revisitPreview].map(row=>[row.id,row])).values()]
          const keepFreeLane = settings.publishing_mode === 'automatic' && blogQueueAvailable
          const paidResearch = scheduledWebResearchEnabled && !keepFreeLane
          // A single combined rank avoids repeatedly preferring one source merely
          // because it is in the newest lane. Interleave backlog for equal-score fairness.
          let planned
          if(options.automatic) {
            const interleaved=[]
            for(let i=0;i<Math.max(freshRows.length,olderRows.length);i++){
              if(freshRows[i])interleaved.push(freshRows[i])
              if(olderRows[i])interleaved.push(olderRows[i])
            }
            const ranked=rankResearchQueueCandidates(interleaved,allPreview,researchSources||[],options)
            planned=planRoutineResearchLanes(ranked,paidResearch)
          } else {
            const fresh=rankResearchQueueCandidates(freshRows,[...freshPreview,...authorizedPreview,...revisitPreview],researchSources||[],options)
            const backlog=rankResearchQueueCandidates(olderRows,oldPreview,researchSources||[],options)
            planned=paidResearch?planResearchLanes(rankResearchQueueCandidates([...fresh,...backlog],allPreview,researchSources||[],options),[],true):planResearchLanes(fresh.slice(0,1),[...backlog,...fresh.slice(1)],false)
          }
          const lanes = keepFreeLane ? planned.slice(0,1) : planned
          const candidates = lanes.map(lane=>lane.candidate)
          report.research_shortlisted = new Set([...(newest.data||[]),...(oldest.data||[]),...(authorized.data||[]),...revisits].map(x=>x.id)).size
          report.research_preview_rows = new Set([...freshPreview,...oldPreview,...authorizedPreview,...revisitPreview].map(x=>x.id)).size
          report.research_authorized_selected = candidates.filter(x=>authIds.includes(x.source_id)).length
          const outcomes = await Promise.allSettled(lanes.map(async ({candidate,paid}) => {
          report.research_attempted++
          const response = await fetch(`${url.replace(/\/$/, '')}/functions/v1/news-article-research`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${serviceKey}`, apikey: serviceKey, 'Content-Type': 'application/json', 'x-newsroom-cron-secret': expected },
            body: JSON.stringify(scheduledResearchPayload(candidate.id, paid)),
            signal: AbortSignal.timeout(RESEARCH_ENDPOINT_TIMEOUT_MS)
          }).catch(() => new Response('{}', { status: 504 }))
          const result = await response.json().catch(() => ({}))
          const ready = response.ok && result.ok === true && result.research_ready === true
          if (!response.ok || result.ok !== true) {
            const {error: retryError} = await db.from('newsroom_ingestion_queue').update({research_next_attempt_at:isoAfter(30),research_editorial_error:`Research HTTP ${response.status}`}).eq('id',candidate.id).eq('review_status','pending').is('published_article_id',null).is('rewritten_draft',null).eq('research_editorial_done',false).neq('research_status','candidate_ready')
            if (retryError) throw retryError
            throw new Error(`Research endpoint HTTP ${response.status}; previous evidence retained.`)
          }
          const primaryEvidence = result.primary_source && typeof result.primary_source === 'object' ? result.primary_source : null
          let researchSources = Array.isArray(result.sources) ? result.sources : []
          if (typeof result.sources === 'string') { try { const parsed = JSON.parse(result.sources); if (Array.isArray(parsed)) researchSources = parsed } catch {} }
          const primaryAlreadyIncluded = primaryEvidence && researchSources.some((source: any) =>
            source?.source_id === primaryEvidence.source_id && source?.url === primaryEvidence.url &&
            source?.evidence_type === 'authorized_primary_article_text')
          const evidenceSources = primaryEvidence && !primaryAlreadyIncluded ? [primaryEvidence, ...researchSources] : researchSources
          let evidence = {
            ok: true, function_version: result.function_version, mode: result.mode, research_summary: result.research_summary,
            research_pack: result.research_pack, sources: evidenceSources, primary_source: primaryEvidence,
            original_source: result.original_source ?? null,
            original_image_candidate: result.original_source?.image_candidate || primaryEvidence?.image_candidate || null,
            limitations: result.limitations,
            discovery_leads: Array.isArray(result.discovery_leads) ? result.discovery_leads.slice(0,12) : [],
            original_url: result.original_url, rights_note: result.rights_note
          }
          // Fetch only the chosen row's prior evidence, not all shortlist bodies.
          const {data: previous,error: previousError} = await db.from('newsroom_ingestion_queue')
            .select('research_status,research_evidence,source_images,photo_discovery,source_full_text,full_text_permission').eq('id',candidate.id).eq('review_status','pending')
            .is('published_article_id',null).is('rewritten_draft',null).eq('research_editorial_done',false).neq('research_status','candidate_ready').maybeSingle()
          if (previousError) throw previousError
          if (!previous) return
          // Keep the editor's authorized matching source/preview across a temporary
          // fetch failure. Strict independent research readiness is unchanged.
          const currentPublisher = (sourceRegistry || []).find((source: any) => source.id === candidate.source_id)
          evidence = retainPrivateSourceContext(evidence, previous.research_evidence, candidate, currentPublisher)
          if (previous.research_evidence != null) {
            const {error: archiveError} = await db.from('newsroom_research_evidence_archive').insert({
              queue_id: candidate.id, source_id: candidate.source_id, prior_research_status: previous.research_status,
              research_evidence: previous.research_evidence,
              archive_reason: 'Preserved before scheduled research refresh.'
            })
            if (archiveError) throw archiveError
          }
          // Capture authorized primary text for research only; retain its existing republication permission.
          let originalImage = ''
          try {
            const candidateImage = String(result.original_source?.image_candidate || primaryEvidence?.image_candidate || '').trim()
            const imageUrl = new URL(candidateImage)
            if (imageUrl.protocol === 'https:' && !imageUrl.username && !imageUrl.password && !imageUrl.port && imageUrl.hostname.includes('.')) originalImage = imageUrl.href
          } catch {}
          const currentImages = Array.isArray(previous.source_images) ? previous.source_images : []
          const imageAlreadyPresent = originalImage && currentImages.some((entry: any) =>
            String(typeof entry === 'string' ? entry : entry?.url || entry?.image_url || entry?.src || '') === originalImage)
          const nextSourceImages = originalImage && !imageAlreadyPresent
            ? [{url:originalImage,kind:'publisher_article_og_image',source_url:result.original_url,captured_at:new Date().toISOString()}, ...currentImages]
            : currentImages
          const priorPhoto = previous.photo_discovery && typeof previous.photo_discovery === 'object' ? previous.photo_discovery : {}
          const nextPhotoDiscovery = originalImage && !imageAlreadyPresent && priorPhoto.vision?.status !== 'queued'
            ? {...priorPhoto,vision:null}
            : priorPhoto
          const { data: saved, error: saveError } = await db.from('newsroom_ingestion_queue')
            .update({ research_evidence: evidence, source_images: nextSourceImages, source_full_text: evidence.primary_source?.text ? String(evidence.primary_source.text).slice(0,50000) : (previous.source_full_text || null), full_text_permission: previous.full_text_permission || 'not_approved',
              ...(originalImage ? {photo_discovery:nextPhotoDiscovery} : {}),
              research_attempted_at: new Date().toISOString(), research_status: ready ? 'candidate_ready' : 'held',
              research_next_attempt_at: ready ? null : isoAfter(researchHoldRetryMinutes(candidate)),
              research_editorial_attempts: 0, research_editorial_due_at: null,
              research_editorial_error: ready ? null : (Array.isArray(result.limitations) ? result.limitations.join(' ').slice(0,1000) : `Research HTTP ${response.status}`) })
            .eq('id', candidate.id).eq('review_status', 'pending').is('published_article_id', null).is('rewritten_draft', null).eq('research_editorial_done',false).neq('research_status','candidate_ready').select('id').maybeSingle()
          if (saveError) throw saveError
          if (!saved) return
          if (ready) report.research_ready++
          else report.research_held++
          }))
          for (const outcome of outcomes) if (outcome.status === 'rejected') {
            report.errors.push(`Research item: ${outcome.reason instanceof Error ? outcome.reason.message : String(outcome.reason)}`)
          }
        }
      } catch (error) {
        report.errors.push(`Research continuation: ${error instanceof Error ? error.message : 'Research request failed'}`)
      }
    } else if (!configFailure) {
      report.run_budget_deferred++
    }

    // Only already-qualified evidence candidates can bypass a new research run.
    // Primary-source-only candidate promotion has been retired under the strict
    // two-independent-publisher / 300 corroboration-word publication policy.
    blogQueueAvailable = false
    if (!configFailure && settings.publishing_mode === 'automatic') {
      const {count,error:countError}=await db.from('newsroom_ingestion_queue')
        .select('id',{count:'exact',head:true})
        .eq('review_status','pending')
        .eq('research_status','candidate_ready')
        .eq('research_editorial_done',false)
        .is('rewritten_draft',null)
        .is('published_article_id',null)
        .lt('research_editorial_attempts',5)
      if (countError) report.errors.push('Qualified research queue lookup: '+countError.message)
      else blogQueueAvailable = Number(count || 0)>0
    }
    if (!configFailure && Deno.env.get('PRIME_MEDIA_FREE_PHOTO_DISCOVERY') !== 'false' && hasRunBudget(30_000)) {
      try {
        await processSourceVision(db,settings.publishing_mode==='automatic')
      } catch (error) {
        report.errors.push(
          'Source vision: ' +
          (error instanceof Error ? error.message : 'request failed')
        )
      }
    } else if (!configFailure && Deno.env.get('PRIME_MEDIA_FREE_PHOTO_DISCOVERY') !== 'false') {
      report.run_budget_deferred++
    }

    // Bounded, multi-provider photo discovery for pending newsroom items. Search results are
    // candidate metadata only: editors still select/import images; approval state is unchanged.
    if (!configFailure && Deno.env.get('PRIME_MEDIA_FREE_PHOTO_DISCOVERY') !== 'false' && hasRunBudget(40_000)) {
      try {
        const now = Date.now()
        const cutoff = new Date(now - PHOTO_NO_MATCH_RETRY_MS).toISOString()
        const recoveryCutoff = new Date(now - PHOTO_DISCOVERY_RETRY_MS).toISOString()
        const { data: providerStates, error: providerStateError } = await db
          .from('newsroom_image_provider_state')
          .select('provider,cooldown_until')
        if (providerStateError) throw providerStateError
        const readyProviders = availablePhotoProviders(providerStates, now)
        // Keep the one-story cap and existing provider pacer. If all providers
        // are paused, do not consume a queue item's retry interval.
        const photoBase = () => db
          .from('newsroom_ingestion_queue')
          .select('id,title,original_url,source_name,source_excerpt,source_full_text,full_text_permission,source_images,research_evidence,photo_discovery,photo_discovery_attempted_at,rewritten_draft')
        const eligible = () => {
          const query = settings.publishing_mode === 'automatic'
            ? photoBase().eq('research_status', 'candidate_ready')
            : photoBase()
          return query
            .eq('review_status', 'pending')
            .is('published_article_id', null)
            .is('selected_media_id', null)
            .or('photo_discovery->leads->0.is.null,photo_discovery->vision->>status.eq.ready')
            .or('photo_discovery->vision->>status.is.null,photo_discovery->vision->>status.eq.ready,photo_discovery->vision->>status.eq.failed')
            .order('full_text_permission', { ascending: true })
            .order('photo_discovery_attempted_at', { ascending: true, nullsFirst: true })
            .order('id')
        }

        const nextPhotoRow = async (preparedOnly: boolean) => {
          const base = () => preparedOnly ? eligible().not('rewritten_draft','is',null) : eligible().eq('research_status','candidate_ready')
          const results = await Promise.all([
            base().or(`photo_discovery_attempted_at.is.null,photo_discovery_attempted_at.lt.${cutoff}`).limit(1),
            ...readyProviders.map(provider => base()
              .contains('photo_discovery', { status: 'unavailable', providers: { [provider]: { status: 'unavailable' } } })
              .lt('photo_discovery_attempted_at', recoveryCutoff)
              .limit(1))
          ])
          for (const result of results) if (result.error) throw result.error
          return oldestPhotoRow(results.flatMap(result => result.data || []))
        }
        let next = null
        if (readyProviders.length) {
          next = await nextPhotoRow(true) || await nextPhotoRow(false)
        } else {
          report.photo_discovery_deferred++
        }
        const photoRows = next ? [next] : []
        for (const photoItem of photoRows) {
          const providerNames = photoRecoveryProviders(readyProviders, photoItem.photo_discovery, photoItem.photo_discovery_attempted_at, now)
          if (!providerNames.length) { report.photo_discovery_deferred++; continue }
          report.photo_discovery_attempted++
          let result
          try { result=await discoverPhotoLeads({title:photoItem.title,originalUrl:photoItem.original_url,sourceName:photoItem.source_name,sourceExcerpt:photoItem.source_excerpt,source_full_text:photoItem.source_full_text || (Array.isArray(photoItem.research_evidence?.sources) ? photoItem.research_evidence.sources.find((source:any)=>source?.evidence_type==='authorized_primary_article_text')?.text : '') || '',research_context:(Array.isArray(photoItem.research_evidence?.sources) ? photoItem.research_evidence.sources.map((source:any)=>String(source?.text || '').slice(0,3000)).join(' ') : ''),source_images:photoItem.source_images,vision_description:photoItem.photo_discovery?.vision?.description || ''},(input,init)=>persistentPhotoFetch(db,input,init), {
            providerNames,
            // Scheduled work uses one focused query and one short attempt per catalogue.
            maxQueries:1,
            maxAttempts:1,
            timeoutMs:8000,
            previousProviders: photoItem.photo_discovery_attempted_at &&
              now - Date.parse(photoItem.photo_discovery_attempted_at) < PHOTO_NO_MATCH_RETRY_MS
              ? photoItem.photo_discovery?.providers : undefined
          }) }
          catch(error) {
            result={status:'unavailable',leads:[],providers:{},error: error instanceof Error ? error.message.slice(0,200) : 'Photo provider unavailable',requires_editor_selection:true}
          }
          if (result.status === 'unavailable') {
            const providerErrors = Object.values(result.providers || {})
              .filter((provider: any) => provider?.status === 'unavailable')
              .map((provider: any) => String(provider?.error || ''))
            if (providerErrors.length && providerErrors.every(reason => /cooling down|cooldown|rate limit|retry after|overloaded/i.test(reason))) {
              report.photo_discovery_deferred++
            } else {
              report.photo_discovery_errors++
            }
          }
          const previousLeads = Array.isArray(photoItem.photo_discovery?.leads) ? photoItem.photo_discovery.leads : []
          const newLeads = Array.isArray(result.leads) ? result.leads : []
          const leadMap = new Map<string, any>()
          for (const lead of [...newLeads, ...previousLeads]) {
            const key = String(lead?.provider || '') + ':' + String(lead?.id || lead?.url || '')
            if (key !== ':' && !leadMap.has(key)) leadMap.set(key, lead)
          }
          // Apply entity/topic relevance and licence ranking from the shared
          // photo catalogue; no story-specific country or police weighting.
          const mergedLeads = rankPhotoLeads([[...leadMap.values()]]).slice(0,12)
          const visualSearchUsed = photoItem.photo_discovery?.vision?.status === 'ready' && Boolean(photoItem.photo_discovery?.vision?.description)
          const mergedDiscovery = {
            ...(photoItem.photo_discovery || {}), ...result,
            status: mergedLeads.length ? 'leads_found' : result.status,
            leads: mergedLeads,
            providers: {...(photoItem.photo_discovery?.providers || {}), ...(result.providers || {})},
            ...(visualSearchUsed ? {visual_search_attempted_at:new Date().toISOString()} : {})
          }
          const {error: saveError}=await db.from('newsroom_ingestion_queue')
            .update({photo_discovery:mergedDiscovery,photo_discovery_attempted_at:new Date().toISOString()})
            .eq('id',photoItem.id).eq('title',photoItem.title).eq('review_status','pending')
            .is('published_article_id',null).is('selected_media_id',null)
          if(saveError) throw saveError
          report.photo_discovery_leads+=Array.isArray(result.leads)?result.leads.length:0

          // Automatically import one independently licensed lead for a prepared draft.
          // The importer rechecks the exact provider record, licence and image bytes.
          if (photoItem.rewritten_draft && mergedLeads.length > 0) {
            const {error: importMarkError} = await db.from('newsroom_ingestion_queue')
              .update({photo_import_retry_at:new Date().toISOString()})
              .eq('id',photoItem.id).eq('review_status','pending')
              .is('published_article_id',null).is('selected_media_id',null)
            if (importMarkError) throw importMarkError
            const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || ''
            const cronSecret = Deno.env.get('NEWSROOM_CRON_SECRET') || ''
            const projectUrl = Deno.env.get('SUPABASE_URL') || ''
            if (!serviceKey || cronSecret.length < 32 || !projectUrl) {
              report.photo_discovery_import_errors++
              report.errors.push('Photo import: server-side image import credentials are incomplete.')
            } else {
              let attached = false
              const failures: string[] = []
              // Import one image per worker run; remaining licensed leads stay queued for a later retry.
              for (const lead of mergedLeads.slice(0,1)) {
                report.photo_discovery_import_attempted++
                try {
                  const outcome = await importVerifiedPhoto(db, photoItem, lead, serviceKey, cronSecret, projectUrl, settings.publishing_mode==='automatic')
                  if (outcome === 'imported' || outcome === 'duplicate') { report.photo_discovery_imported++; attached = true; break }
                   report.photo_discovery_import_skipped++
                } catch (error) {
              if (isPermanentPhotoCandidateFailure(error)) {
                // The retry cursor has already advanced. Skip this unusable candidate
                // without marking the entire scheduled run failed or retrying it forever.
                report.photo_discovery_import_skipped++
                continue
              }
              failures.push(error instanceof Error ? error.message.slice(0,160) : 'import failed')
            }
              }
              if (!attached && failures.length) {
                report.photo_discovery_import_errors++
                report.errors.push('Photo import for ' + photoItem.id + ': ' + failures.join(' | ').slice(0,220))
              }
            }
          }
        }
      } catch(error) { report.errors.push(`Photo discovery: ${error instanceof Error ? error.message : 'request failed'}`) }
    } else if (!configFailure && Deno.env.get('PRIME_MEDIA_FREE_PHOTO_DISCOVERY') !== 'false') {
      report.run_budget_deferred++
    }

    // In automatic mode, prepare one private source-only editor preview only
    // when no strict-gate candidate is available and the local fleet is idle.
    // Unlike manual drafts, these previews leave rewritten_draft unset.
    if (!configFailure && settings.publishing_mode === 'automatic' && !blogQueueAvailable &&
        report.research_ready === 0 && report.local_jobs_pending === 0 &&
        Deno.env.get('PRIME_MEDIA_LOCAL_QUEUE_ENABLED') === 'true' && hasRunBudget(30_000)) {
      try {
        const verification = await processManualVerificationDrafts(db, settings)
        report.manual_verification_submitted = verification.submitted
        report.manual_verification_pending = verification.pending
        report.manual_verification_saved = verification.saved
        report.manual_verification_screened_out = verification.screened_out
        report.local_jobs_pending += verification.pending
        for (const error of verification.errors) report.errors.push('Private editor preview: ' + error)
      } catch(error) { report.errors.push('Private editor preview: '+(error instanceof Error ? error.message : String(error))) }
    } else if (!configFailure && settings.publishing_mode === 'automatic' && !blogQueueAvailable && report.research_ready === 0 && report.local_jobs_pending === 0 && Deno.env.get('PRIME_MEDIA_LOCAL_QUEUE_ENABLED') === 'true') {
      report.run_budget_deferred++
    }

    runStatus = calculateAutomationRunStatus(report, { configFailure })
    const { error: logError } = await db.from('newsroom_automation_run_log').insert({
      run_type: 'editorial_preparation',
      publishing_mode: report.mode,
      status: runStatus,
      attempted: report.attempted,
      drafted: report.drafted,
      held: report.held,
      error_count: report.errors.length,
      details: {
        photo_discovery_attempted: report.photo_discovery_attempted,
        photo_discovery_leads: report.photo_discovery_leads,
        photo_discovery_errors: report.photo_discovery_errors,
        photo_discovery_deferred: report.photo_discovery_deferred,
        photo_discovery_import_attempted: report.photo_discovery_import_attempted,
        photo_discovery_imported: report.photo_discovery_imported,
        photo_discovery_import_errors: report.photo_discovery_import_errors,
        photo_discovery_import_skipped: report.photo_discovery_import_skipped,
        photo_discovery_no_direct_lead: report.photo_discovery_no_direct_lead,
        research_attempted: report.research_attempted,
        run_budget_deferred: report.run_budget_deferred,
        research_continuation_selected: report.research_continuation_selected,
        research_shortlisted: report.research_shortlisted,
        research_preview_rows: report.research_preview_rows,
        research_authorized_selected: report.research_authorized_selected,
        research_ready: report.research_ready,
        research_held: report.research_held,
        manual_verification_submitted: report.manual_verification_submitted,
        manual_verification_pending: report.manual_verification_pending,
        manual_verification_saved: report.manual_verification_saved,
        manual_verification_screened_out: report.manual_verification_screened_out,
        scanned: report.scanned,
        briefings_saved: report.briefings_saved,
        article_drafts_saved: report.article_drafts_saved,
        retried: report.retried,
        local_jobs_pending: report.local_jobs_pending,
        errors: report.errors.slice(0, 20),
        scan_limit: scanLimit,
        max_drafts_per_run: maxDraftsPerRun,
        max_attempts_per_item: maxAutomationAttempts,
        approval_mode: report.approval_mode,
        approval_mode_mismatch: approvalModeMismatch,
        system_authorization_pending: report.system_authorization_pending,
        publication_scheduled: report.publication_scheduled,
        publication_held: report.publication_held,
        publication_awaiting_readiness: report.publication_awaiting_readiness,
        publication_handoff_skipped: report.publication_handoff_skipped,
        editorial_work_created: report.editorial_work_created,
        fallback_used_count: report.fallback_used_count,
        providers_used: report.providers_used,
        config_failure: configFailure
      }
    })
    if (logError) throw new Error(`Drafting finished but execution log could not be saved: ${logError.message}`)

    const { data: finishData, error: finishError } = await db.rpc('newsroom_finish_scheduled_editorial_run', { p_status: runStatus })
    const { data: finishState, error: finishStateError } = await db.from('newsroom_automation_settings')
      .select('editorial_lease_until').eq('id',1).maybeSingle()
    if (finishStateError) throw new Error(`Could not verify editorial lease release: ${finishStateError.message}`)
    if (finishError || finishData !== true || finishState?.editorial_lease_until) {
      const { error: releaseError } = await db.from('newsroom_automation_settings')
        .update({ editorial_lease_until:null, last_editorial_run_at:new Date().toISOString(), last_editorial_run_status:runStatus })
        .eq('id',1)
      if (releaseError) throw new Error(`Could not release editorial lease: ${releaseError.message}`)
      console.warn('Editorial lease released using guarded service-role fallback.', finishError?.message || 'Finish RPC did not clear the lease.')
    }
    claimed = false

    return json(200, {
      ok: true,
      ...report,
      status: runStatus,
      message: `${report.drafted} private draft(s) prepared; ${report.editorial_work_created} editable article work record(s) created; ${report.held} item(s) held; ${report.retried} item(s) scheduled for retry. Approval policy: ${report.approval_mode}. ${report.approval_mode === 'automatic' ? `${report.system_authorization_pending} new work record(s) await publication readiness; ${report.publication_scheduled} eligible attributed item(s) system-authorized and scheduled; ${report.publication_held} handoff(s) held. Source permissions and current-content integrity are checked by the system.` : 'Human editorial approval remains compulsory.'} No article was published by the preparation worker.`
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unexpected editorial worker failure'
    console.error('newsroom-automation-worker:', message)
    if (!report.errors.includes(message)) report.errors.push(message)
    const failureStatus = calculateAutomationRunStatus(report, { configFailure })
    if (claimed) {
      await Promise.resolve(db.from('newsroom_automation_run_log').insert({
        run_type: 'editorial_preparation',
        publishing_mode: report.mode === 'manual' ? 'manual' : report.mode,
        status: failureStatus,
        attempted: report.attempted,
        drafted: report.drafted,
        held: report.held,
        error_count: report.errors.length,
        details: { run_budget_deferred: report.run_budget_deferred, manual_verification_saved: report.manual_verification_saved, manual_verification_submitted: report.manual_verification_submitted, manual_verification_pending: report.manual_verification_pending, manual_verification_screened_out: report.manual_verification_screened_out, scanned: report.scanned, briefings_saved: report.briefings_saved, article_drafts_saved: report.article_drafts_saved, retried: report.retried, local_jobs_pending: report.local_jobs_pending, approval_mode: report.approval_mode, approval_mode_mismatch: report.approval_mode_mismatch, system_authorization_pending: report.system_authorization_pending, publication_scheduled: report.publication_scheduled, publication_held: report.publication_held, publication_awaiting_readiness: report.publication_awaiting_readiness, publication_handoff_skipped: report.publication_handoff_skipped, editorial_work_created: report.editorial_work_created, fallback_used_count: report.fallback_used_count, providers_used: report.providers_used, errors: report.errors.slice(0, 20), scan_limit: scanLimit, max_drafts_per_run: maxDraftsPerRun, config_failure: configFailure }
      })).catch(() => null)
      await Promise.resolve(db.rpc('newsroom_finish_scheduled_editorial_run', { p_status: failureStatus })).catch(() => null)
    }
    return json(500, { ok: false, error: message, status: failureStatus, ...report })
  }
})


