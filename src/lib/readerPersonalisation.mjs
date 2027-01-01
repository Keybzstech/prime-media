/**
 * Privacy-first reader preferences stored on this device.
 * No account profile, fingerprinting, or external analytics are used.
 */
export const READER_PREFERENCES_KEY = 'prime-media-reader-followed-sections'
export const RECENTLY_READ_KEY = 'prime-media-recently-read'

function safeRead(storage, key, fallback) {
  try {
    const value = storage?.getItem(key)
    return value ? JSON.parse(value) : fallback
  } catch {
    return fallback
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

export function normalizeFollowedCategories(value, availableCategories = []) {
  const allowed = new Set(availableCategories.map(item => String(item).trim()).filter(Boolean))
  if (!Array.isArray(value)) return []
  return [...new Set(value.map(item => String(item).trim()).filter(item => item && allowed.has(item)))]
}

export function readFollowedCategories(storage, availableCategories = []) {
  return normalizeFollowedCategories(safeRead(storage, READER_PREFERENCES_KEY, []), availableCategories)
}

export function toggleFollowedCategory(storage, category, current = [], availableCategories = []) {
  const clean = String(category ?? '').trim()
  if (!clean || !availableCategories.includes(clean)) return normalizeFollowedCategories(current, availableCategories)
  const followed = normalizeFollowedCategories(current, availableCategories)
  const next = followed.includes(clean) ? followed.filter(item => item !== clean) : [...followed, clean]
  safeWrite(storage, READER_PREFERENCES_KEY, next)
  return next
}

export function readRecentlyReadIds(storage, limit = 8) {
  const raw = safeRead(storage, RECENTLY_READ_KEY, [])
  if (!Array.isArray(raw)) return []
  return [...new Set(raw.map(value => String(value).trim()).filter(Boolean))].slice(0, limit)
}

export function rememberRecentlyReadId(storage, articleId, limit = 8) {
  const id = String(articleId ?? '').trim()
  if (!id) return readRecentlyReadIds(storage, limit)
  const next = [id, ...readRecentlyReadIds(storage, limit)].filter((value, index, list) => list.indexOf(value) === index).slice(0, limit)
  safeWrite(storage, RECENTLY_READ_KEY, next)
  return next
}

export function clearRecentlyReadIds(storage) {
  try { storage?.removeItem(RECENTLY_READ_KEY) } catch { /* Local history can be unavailable. */ }
  return []
}

export function selectFollowedStories(articles = [], followedCategories = [], currentId = null, limit = 4) {
  const followed = new Set(followedCategories)
  if (!followed.size) return []
  return articles
    .filter(article => article && String(article.id) !== String(currentId) && followed.has(String(article.category || '').trim()))
    .slice(0, Math.max(0, limit))
}

export function selectRecentlyReadArticles(articles = [], recentlyReadIds = [], currentId = null, limit = 4) {
  const byId = new Map(articles.filter(Boolean).map(article => [String(article.id), article]))
  return recentlyReadIds
    .map(id => byId.get(String(id)))
    .filter(article => article && String(article.id) !== String(currentId))
    .slice(0, Math.max(0, limit))
}
