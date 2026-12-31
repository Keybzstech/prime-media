import { setTimeout as delay } from 'node:timers/promises'

const bridgeUrl = process.env.PRIME_MEDIA_BRIDGE_URL
const token = process.env.PRIME_MEDIA_WORKER_TOKEN
const ollamaUrl = (process.env.PRIME_MEDIA_OLLAMA_URL || 'http://127.0.0.1:11434').replace(/\/$/, '')
const model = process.env.PRIME_MEDIA_QWEN_MODEL || 'qwen2.5:3b'
const pollMs = Math.max(1000, Number(process.env.PRIME_MEDIA_POLL_MS || 4000))

if (!bridgeUrl || !token) {
  throw new Error('Worker configuration is incomplete. Run the Prime Media registration script.')
}

async function bridge(action, payload = {}) {
  const response = await fetch(bridgeUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ action, ...payload }),
    signal: AbortSignal.timeout(30000),
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) {
    const error = new Error(data.error || `Bridge HTTP ${response.status}`)
    error.status = response.status
    throw error
  }
  return data
}

// Temporary bridge, network, or Ollama outages retry with bounded backoff.
// Revoked credentials stop the worker instead of retrying indefinitely.
async function waitForServices() {
  let backoff = pollMs
  while (true) {
    try {
      const health = await bridge('health')
      if (health.success !== true || !health.worker_id) {
        throw new Error('Bridge health check did not confirm this registered laptop')
      }
      const tagsResponse = await fetch(`${ollamaUrl}/api/tags`, { signal: AbortSignal.timeout(10000) })
      if (!tagsResponse.ok) throw new Error(`Ollama model service returned HTTP ${tagsResponse.status}`)
      console.log(`Prime Media worker connected: ${health.worker_id}`)
      console.log(`Ollama ready at ${ollamaUrl}; configured model ${model}`)
      return
    } catch (error) {
      if (error.status === 401 || error.status === 403) {
        throw new Error('Laptop credential rejected or revoked. Worker stopped.')
      }
      console.error(`Startup services unavailable; retry in ${backoff}ms: ${error.message}`)
      await delay(backoff)
      backoff = Math.min(60000, Math.max(pollMs, backoff * 2))
    }
  }
}

async function ensureOllamaAvailable() {
  const response = await fetch(`${ollamaUrl}/api/tags`, { signal: AbortSignal.timeout(10000) })
  if (!response.ok) throw new Error(`Ollama service unavailable: HTTP ${response.status}`)
}

async function generate(job, signal) {
  const p = job.request_payload || {}
  const prompt = String(p.prompt || '')
  const input = p.source_input ?? p.sourceInput ?? p.input ?? {}
  const jobModel = String(job.model || model)
  if (!prompt || !p.schema || typeof p.schema !== 'object') {
    throw new Error('Job payload is missing prompt or JSON schema')
  }
  const tagsResponse = await fetch(`${ollamaUrl}/api/tags`, { signal })
  if (!tagsResponse.ok) throw new Error(`Ollama model check failed: HTTP ${tagsResponse.status}`)
  const tags = await tagsResponse.json()
  const models = (tags.models || []).map(item => String(item.name || ''))
  if (!models.some(name => name === jobModel || name.startsWith(`${jobModel}:`))) {
    throw new Error(`Required model for job is not installed: ${jobModel}`)
  }
  const response = await fetch(`${ollamaUrl}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: jobModel,
      messages: [
        { role: 'system', content: `${prompt}\nReturn only JSON matching the supplied schema. Do not invent source facts.` },
        { role: 'user', content: JSON.stringify(input) },
      ],
      format: p.schema,
      stream: false,
      options: { temperature: 0.2, num_predict: Number(p.max_output_tokens || p.maxOutputTokens || 3000) },
    }),
    signal,
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(`Ollama HTTP ${response.status}: ${JSON.stringify(data).slice(0, 1200)}`)
  const content = data?.message?.content
  if (typeof content !== 'string' || !content.trim()) throw new Error('Qwen returned an empty response')
  let parsed
  try {
    parsed = JSON.parse(content.replace(/^\`\`\`(?:json)?\s*/i, '').replace(/\s*\`\`\`$/, ''))
  } catch {
    throw new Error('Qwen response was not valid JSON')
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Qwen result must be a JSON object')
  return parsed
}

async function processJob(job) {
  const controller = new AbortController()
  let ownershipLost = false
  let heartbeatBusy = false
  const heartbeat = setInterval(async () => {
    if (heartbeatBusy || controller.signal.aborted) return
    heartbeatBusy = true
    try {
      const result = await bridge('heartbeat', { job_id: job.job_id, claim_token: job.claim_token })
      if (result.success !== true) {
        ownershipLost = true
        controller.abort(new Error('Job lease was rejected; worker is no longer the owner'))
      }
    } catch (error) {
      if (error.status === 401 || error.status === 403) {
        ownershipLost = true
        controller.abort(new Error('Laptop credential rejected or revoked'))
      } else {
        console.error('Heartbeat temporarily unavailable:', error.message)
      }
    } finally {
      heartbeatBusy = false
    }
  }, 15000)
  try {
    const result = await generate(job, controller.signal)
    if (ownershipLost || controller.signal.aborted) {
      console.warn(`[abandoned] ${job.job_id}: job ownership lost`)
      return
    }
    const done = await bridge('complete', {
      job_id: job.job_id, claim_token: job.claim_token, status: 'completed', result,
    })
    if (done.success !== true) {
      ownershipLost = true
      controller.abort()
      throw new Error('Job completion rejected; lease or worker credential is no longer valid')
    }
    console.log(`[completed] ${job.job_id} model=${job.model || model} attempt=${job.attempts}`)
  } catch (error) {
    if (ownershipLost || controller.signal.aborted || error.name === 'AbortError') {
      console.warn(`[abandoned] ${job.job_id}: ${error.message}`)
      return
    }
    console.error(`[failed; queue retry policy applies] ${job.job_id}: ${error.message}`)
    try {
      const reported = await bridge('complete', {
        job_id: job.job_id, claim_token: job.claim_token, status: 'failed', error: error.message,
      })
      if (reported.success !== true) console.error(`Failure report rejected for ${job.job_id}; lease recovery will handle the job`)
    } catch (completionError) {
      console.error('Could not report failed job; lease recovery will handle it:', completionError.message)
    }
  } finally {
    clearInterval(heartbeat)
    if (!controller.signal.aborted) controller.abort()
  }
}

async function main() {
  await waitForServices()
  let backoff = pollMs
  while (true) {
    try {
      // Do not claim work while Ollama is offline; avoid consuming retry attempts.
      await ensureOllamaAvailable()
      const health = await bridge('health')
      if (health.success !== true) throw new Error('Worker health check failed')
      const result = await bridge('claim')
      if (result.job) {
        backoff = pollMs
        await processJob(result.job)
      } else {
        await delay(pollMs)
      }
    } catch (error) {
      if (error.status === 401 || error.status === 403) throw new Error('Laptop credential rejected or revoked. Worker stopped.')
      console.error('Worker loop:', error.message)
      await delay(backoff)
      backoff = Math.min(60000, Math.max(pollMs, backoff * 2))
    }
  }
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
})
