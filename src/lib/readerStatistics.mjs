export const STATISTICS_PREFERENCE = 'prime-media-reader-statistics-v1'
export function statisticsAllowed(storage) {
  try { return (storage ?? globalThis.localStorage).getItem(STATISTICS_PREFERENCE) === 'allowed' } catch { return false }
}
export function setStatisticsPreference(allowed, storage) {
  try { (storage ?? globalThis.localStorage).setItem(STATISTICS_PREFERENCE, allowed ? 'allowed' : 'disabled'); return true } catch { return false }
}
export function readershipIdentity(local, session, uuid) {
  // Readership identifiers are created only after the visitor opts in.
  try {
    const valid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
    const get = (storage, key) => {
      const old = storage.getItem(key)
      if (valid(old)) return old
      const next = uuid()
      storage.setItem(key, next)
      return next
    }
    return {visitorId:get(local,'my_news_visitor_id'),sessionId:get(session,'prime-media-reader-session-v1')}
  } catch { return null }
}
