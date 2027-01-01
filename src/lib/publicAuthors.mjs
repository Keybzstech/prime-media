/**
 * Public contributor routes and discovery built only from published article
 * bylines already supplied by the newsroom. This module deliberately does not
 * invent biographies, credentials, portraits or readership rankings.
 */
export function normalizeAuthorName(value) {
  if (typeof value !== 'string') return ''
  return value.replace(/\s+/g, ' ').trim().slice(0, 120)
}

export function authorSlug(value) {
  const name = normalizeAuthorName(value)
  if (!name) return ''
  return name.normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase('en-KE')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

export function authorPath(value) {
  const slug = authorSlug(value)
  return slug ? `/author/${encodeURIComponent(slug)}/` : '/'
}

export function readAuthorRoute(locationLike = globalThis.location) {
  const pathname = String(locationLike?.pathname || '/')
  const match = pathname.match(/^\/author\/([^/]+)\/?$/i)
  if (!match) return { type: 'home', slug: '' }
  let slug = match[1]
  try { slug = decodeURIComponent(slug) } catch { /* retain the path segment */ }
  return { type: 'author', slug: authorSlug(slug) }
}

export function buildAuthorDirectory(articles = []) {
  const bySlug = new Map()
  for (const article of articles || []) {
    if (article?.status && article.status !== 'published') continue
    if (article?.is_public === false) continue
    const name = normalizeAuthorName(article?.author)
    const slug = authorSlug(name)
    if (!name || !slug) continue
    const current = bySlug.get(slug) || {
      slug,
      name,
      articleCount: 0,
      latestPublishedAt: '',
      categories: new Set()
    }
    current.articleCount += 1
    const publishedAt = String(article?.datePublished || article?.date || '')
    if (publishedAt && (!current.latestPublishedAt || Date.parse(publishedAt) > Date.parse(current.latestPublishedAt))) {
      current.latestPublishedAt = publishedAt
    }
    if (article?.category) current.categories.add(String(article.category))
    bySlug.set(slug, current)
  }
  return [...bySlug.values()]
    .map(item => ({ ...item, categories: [...item.categories].sort((a, b) => a.localeCompare(b)) }))
    .sort((a, b) => b.articleCount - a.articleCount ||
      (Date.parse(b.latestPublishedAt) || 0) - (Date.parse(a.latestPublishedAt) || 0) ||
      a.name.localeCompare(b.name, 'en'))
}

export function findAuthorProfile(articles = [], slug = '') {
  const wanted = authorSlug(slug)
  if (!wanted) return null
  const directoryEntry = buildAuthorDirectory(articles).find(item => item.slug === wanted)
  if (!directoryEntry) return null
  const stories = (articles || [])
    .filter(article => (!article?.status || article.status === 'published') && article?.is_public !== false)
    .filter(article => authorSlug(article?.author) === wanted)
    .sort((a, b) => (Date.parse(b.datePublished || b.date || '') || 0) - (Date.parse(a.datePublished || a.date || '') || 0))
  return { ...directoryEntry, stories }
}

export function filterPublicStoriesWithAuthor(articles = [], {
  category = 'All News',
  search = '',
  savedIds = null,
  author = ''
} = {}) {
  const words = String(search).trim().toLocaleLowerCase('en-KE').split(/\s+/).filter(Boolean)
  const saved = savedIds === null ? null : new Set(savedIds.map(String))
  const wantedAuthor = authorSlug(author)
  return (articles || []).filter(article => {
    if (article?.status && article.status !== 'published') return false
    if (article?.is_public === false) return false
    if (saved && !saved.has(String(article?.id))) return false
    if (category !== 'All News' && article?.category !== category) return false
    if (wantedAuthor && authorSlug(article?.author) !== wantedAuthor) return false
    const haystack = [article?.title, article?.summary, article?.category, article?.author,
      ...(Array.isArray(article?.tags) ? article.tags : [])]
      .filter(value => typeof value === 'string')
      .join(' ')
      .toLocaleLowerCase('en-KE')
    return words.every(word => haystack.includes(word))
  })
}
