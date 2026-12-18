// THE PRIME MEDIA — scheduled AI editorial preparation worker.
// Prepares private queue drafts and schedules eligible attributed trusted-source reports.
// It never verifies its own output or publishes directly. In manual approval mode, pending human editorial approval remains the publication gate.
import 'jsr:@supabase/functions-js/edge-runtime.d.ts'
import { createClient } from 'npm:@supabase/supabase-js@2'
import { chooseAutomatedDraftAction, isEligibleForAutomatedPreparation } from '../_shared/automationPolicy.mjs'
import { calculateAutomationRunStatus } from '../_shared/automationRunStatus.mjs'
import { processTrustedPublicationBatch } from '../_shared/publicationHandoff.mjs'

import { discoverPhotoLeads, providerReady } from '../_shared/scheduledPhotoDiscovery.mjs'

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

  if (response.status === 429 || response.status === 503) {
    const failures = Number(state?.failure_count || 0) + 1
    const exponential = Math.min(6 * 60 * 60_000, 15 * 60_000 * (2 ** Math.min(5, failures - 1)))
    const delay = Math.max(retryAfterMilliseconds(response.headers.get('retry-after')) || 0, exponential)
    const now = new Date()
    const { error: saveError } = await db.from('newsroom_image_provider_state').upsert({
      provider, cooldown_until: new Date(now.getTime() + delay).toISOString(),
      failure_count: failures, last_status: response.status,
      last_error: `HTTP ${response.status}`,
      last_attempt_at: now.toISOString(), updated_at: now.toISOString()
    })
    if (saveError) throw new Error(`Could not persist ${provider} rate-limit cooldown: ${saveError.message}`)
    return response
  }

  if (response.ok) {
    const payload = await response.clone().json().catch(() => null)
    const payloadError = payload && typeof payload === 'object'
      ? String((payload as Record<string, unknown>).error || (payload as Record<string, unknown>).detail || (payload as Record<string, unknown>).message || '')
      : ''
    if (/overloaded|rate.?limit|too many requests|429|quota/i.test(payloadError)) {
      const failures = Number(state?.failure_count || 0) + 1
      const exponential = Math.min(6 * 60 * 60_000, 15 * 60_000 * (2 ** Math.min(5, failures - 1)))
      const retryMatch = payloadError.match(/retry after (\d+)\s*(seconds?|minutes?)/i)
      const retryMs = retryMatch
        ? Number(retryMatch[1]) * (/minute/i.test(retryMatch[2]) ? 60_000 : 1_000)
        : 0
      const now = new Date()
      const { error: saveError } = await db.from('newsroom_image_provider_state').upsert({
        provider, cooldown_until: new Date(now.getTime() + Math.max(exponential, retryMs)).toISOString(),
        failure_count: failures, last_status: 429, last_error: payloadError.slice(0, 500),
        last_attempt_at: now.toISOString(), updated_at: now.toISOString()
      })
      if (saveError) throw new Error(`Could not persist ${provider} catalogue cooldown: ${saveError.message}`)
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
  db: ReturnType<typeof createClient<any>>
): Promise<void> {

  const eligible = () => db.from('newsroom_ingestion_queue')
    .select('id,title,source_images,photo_discovery')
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

    if (!data) return

    if (['queued','processing'].includes(data.status)) return

    const description = String(
      data.result_payload?.description || ''
    ).trim().slice(0,2000)

    const completed =
      data.status === 'completed' && Boolean(description)

    const next = {
      ...pending.photo_discovery,
      vision: {
        ...state,
        status: completed ? 'ready' : 'failed',
        description: completed ? description : '',
        completed_at: new Date().toISOString(),
        error: completed ? null : String(
          data.error_message || 'Vision inference unavailable'
        ).slice(0,300)
      }
    }

    const { error: saveError } = await db
      .from('newsroom_ingestion_queue')
      .update({
        photo_discovery: next,
        ...(completed ? {photo_discovery_attempted_at:null} : {})
      })
      .eq('id',pending.id)
      .eq('review_status','pending')
      .is('published_article_id',null)
      .is('selected_media_id',null)
      .eq('photo_discovery->vision->>job_id',state.job_id)

    if (saveError) throw saveError

    return
  }

  const { data: rows, error } = await eligible()
    .is('photo_discovery->vision->status',null)
    .is('photo_discovery->leads->0',null)
    .not('source_images->0','is',null)
    .order('fetched_at',{ascending:false})
    .limit(30)

  if (error) throw error

  const selected = (rows || []).find(
    row => Boolean(visionImage(row.source_images))
  )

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
  let claimed = false
  let runStatus: 'success' | 'partial' | 'failed' | 'skipped' = 'failed'
  const report = {
    photo_discovery_attempted: 0,
    photo_discovery_leads: 0,
    photo_discovery_errors: 0,
    photo_discovery_deferred: 0,
    research_attempted: 0,
    research_ready: 0,
    research_held: 0,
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
  let configFailure = false

  try {
    const { data: settings, error: settingsError } = await db
      .from('newsroom_automation_settings')
      .select('editorial_auto_enabled,publishing_mode,approval_mode,editorial_interval_minutes')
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
        .eq('editorial_auto_status', 'held')
        .lte('editorial_auto_next_attempt_at', now)
        .order('fetched_at', { ascending: true })
        .limit(remaining)
      if (heldError) throw new Error(`Could not load held editorial items: ${heldError.message}`)
      pending = [...pending, ...((heldItems || []) as QueueItem[])]
    }

    for (const item of pending) {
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
          signal: AbortSignal.timeout(130_000),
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

    // Research one saved brief per run, separately from AI drafting and permissions.
    // Never interpret research candidates as independently verified facts.
    if (!configFailure) {
      try {
        const { data: researchSources, error: researchSourcesError } = await db
          .from('newsroom_news_sources')
          .select('id')
          .eq('enabled', true)
          .eq('usage_permission', 'approved')
          .neq('rights_status', 'revoked')
        if (researchSourcesError) throw researchSourcesError
        const researchSourceIds = (researchSources || []).map((source: { id: string }) => source.id)
        const { data: candidates, error: researchQueueError } = await db
          .from('newsroom_ingestion_queue')
          .select('id,title,source_id,research_attempted_at,research_status,research_evidence,rewritten_draft')
          .in('source_id', researchSourceIds)
          .eq('review_status', 'pending')
          .is('rewritten_draft', null)
          .is('published_article_id', null)
          .neq('research_status', 'candidate_ready')
          .eq('research_editorial_done', false)
          .or(`research_next_attempt_at.is.null,research_next_attempt_at.lte.${new Date().toISOString()}`)
          .or(`research_attempted_at.is.null,research_attempted_at.lt.${new Date(Date.now()-86400000).toISOString()}`)
          .order('research_attempted_at', { ascending: true, nullsFirst: true })
          .order('fetched_at', { ascending: false })
          .limit(1)
        if (researchQueueError) throw researchQueueError
        const candidate = candidates?.[0]
        if (candidate) {
          report.research_attempted++
          const response = await fetch(`${url.replace(/\/$/, '')}/functions/v1/news-article-research`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${serviceKey}`, apikey: serviceKey, 'Content-Type': 'application/json', 'x-newsroom-cron-secret': expected },
            body: JSON.stringify({ item_id: candidate.id }),
            signal: AbortSignal.timeout(60000)
          }).catch(() => new Response('{}', { status: 504 }))
          const result = await response.json().catch(() => ({}))
          const ready = response.ok && result.ok === true && result.research_ready === true
          if (!response.ok || result.ok !== true) {
            const {error: retryError} = await db.from('newsroom_ingestion_queue').update({research_next_attempt_at:isoAfter(30),research_editorial_error:`Research HTTP ${response.status}`}).eq('id',candidate.id).eq('review_status','pending').eq('research_editorial_done',false)
            if (retryError) throw retryError
            throw new Error(`Research endpoint HTTP ${response.status}; previous evidence retained.`)
          }
          const evidence = {
            ok: true, function_version: result.function_version, mode: result.mode, research_summary: result.research_summary,
            research_pack: result.research_pack, sources: result.sources, primary_source: result.primary_source ?? null, limitations: result.limitations,
            discovery_leads: Array.isArray(result.discovery_leads) ? result.discovery_leads.slice(0,12) : [],
            original_url: result.original_url, rights_note: result.rights_note
          }
          if (candidate.research_evidence != null) {
            const {error: archiveError} = await db.from('newsroom_research_evidence_archive').insert({
              queue_id: candidate.id, source_id: candidate.source_id, prior_research_status: candidate.research_status,
              research_evidence: candidate.research_evidence,
              archive_reason: 'Preserved before scheduled research refresh.'
            })
            if (archiveError) throw archiveError
          }
          // Store evidence separately; never change source_full_text or full_text_permission.
          const { error: saveError } = await db.from('newsroom_ingestion_queue')
            .update({ research_evidence: evidence, research_attempted_at: new Date().toISOString(), research_status: ready ? 'candidate_ready' : 'held', research_next_attempt_at: ready ? null : isoAfter(1440), research_editorial_attempts: 0, research_editorial_due_at: null, research_editorial_error: ready ? null : (Array.isArray(result.limitations) ? result.limitations.join(' ').slice(0,1000) : `Research HTTP ${response.status}`) })
            .eq('id', candidate.id).eq('review_status', 'pending').is('published_article_id', null)
          if (saveError) throw saveError
          if (ready) report.research_ready++
          else report.research_held++
        }
      } catch (error) {
        report.errors.push(`Research continuation: ${error instanceof Error ? error.message : 'Research request failed'}`)
      }
    }

    // Continue one researched brief, with its own bounded retry clock. No approval or publication here.
    if (!configFailure) {
      try {
        const {data: rows, error} = await db.from('newsroom_ingestion_queue')
          .select('id,research_editorial_attempts').eq('review_status','pending').eq('research_status','candidate_ready')
          .is('rewritten_draft',null).is('published_article_id',null)
          .eq('research_editorial_done',false)
          .lt('research_editorial_attempts',5)
          .or(`research_editorial_due_at.is.null,research_editorial_due_at.lte.${new Date().toISOString()}`)
          .order('research_editorial_due_at',{ascending:true,nullsFirst:true}).limit(1)
        if (error) throw error
        const candidate = rows?.[0]
        if (candidate) {
          const res = await fetch(`${url.replace(/\/$/, '')}/functions/v1/news-editorial-draft`, {
            method:'POST', headers:{Authorization:`Bearer ${serviceKey}`,apikey:serviceKey,'Content-Type':'application/json','x-newsroom-cron-secret':expected},
            body:JSON.stringify({action:'continue_researched_article',item_id:candidate.id}), signal:AbortSignal.timeout(130_000)
          }).catch(() => new Response('{}', {status:504}))
          const result = await res.json().catch(()=>({}))
          const pending = res.status === 202 && result.error_code === 'AI_LOCAL_JOB_PENDING'
          const done = res.ok && result.draft_saved === true && Boolean(result.editorial_work_id)
          const attempts = Number(candidate.research_editorial_attempts || 0) + 1
          const staleEvidence = res.status === 403 || (res.status === 422 && /research evidence|publisher authorization|research source authorization/i.test(String(result.error || ''))) 
          const {error: updateError} = await db.from('newsroom_ingestion_queue').update({...(staleEvidence ? {research_status:'held',research_next_attempt_at:isoAfter(30),research_attempted_at:null} : {}), research_editorial_attempts: pending ? candidate.research_editorial_attempts : attempts, research_editorial_due_at:isoAfter(pending ? 2 : retryDelayMinutes(attempts)),research_editorial_error:done || pending ? null : String(result.error || `Continuation HTTP ${res.status}`).slice(0,1000)}).eq('id',candidate.id)
          if(updateError) throw updateError
          if(done) {
            report.drafted++
            report.editorial_work_created++
            report.article_drafts_saved++
            if (report.approval_mode === 'automatic') report.system_authorization_pending++
            if (result.ai_provider) { const label = `${result.ai_provider}/${result.ai_model || 'unknown'}`; if (!report.providers_used.includes(label)) report.providers_used.push(label) }
            if (result.fallback_used === true) report.fallback_used_count++
          }
          else if(!pending) report.errors.push(`Research editorial continuation HTTP ${res.status}`)
        }
      } catch(error) { report.errors.push(`Research editorial continuation: ${error instanceof Error ? error.message : 'request failed'}`) }
    }

    if (!configFailure &&
        Deno.env.get('PRIME_MEDIA_FREE_PHOTO_DISCOVERY') !== 'false') {
      try {
        await processSourceVision(db)
      } catch (error) {
        report.errors.push(
          'Source vision: ' +
          (error instanceof Error ? error.message : 'request failed')
        )
      }
    }

    // Bounded, multi-provider photo discovery for pending newsroom items. Search results are
    // candidate metadata only: editors still select/import images; approval state is unchanged.
    if (!configFailure && Deno.env.get('PRIME_MEDIA_FREE_PHOTO_DISCOVERY') !== 'false') {
      try {
        const cutoff = new Date(Date.now() - 6 * 60 * 60 * 1000).toISOString()
        const configuredBatch = Number(Deno.env.get('PRIME_MEDIA_PHOTO_DISCOVERY_BATCH_SIZE') || 2)
        const photoBatchSize = Number.isFinite(configuredBatch) ? Math.max(1, Math.min(3, Math.floor(configuredBatch))) : 2
        const eligible = () => db.from('newsroom_ingestion_queue')
          .select('id,title,original_url,source_name,source_excerpt,source_images,photo_discovery').eq('review_status','pending')
          .is('published_article_id',null).is('selected_media_id',null)
          .is('photo_discovery->leads->0',null)
          .or(`photo_discovery_attempted_at.is.null,photo_discovery_attempted_at.lt.${cutoff}`)
          .order('photo_discovery_attempted_at',{ascending:true,nullsFirst:true}).order('id')
        // Reserve at most two places for prepared drafts. Fill the rest oldest first.
        const priority = await eligible().not('rewritten_draft','is',null).limit(Math.min(2,photoBatchSize))
        if (priority.error) throw priority.error
        const backlog = await eligible().limit(photoBatchSize)
        if (backlog.error) throw backlog.error
        const photoRows = Array.from(new Map([...(priority.data || []), ...(backlog.data || [])]
          .map(item => [item.id,item] as const)).values()).slice(0,photoBatchSize)
        for (const photoItem of photoRows || []) {
          if (!providerReady('Wikimedia Commons') && !providerReady('Openverse')) {
            report.photo_discovery_deferred += (photoRows || []).length - report.photo_discovery_attempted
            break
          }
          report.photo_discovery_attempted++
          let result
          try { result=await discoverPhotoLeads({title:photoItem.title,originalUrl:photoItem.original_url,sourceName:photoItem.source_name,sourceExcerpt:photoItem.source_excerpt,source_images:photoItem.source_images,vision_description:photoItem.photo_discovery?.vision?.description || ''},(input,init)=>persistentPhotoFetch(db,input,init)) }
          catch(error) {
            result={status:'unavailable',leads:[],providers:{},error: error instanceof Error ? error.message.slice(0,200) : 'Photo provider unavailable',requires_editor_selection:true}
          }
          if (result.status === 'unavailable') {
            const providerErrors = Object.values(result.providers || {}).map((provider: any) => String(provider?.error || '')).join(' ')
            if (/cooling down|provider-wide cooldown/i.test(providerErrors)) report.photo_discovery_deferred++
            else report.photo_discovery_errors++
          }
          const {error: saveError}=await db.from('newsroom_ingestion_queue')
            .update({photo_discovery:{...(photoItem.photo_discovery || {}),...result},photo_discovery_attempted_at:new Date().toISOString()})
            .is('photo_discovery->leads->0',null)
            .eq('id',photoItem.id).eq('title',photoItem.title).eq('review_status','pending')
            .is('published_article_id',null).is('selected_media_id',null)
          if(saveError) throw saveError
          report.photo_discovery_leads+=Array.isArray(result.leads)?result.leads.length:0
        }
      } catch(error) { report.errors.push(`Photo discovery: ${error instanceof Error ? error.message : 'request failed'}`) }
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
        research_attempted: report.research_attempted,
        research_ready: report.research_ready,
        research_held: report.research_held,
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

    const { error: finishError } = await db.rpc('newsroom_finish_scheduled_editorial_run', { p_status: runStatus })
    if (finishError) throw new Error(`Could not finish editorial run: ${finishError.message}`)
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
        details: { scanned: report.scanned, briefings_saved: report.briefings_saved, article_drafts_saved: report.article_drafts_saved, retried: report.retried, local_jobs_pending: report.local_jobs_pending, approval_mode: report.approval_mode, approval_mode_mismatch: report.approval_mode_mismatch, system_authorization_pending: report.system_authorization_pending, publication_scheduled: report.publication_scheduled, publication_held: report.publication_held, publication_awaiting_readiness: report.publication_awaiting_readiness, publication_handoff_skipped: report.publication_handoff_skipped, editorial_work_created: report.editorial_work_created, fallback_used_count: report.fallback_used_count, providers_used: report.providers_used, errors: report.errors.slice(0, 20), scan_limit: scanLimit, max_drafts_per_run: maxDraftsPerRun, config_failure: configFailure }
      })).catch(() => null)
      await Promise.resolve(db.rpc('newsroom_finish_scheduled_editorial_run', { p_status: failureStatus })).catch(() => null)
    }
    return json(500, { ok: false, error: message, status: failureStatus, ...report })
  }
})
