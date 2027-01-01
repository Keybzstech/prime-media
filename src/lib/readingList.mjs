export const READING_LIST_KEY = 'prime-media-reading-list-v1'
export const READING_LIST_EVENT = 'prime-media-reading-list-changed'

export function readSavedIds(storage) {
  try {
    const items = JSON.parse((storage ?? globalThis.localStorage).getItem(READING_LIST_KEY) || '[]')
    return Array.isArray(items) ? [...new Set(items.filter(id => typeof id === 'string'))].slice(-100) : []
  } catch { return [] }
}

export function toggleSavedId(id, storage = globalThis.localStorage) {
  const current = readSavedIds(storage)
  const key = String(id)
  const wasSaved = current.includes(key)
  const next = (wasSaved ? current.filter(item => item !== key) : [...current, key]).slice(-100)
  storage.setItem(READING_LIST_KEY, JSON.stringify(next))
  return !wasSaved
}

export function isOrdinaryArticleClick(event) {
  return event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey && !event.defaultPrevented
}
