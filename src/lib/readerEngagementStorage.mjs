const VISITOR_ID_KEY = 'my_news_visitor_id'
const LIKED_ARTICLES_KEY = 'prime_media_liked_articles_v1'
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function resolveStorage(storage) {
  try {
    return storage ?? globalThis.localStorage ?? null
  } catch {
    return null
  }
}

function makeUuid(cryptoApi) {
  try {
    const api = cryptoApi ?? globalThis.crypto
    if (typeof api?.randomUUID === 'function') {
      const value = api.randomUUID()
      return UUID_PATTERN.test(value) ? value : ''
    }
    if (typeof api?.getRandomValues === 'function') {
      const bytes = new Uint8Array(16)
      api.getRandomValues(bytes)
      bytes[6] = (bytes[6] & 0x0f) | 0x40
      bytes[8] = (bytes[8] & 0x3f) | 0x80
      const hex = [...bytes].map(value => value.toString(16).padStart(2, '0')).join('')
      return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`
    }
  } catch {
    return ''
  }
  return ''
}

/** Create a stable pseudonymous ID only when a reader chooses to like an article. */
export function getOrCreateReaderVisitorId(storage, cryptoApi) {
  const store = resolveStorage(storage)
  if (!store) return ''
  try {
    const existing = String(store.getItem(VISITOR_ID_KEY) || '')
    if (UUID_PATTERN.test(existing)) return existing
    const id = makeUuid(cryptoApi)
    if (!id) return ''
    store.setItem(VISITOR_ID_KEY, id)
    return id
  } catch {
    return ''
  }
}

export function readLikedArticleIds(storage) {
  const store = resolveStorage(storage)
  if (!store) return []
  try {
    const parsed = JSON.parse(store.getItem(LIKED_ARTICLES_KEY) || '[]')
    if (!Array.isArray(parsed)) return []
    return [...new Set(parsed.map(value => String(value).trim()).filter(value => value && value.length <= 128))].slice(-500)
  } catch {
    return []
  }
}

export function rememberLikedArticleId(articleId, storage) {
  const id = String(articleId ?? '').trim()
  if (!id || id.length > 128) return false
  const store = resolveStorage(storage)
  if (!store) return false
  try {
    const current = readLikedArticleIds(store)
    if (!current.includes(id)) current.push(id)
    store.setItem(LIKED_ARTICLES_KEY, JSON.stringify(current.slice(-500)))
    return true
  } catch {
    return false
  }
}
