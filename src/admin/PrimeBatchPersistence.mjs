// Phase 18D — browser-local batch progress persistence.
// Stores only story IDs, titles, statuses and short diagnostics; never article drafts,
// research packs, credentials, tokens, or source text.
export const EDITORIAL_BATCH_STORAGE_KEY = 'prime-media-editorial-batch-v18d'
const STORAGE_VERSION = 1

const ACTIVE_STATUSES = new Set([
  'Researching', 'Writing', 'Correcting', 'Polishing',
  'Saving', 'Retrying', 'Resuming'
])
const RESUMABLE_STATUSES = new Set(['Queued', 'Interrupted', 'Failed'])

function getBrowserStorage() {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null
    return window.localStorage
  } catch {
    return null
  }
}

function cleanRow(row) {
  return {
    id: String(row?.id ?? ''),
    title: String(row?.title ?? 'Untitled story').slice(0, 300),
    status: String(row?.status ?? 'Queued').slice(0, 40),
    detail: String(row?.detail ?? '').slice(0, 500),
    retries: Math.max(0, Number(row?.retries) || 0)
  }
}

export function loadEditorialBatchProgress(storage = getBrowserStorage()) {
  const empty = { running: false, rows: [], message: '' }
  if (!storage) return empty
  try {
    const raw = storage.getItem(EDITORIAL_BATCH_STORAGE_KEY)
    if (!raw) return empty
    const saved = JSON.parse(raw)
    if (!saved || saved.version !== STORAGE_VERSION || !Array.isArray(saved.rows)) return empty

    const rows = saved.rows.slice(0, 5).map(cleanRow).map(row => {
      if (!ACTIVE_STATUSES.has(row.status)) return row
      return {
        ...row,
        status: 'Interrupted',
        detail: row.detail
          ? `Interrupted by page refresh. Previous step: ${row.status}. ${row.detail}`.slice(0, 500)
          : `Interrupted by page refresh during ${row.status.toLowerCase()}.`
      }
    })
    const interrupted = saved.running === true || rows.some(row => row.status === 'Interrupted')
    return {
      running: false,
      rows,
      message: interrupted
        ? 'A previous batch was interrupted. Refresh the story queue, then resume eligible unfinished stories. Saved drafts are not repeated.'
        : String(saved.message || 'Previous batch progress restored.').slice(0, 500)
    }
  } catch {
    return empty
  }
}

export function persistEditorialBatchProgress(batch, storage = getBrowserStorage()) {
  if (!storage) return false
  try {
    if (!Array.isArray(batch?.rows) || batch.rows.length === 0) {
      storage.removeItem(EDITORIAL_BATCH_STORAGE_KEY)
      return true
    }
    const payload = {
      version: STORAGE_VERSION,
      updatedAt: new Date().toISOString(),
      running: Boolean(batch.running),
      message: String(batch.message || '').slice(0, 500),
      rows: batch.rows.slice(0, 5).map(cleanRow)
    }
    storage.setItem(EDITORIAL_BATCH_STORAGE_KEY, JSON.stringify(payload))
    return true
  } catch {
    return false
  }
}

export function hasResumableEditorialBatch(batch) {
  return !batch?.running && Array.isArray(batch?.rows) &&
    batch.rows.some(row => RESUMABLE_STATUSES.has(String(row?.status || '')))
}
