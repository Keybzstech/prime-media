// Provider routing for Prime Media editorial drafting.
// Provider order is read from newsroom_automation_settings; secrets stay in Edge Function env.
const ALLOWED = new Set(['ollama', 'openai', 'gemini'])

export class ProviderRequestError extends Error {
  constructor(provider, status, message) {
    super(message)
    this.name = 'ProviderRequestError'
    this.provider = provider
    this.status = status
    this.code = status === 401 || status === 403
      ? 'AI_PROVIDER_AUTH'
      : status === 429
        ? 'AI_PROVIDER_RATE_LIMIT'
        : 'AI_PROVIDER_REQUEST'
  }
}

export function classifyProviderFailure(error) {
  const status = Number(error?.status || 0)
  const code = String(error?.code || '')
  if (code === 'AI_LOCAL_JOB_PENDING') return { httpStatus: 202, errorCode: code, configurationFailure: false }
  if (code === 'AI_OUTPUT_TRUNCATED') return { httpStatus: 422, errorCode: code, configurationFailure: false }
  if (status === 401 || status === 403 || code === 'AI_PROVIDER_AUTH') {
    return { httpStatus: 503, errorCode: 'AI_PROVIDER_AUTH', configurationFailure: true }
  }
  if (status === 429 || code === 'AI_PROVIDER_RATE_LIMIT') {
    return { httpStatus: 429, errorCode: 'AI_PROVIDER_RATE_LIMIT', configurationFailure: false }
  }
  if (status === 503 || code === 'AI_PROVIDER_CONFIGURATION') {
    return { httpStatus: 503, errorCode: 'AI_PROVIDER_CONFIGURATION', configurationFailure: true }
  }
  const message = error instanceof Error ? error.message : String(error || '')
  if (/API_KEY is not configured|OLLAMA_BASE_URL must be|provider\/model is not configured/i.test(message)) {
    return { httpStatus: 503, errorCode: 'AI_PROVIDER_CONFIGURATION', configurationFailure: true }
  }
  return { httpStatus: 502, errorCode: 'AI_PROVIDER_REQUEST', configurationFailure: false }
}

export function buildProviderPlan(settings, env = {}) {
  const primary = String(settings?.ai_primary_provider || '').toLowerCase()
  const primaryModel = String(settings?.ai_primary_model || '').trim()
  if (!ALLOWED.has(primary) || !primaryModel) throw new Error('AI primary provider/model is not configured in newsroom_automation_settings.')
  const plan = [{ provider: primary, model: primaryModel }]
  if (settings?.ai_fallback_enabled === true) {
    let order = Array.isArray(settings.ai_fallback_order) ? settings.ai_fallback_order : []
    if (!order.length && typeof settings.ai_fallback_order === 'string') {
      try { const parsed = JSON.parse(settings.ai_fallback_order); if (Array.isArray(parsed)) order = parsed } catch { order = settings.ai_fallback_order.split(',') }
    }
    if (!order.length) order = ['openai', 'gemini']
    for (const raw of order) {
      const provider = String(raw || '').toLowerCase()
      if (!ALLOWED.has(provider) || plan.some(item => item.provider === provider)) continue
      const model = provider === 'openai'
        ? String(env.OPENAI_DRAFT_MODEL || 'gpt-4o-mini')
        : provider === 'gemini'
          ? String(env.GEMINI_DRAFT_MODEL || 'gemini-2.5-flash')
          : String(env.OLLAMA_DRAFT_MODEL || primaryModel)
      plan.push({ provider, model })
    }
  }
  return plan
}

function parseJson(text) {
  const trimmed = String(text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
  return JSON.parse(trimmed)
}

async function requestLocalQueue({ model, sourceInput, prompt, schemaName, schema, maxOutputTokens, requestKey, deferLocal = false, env = {}, fetchImpl = fetch }) {
  const base = String(env.SUPABASE_URL || '').trim().replace(/\/$/, '')
  const key = String(env.SUPABASE_SERVICE_ROLE_KEY || '').trim()
  if (!base || !key) throw new Error('Local Qwen queue is enabled but server-side Supabase configuration is unavailable.')
  const headers = { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }
  const rpc = async (name, body) => {
    const response = await fetchImpl(`${base}/rest/v1/rpc/${name}`, {
      method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(15000)
    })
    const text = await response.text()
    let data
    try { data = text ? JSON.parse(text) : null } catch { data = null }
    if (!response.ok) throw new Error(`Local Qwen queue ${name} failed (HTTP ${response.status}): ${String(text).slice(0, 500)}`)
    return data
  }
  const request = { p_model: model, p_request_payload: { prompt, source_input: sourceInput, schema_name: schemaName, schema, max_output_tokens: maxOutputTokens } }
  const jobId = requestKey ? await rpc('prime_media_enqueue_or_reuse_local_ai_job', { ...request, p_request_key: requestKey }) : await rpc('prime_media_enqueue_local_ai_job', request)
  if (typeof jobId !== 'string') throw new Error('Local Qwen queue did not return a job identifier.')
  const pending = () => {
    const error = new Error('Local Qwen job is awaiting a laptop or still processing. Retry to resume the existing job.')
    error.code = 'AI_LOCAL_JOB_PENDING'
    error.status = 202
    return error
  }
  const deadline = Date.now() + 60000
  do {
    if (!deferLocal) await new Promise(resolve => setTimeout(resolve, 2000))
    const rows = await rpc('prime_media_get_local_ai_job_result', { p_job_id: jobId })
    const row = Array.isArray(rows) ? rows[0] : rows
    if (!row) throw new Error('Local Qwen job disappeared from the queue.')
    if (row.status === 'completed') {
      if (!row.result_payload || typeof row.result_payload !== 'object' || Array.isArray(row.result_payload)) throw new Error('Local Qwen returned an invalid result payload.')
      return { value: row.result_payload, provider: 'ollama', model }
    }
    if (row.status === 'failed') {
      const error = new Error(`Local Qwen worker failed: ${row.error_message || 'No error details supplied.'}`)
      if (/Ollama output reached or exceeded the requested token limit/i.test(String(row.error_message || ''))) error.code = 'AI_OUTPUT_TRUNCATED'
      throw error
    }
    if (deferLocal) throw pending()
  } while (Date.now() < deadline)
  throw pending()
}

async function requestOne({ provider, model, sourceInput, prompt, schemaName, schema, maxOutputTokens, requestKey, deferLocal = false, env = {}, fetchImpl = fetch }) {
  let response
  let raw
  if (provider === 'ollama') {
    if (String(env.PRIME_MEDIA_LOCAL_QUEUE_ENABLED || '').toLowerCase() === 'true') {
      return await requestLocalQueue({ model, sourceInput, prompt, schemaName, schema, maxOutputTokens, requestKey, deferLocal, env, fetchImpl })
    }
    const base = String(env.OLLAMA_BASE_URL || '').trim().replace(/\/$/, '')
    if (!base || !/^https:\/\//i.test(base)) throw new Error('OLLAMA_BASE_URL must be a reachable HTTPS endpoint for the hosted Edge Function.')
    const headers = { 'Content-Type': 'application/json' }
    if (env.OLLAMA_API_KEY) headers.Authorization = `Bearer ${env.OLLAMA_API_KEY}`
    response = await fetchImpl(`${base}/api/chat`, {
      method: 'POST', signal: AbortSignal.timeout(30000), headers,
      body: JSON.stringify({
        model,
        messages: [{ role: 'system', content: prompt }, { role: 'user', content: JSON.stringify(sourceInput) }],
        stream: false, format: schema, options: { temperature: 0.2, num_predict: maxOutputTokens }
      })
    })
    raw = await response.json().catch(() => ({}))
    if (!response.ok) throw new ProviderRequestError('ollama', response.status, `Ollama request failed (HTTP ${response.status}).`)
    if (raw?.done_reason === 'length' || (Number(raw?.eval_count) > 0 && Number(raw.eval_count) >= maxOutputTokens)) {
      const error = new Error('Ollama output reached or exceeded the requested token limit; result rejected')
      error.code = 'AI_OUTPUT_TRUNCATED'
      throw error
    }
    const content = raw?.message?.content
    if (typeof content !== 'string' || !content.trim()) throw new Error('Ollama returned no structured editorial content.')
    return { value: parseJson(content), provider, model }
  }

  if (provider === 'openai') {
    const key = String(env.OPENAI_API_KEY || '').trim()
    if (!key) throw new Error('OPENAI_API_KEY is not configured.')
    response = await fetchImpl('https://api.openai.com/v1/responses', {
      method: 'POST', signal: AbortSignal.timeout(30000),
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model, instructions: prompt, input: JSON.stringify(sourceInput),
        text: { format: { type: 'json_schema', name: schemaName, strict: true, schema } },
        max_output_tokens: maxOutputTokens, store: false
      })
    })
    raw = await response.json().catch(() => ({}))
    if (!response.ok) throw new ProviderRequestError('openai', response.status, `OpenAI request failed (HTTP ${response.status}).`)
    if (raw.status !== 'completed') throw new Error('OpenAI did not complete the structured draft.')
    const output = Array.isArray(raw.output) ? raw.output : []
    const text = output.flatMap(item => Array.isArray(item?.content) ? item.content : [])
      .find(part => part?.type === 'output_text')?.text
    if (!text) throw new Error('OpenAI returned no structured editorial content.')
    return { value: parseJson(text), provider, model }
  }

  if (provider === 'gemini') {
    const key = String(env.GEMINI_API_KEY || '').trim()
    if (!key) throw new Error('GEMINI_API_KEY is not configured.')
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`
    response = await fetchImpl(endpoint, {
      method: 'POST', signal: AbortSignal.timeout(30000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: prompt }] },
        contents: [{ role: 'user', parts: [{ text: JSON.stringify(sourceInput) }] }],
        generationConfig: { responseMimeType: 'application/json', responseSchema: schema, maxOutputTokens }
      })
    })
    raw = await response.json().catch(() => ({}))
    if (!response.ok) throw new ProviderRequestError('gemini', response.status, `Gemini request failed (HTTP ${response.status}).`)
    const text = raw?.candidates?.[0]?.content?.parts?.map(part => part.text || '').join('')
    if (!text) throw new Error('Gemini returned no structured editorial content.')
    return { value: parseJson(text), provider, model }
  }
  throw new Error(`Unsupported AI provider: ${provider}`)
}

export async function requestStructuredJson(args) {
  const failures = []
  const failureCodes = []
  for (const item of args.plan) {
    try {
      const result = await requestOne({ ...args, ...item })
      return { ...result, attempts: failures.length + 1, fallback_used: failures.length > 0 }
    } catch (error) {
      if (error?.code === 'AI_LOCAL_JOB_PENDING') throw error
      const message = error instanceof Error ? error.message : 'Unknown provider error'
      failures.push(`${item.provider}/${item.model}: ${message}`)
      failureCodes.push(error?.code || '')
    }
  }
  const error = new Error(`All configured editorial AI providers failed: ${failures.join(' | ')}`)
  const statuses = failures.map(value => Number(value.match(/HTTP (\d{3})/)?.[1])).filter(Number.isFinite)
  error.providerFailures = failures
  error.providerStatuses = statuses
  if (failureCodes.length && failureCodes.every(code => code === 'AI_OUTPUT_TRUNCATED')) {
    error.status = 422
    error.code = 'AI_OUTPUT_TRUNCATED'
    throw error
  }
  const configurationFailure = failures.some(value =>
    /API_KEY is not configured|OLLAMA_BASE_URL must be|provider\/model is not configured/i.test(value)
  )
  error.status = configurationFailure ? 503
    : statuses.length && statuses.every(status => status === 401 || status === 403) ? 401
    : statuses.length && statuses.every(status => status === 429) ? 429
    : statuses.some(status => status === 401 || status === 403) && statuses.every(status => [401, 403, 429].includes(status)) ? 401
    : statuses.some(status => status === 429) && statuses.every(status => [401, 403, 429].includes(status)) ? 429
    : 502
  error.code = configurationFailure ? 'AI_PROVIDER_CONFIGURATION'
    : error.status === 401 ? 'AI_PROVIDER_AUTH'
    : error.status === 429 ? 'AI_PROVIDER_RATE_LIMIT'
    : 'AI_PROVIDER_REQUEST'
  throw error
}
