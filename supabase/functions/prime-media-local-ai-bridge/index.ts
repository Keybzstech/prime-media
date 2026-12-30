import { createClient } from 'npm:@supabase/supabase-js@2'

function corsHeadersFor(req: Request): Record<string, string> {
  const origin = req.headers.get('origin') || ''
  const configured = [Deno.env.get('PRIME_MEDIA_ALLOWED_ORIGINS') || '', Deno.env.get('NEWSROOM_ADMIN_ORIGIN') || '', Deno.env.get('PRIME_MEDIA_FLEET_ORIGIN') || ''].join(',')
    .split(',').map(value => value.trim().replace(/\/$/, '')).filter(Boolean)
  const allowed = new Set([
    'https://the-prime-media.pages.dev',
    'https://the-prime-media.netlify.app',
    'http://localhost:5173',
    'http://127.0.0.1:5173',
    'http://localhost:5199',
    'http://127.0.0.1:5199',
    ...configured,
  ])
  const headers: Record<string, string> = {
    'Access-Control-Allow-Headers': 'authorization, content-type, apikey, x-client-info, x-supabase-api-version, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version, x-supabase-client-version',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Cache-Control': 'no-store',
    'Vary': 'Origin',
  }
  if (origin && allowed.has(origin)) headers['Access-Control-Allow-Origin'] = origin
  return headers
}

function reply(body: Record<string, unknown> | null, status = 200, cors: Record<string, string> = {}): Response {
  return new Response(body === null ? null : JSON.stringify(body), { status, headers: { ...cors, ...(body === null ? {} : { 'Content-Type': 'application/json; charset=utf-8' }), 'X-Content-Type-Options': 'nosniff' } })
}
function record(v: unknown): v is Record<string, unknown> { return !!v && typeof v === 'object' && !Array.isArray(v) }
async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return [...new Uint8Array(digest)].map(v => v.toString(16).padStart(2, '0')).join('')
}

Deno.serve(async (req: Request) => {
  const send = (body: Record<string, unknown> | null, status = 200) => reply(body, status, corsHeadersFor(req))
  if (req.method === 'OPTIONS') return send(null, 204)
  if (req.method !== 'POST') return send({ error: 'POST required' }, 405)
  const supabaseUrl = Deno.env.get('SUPABASE_URL') || ''
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || ''
  if (!supabaseUrl || !serviceKey) return send({ error: 'Bridge server configuration incomplete' }, 503)
  const maxBytes = 1_000_000
  const raw = Number(req.headers.get('content-length') || 0)
  if (raw > maxBytes) return send({ error: 'Request too large' }, 413)
  let body: Record<string, unknown>
  try {
    const reader = req.body?.getReader()
    if (!reader) return send({ error: 'JSON object required' }, 400)
    const decoder = new TextDecoder()
    let size = 0, json = ''
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > maxBytes) { await reader.cancel(); return send({ error: 'Request too large' }, 413) }
      json += decoder.decode(value, { stream: true })
    }
    const value = JSON.parse(json + decoder.decode())
    if (!record(value)) return send({ error: 'JSON object required' }, 400)
    body = value
  } catch { return send({ error: 'Invalid JSON' }, 400) }
  const auth = req.headers.get('authorization') || ''
  const supplied = auth.startsWith('Bearer ') ? auth.slice(7) : ''
  const db = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })

  // Admin/Subadmin eligibility is checked against the authenticated Prime Media profile.
  async function requireAdmin() {
    if (supplied.length < 20) return { ok: false as const, status: 401, error: 'Prime Media Admin or Subadmin login required' }
    const { data: authData, error: authError } = await db.auth.getUser(supplied)
    if (authError || !authData?.user?.id || authData.user.is_anonymous === true || authData.user.app_metadata?.provider === 'anonymous') return { ok: false as const, status: 401, error: 'Login expired. Sign in again.' }
    const { data: profile, error: profileError } = await db.from('profiles').select('role').eq('id', authData.user.id).maybeSingle()
    if (profileError || !['admin', 'subadmin'].includes(String(profile?.role || '').toLowerCase())) {
      return { ok: false as const, status: 403, error: 'Only authenticated Admin or Subadmin accounts can register or manage local AI laptops.' }
    }
    // Evaluate the account-state RPC with the actual user JWT, not the service role.
    const actor = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${supplied}` } }
    })
    const { data: active, error: activeError } = await actor.rpc('newsroom_account_is_active')
    if (activeError || active !== true) return { ok: false as const, status: 403, error: 'An active newsroom account is required.' }
    return { ok: true as const, userId: authData.user.id }
  }

  if (['register', 'list_workers', 'revoke_worker'].includes(String(body.action))) {
    const admin = await requireAdmin()
    if (!admin.ok) return send({ error: admin.error }, admin.status)

    if (body.action === 'register') {
      const workerName = String(body.worker_name || '').trim().slice(0, 120)
      const workerToken = String(body.worker_token || '')
      if (workerName.length < 2 || workerToken.length < 40 || workerToken.length > 256) return send({ error: 'Invalid worker registration data' }, 400)
      const { data, error } = await db.rpc('prime_media_register_local_ai_worker', {
        p_worker_name: workerName,
        p_token_hash: await sha256(workerToken),
        p_created_by: admin.userId,
      })
      if (error) { console.error('Worker registration failed:', error.message); return send({ error: 'Worker registration failed' }, 500) }
      return send({ success: true, worker_id: data })
    }

    if (body.action === 'list_workers') {
      const { data, error } = await db.rpc('prime_media_list_local_ai_workers')
      if (error) { console.error('Worker listing failed:', error.message); return send({ error: 'Unable to list workers' }, 500) }
      const { data: queue, error: queueError } = await db.rpc('prime_media_local_ai_fleet_status')
      return send({ success: true, workers: data || [], queue: queueError ? null : queue })
    }

    if (body.action === 'revoke_worker') {
      if (typeof body.worker_id !== 'string') return send({ error: 'worker_id is required' }, 400)
      const { data, error } = await db.rpc('prime_media_revoke_local_ai_worker', { p_worker_id: body.worker_id })
      if (error) { console.error('Worker revocation failed:', error.message); return send({ error: 'Unable to revoke worker' }, 500) }
      return send({ success: data === true })
    }
  }

  // Normal worker actions use only that laptop's unique, revocable token.
  if (supplied.length < 40) return send({ error: 'Registered laptop credential required' }, 401)
  const { data: workerId, error: authError } = await db.rpc('prime_media_authenticate_local_ai_worker', { p_token_hash: await sha256(supplied) })
  if (authError || typeof workerId !== 'string') return send({ error: 'Laptop is not registered or has been revoked' }, 401)

  if (body.action === 'health') return send({ success: true, service: 'prime-media-local-ai-bridge', worker_id: workerId })
  if (body.action === 'claim') {
    const { data, error } = await db.rpc('prime_media_claim_local_ai_job', { p_worker_id: workerId, p_lease_seconds: 600 })
    if (error) { console.error('Claim failed:', error.message); return send({ error: 'Unable to claim job' }, 500) }
    return send({ success: true, job: Array.isArray(data) && data.length ? data[0] : null })
  }
  if (body.action === 'heartbeat') {
    const { data, error } = await db.rpc('prime_media_heartbeat_local_ai_job', {
      p_job_id: body.job_id, p_claim_token: body.claim_token, p_worker_id: workerId, p_lease_seconds: 600,
    })
    if (error) { console.error('Heartbeat failed:', error.message); return send({ error: 'Heartbeat failed' }, 500) }
    return send({ success: data === true })
  }
  if (body.action === 'complete') {
    if (typeof body.job_id !== 'string' || typeof body.claim_token !== 'string' || !['completed', 'failed'].includes(String(body.status))) return send({ error: 'Invalid completion request' }, 400)
    if (body.status === 'completed' && !record(body.result)) return send({ error: 'Completed jobs require a JSON object result' }, 400)
    const { data, error } = await db.rpc('prime_media_complete_local_ai_job', {
      p_job_id: body.job_id, p_claim_token: body.claim_token, p_worker_id: workerId,
      p_status: body.status, p_result: body.result ?? null, p_error: typeof body.error === 'string' ? body.error.slice(0, 2000) : null,
    })
    if (error) { console.error('Completion failed:', error.message); return send({ error: 'Unable to complete job' }, 500) }
    return send({ success: data === true })
  }
  return send({ error: 'Unknown action' }, 400)
})
