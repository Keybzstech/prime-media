export const STATISTICS_PREFERENCE = 'prime-media-reader-statistics-v1'
export const STATISTICS_VISITOR = 'prime-media-statistics-visitor-v1'
export const STATISTICS_SESSION = 'prime-media-reader-session-v1'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function statisticsAllowed(storage) {
  try { return (storage ?? globalThis.localStorage).getItem(STATISTICS_PREFERENCE) === 'allowed' } catch { return false }
}

export function setStatisticsPreference(allowed, storage, session) {
  try {
    const local = storage ?? globalThis.localStorage
    local.setItem(STATISTICS_PREFERENCE, allowed ? 'allowed' : 'disabled')
    if (!allowed) {
      try { local.removeItem(STATISTICS_VISITOR) } catch {}
      try { (session ?? globalThis.sessionStorage)?.removeItem(STATISTICS_SESSION) } catch {}
    }
    return true
  } catch { return false }
}

export function readershipIdentity(local, session, uuid) {
  if (!local || !session || !statisticsAllowed(local)) return null
  try {
    const get = (storage, key) => {
      const old = storage.getItem(key)
      if (UUID.test(old || '')) return old
      const next = uuid()
      if (typeof next !== 'string' || !UUID.test(next)) throw new Error('Invalid statistics identifier')
      storage.setItem(key, next)
      return next
    }
    return { visitorId: get(local, STATISTICS_VISITOR), sessionId: get(session, STATISTICS_SESSION) }
  } catch { return null }
}

export function createArticleViewRecorder() {
  const attempted = new Set()
  return async function record({ client, articleId, local, session, uuid }) {
    if (!client || !UUID.test(String(articleId || '')) || !statisticsAllowed(local)) return false
    const identity = readershipIdentity(local, session, uuid)
    if (!identity) return false
    const key = articleId + ':' + identity.sessionId
    if (attempted.has(key)) return false
    attempted.add(key)
    try {
      const { error } = await client.rpc('record_article_view', {
        p_article_id: String(articleId),
        p_visitor_id: identity.visitorId,
        p_session_id: identity.sessionId
      })
      if (error) throw error
      return true
    } catch {
      attempted.delete(key)
      return false
    }
  }
}
