// Phase 18D: sequential private candidates with retry/recovery support.
// Never approves or publishes. Draft saves are deliberately not retried because a
// timed-out response may follow a successful compare-and-swap database write.
const MAX_AUTOMATIC_RETRIES = 3
const RETRY_DELAYS_MS = [750, 1500, 3000]

function errorStatus(error) {
  return Number(
    error?.status ??
    error?.context?.status ??
    error?.cause?.status ??
    error?.response?.status ??
    0
  )
}

function isTransientError(error) {
  if (!error || error?.name === 'AbortError') return false
  const status = errorStatus(error)
  if (status) {
    if ([408, 425, 429].includes(status)) return true
    if (status >= 500 && status <= 599) return true
    return false
  }
  const message = String(error?.message || error || '')
  return /\b(fetch failed|failed to fetch|network|timeout|timed out|connection reset|connection refused|socket|econnreset|econnrefused|ehostunreach|temporarily unavailable|overloaded|rate limit|gateway|internal server error|http 500|\b500\b|502|503|504)\b/i.test(message)
}

function wait(milliseconds) {
  return new Promise(resolve => setTimeout(resolve, milliseconds))
}

function interruptedError(stage) {
  const error = new Error(`Batch stopped before retrying ${stage}; this story can be resumed.`)
  error.batchInterrupted = true
  return error
}

async function withAutomaticRetries(stage, operation, update, shouldStop, row) {
  let retryCount = 0
  while (true) {
    if (shouldStop()) throw interruptedError(stage)
    try {
      return await operation()
    } catch (error) {
      if (shouldStop()) throw interruptedError(stage)
      if (!isTransientError(error) || retryCount >= MAX_AUTOMATIC_RETRIES) throw error
      retryCount += 1
      row.retries = (Number(row.retries) || 0) + 1
      const message = String(error?.message || error || 'Temporary service failure').slice(0, 220)
      update('Retrying', `${stage} temporary failure; automatic retry ${retryCount}/${MAX_AUTOMATIC_RETRIES}. ${message}`)
      await wait(RETRY_DELAYS_MS[retryCount - 1])
    }
  }
}

export async function runEditorialBatch({
  items, model, polish, engine, research, save, shouldStop = () => false, onUpdate = () => {}
}) {
  const results = []
  for (const item of items.slice(0, 5)) {
    if (shouldStop()) break
    const row = { id: item.id, title: item.title, status: 'Researching', detail: '', retries: 0 }
    const update = (status, detail = '') => {
      Object.assign(row, { status, detail })
      onUpdate({ ...row })
    }
    update('Researching')
    try {
      const ref = await withAutomaticRetries(
        'Research', () => research(item), update, shouldStop, row
      )
      if (!ref?.ready) {
        update('Held', ref?.reason || 'Insufficient evidence')
        continue
      }

      const article = {
        title: item.title,
        sourceName: item.source_name,
        originalUrl: item.original_url,
        sourceText: ref.text
      }
      const preflight = engine.sourcePreflight(article)
      if (!preflight.ok) {
        update('Held', preflight.issues.join(' '))
        continue
      }

      const progress = message => update('Writing', message)
      let draft = await withAutomaticRetries(
        'Qwen drafting',
        () => engine.generateEditorialDraft({ article, model, onProgress: progress }),
        update, shouldStop, row
      )

      if (!draft?.quality?.passed) {
        update('Correcting', (draft?.quality?.issues || ['Draft did not pass editorial checks']).join(' '))
        draft = await withAutomaticRetries(
          'Qwen correction',
          () => engine.generateEditorialDraft({
            article,
            model,
            correctionIssues: draft?.quality?.issues || [],
            onProgress: progress
          }),
          update, shouldStop, row
        )
      }

      if (!draft?.quality?.passed) {
        update('Held', (draft?.quality?.issues || ['Draft did not pass editorial checks']).join(' '))
        continue
      }

      if (polish) {
        update('Polishing')
        const revised = await withAutomaticRetries(
          'Qwen polish',
          () => engine.polishEditorialDraft({
            article, draft, model,
            onProgress: message => update('Polishing', message)
          }),
          update, shouldStop, row
        )
        if (!revised?.quality?.passed) {
          update('Held', (revised?.quality?.issues || ['Polished draft did not pass editorial checks']).join(' '))
          continue
        }
        draft = {
          ...draft,
          body: revised.body,
          quality: revised.quality,
          verificationNotes: [...(draft.verificationNotes || []), ...(revised.editorNotes || [])]
        }
      }

      update('Saving', 'Private pending draft only; facts unverified. Save is attempted once to avoid duplicate writes.')
      // Intentionally no automatic retry around save. The caller uses a live-row
      // eligibility check and compare-and-swap save to avoid creating duplicate drafts.
      const saved = await save(item, draft, ref)
      update(saved ? 'Saved' : 'Held',
        saved ? 'Pending human review; not published'
          : 'Save not confirmed; inspect the live queue before any manual retry.')
    } catch (error) {
      if (error?.batchInterrupted || shouldStop()) {
        update('Interrupted', error?.message || 'Processing interrupted; this story can be resumed.')
      } else {
        update('Failed', error?.message || String(error))
      }
    } finally {
      results.push({ ...row })
    }
  }
  return results
}
