/**
 * Small, privacy-first helpers for following active live coverage on this device.
 * This stores only published article IDs; it does not create reader profiles.
 */
export const FOLLOWED_LIVE_COVERAGE_KEY = 'prime-media-followed-live-coverage'

function safeRead(storage, key) {
  try {
    const raw = storage?.getItem(key)
    return raw ? JSON.parse(raw) : []
  } catch {
    return []
  }
}

function safeWrite(storage, key, value) {
  try {
    storage?.setItem(key, JSON.stringify(value))
    return true
  } catch {
    return false
  }
}

export function readFollowedLiveCoverage(storage) {
  const value = safeRead(storage, FOLLOWED_LIVE_COVERAGE_KEY)
  if (!Array.isArray(value)) return []
  return [...new Set(value.map(id => String(id ?? '').trim()).filter(Boolean))].slice(0, 50)
}

export function toggleFollowedLiveCoverage(storage, articleId, current = []) {
  const id = String(articleId ?? '').trim()
  if (!id) return readFollowedLiveCoverage(storage)
  const followed = [...new Set((Array.isArray(current) ? current : []).map(value => String(value ?? '').trim()).filter(Boolean))]
  const next = followed.includes(id)
    ? followed.filter(value => value !== id)
    : [id, ...followed].slice(0, 50)
  safeWrite(storage, FOLLOWED_LIVE_COVERAGE_KEY, next)
  return next
}

export function selectActiveLiveCoverage(articles = [], limit = 5) {
  return (Array.isArray(articles) ? articles : [])
    .filter(article => article && article.id != null && article.is_live === true)
    .sort((a, b) =>
      (Date.parse(b.dateModified || b.datePublished || b.date || '') || 0) -
      (Date.parse(a.dateModified || a.datePublished || a.date || '') || 0)
    )
    .slice(0, Math.max(0, limit))
}
