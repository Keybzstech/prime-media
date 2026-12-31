/**
 * Public article URL helpers.
 * New links use readable /news/:slug paths; legacy #article-<id> links remain supported.
 */
export function articlePath(article) {
  const value = String(article?.slug || article?.id || '').trim()
  if (!value) return '/'
  return `/news/${encodeURIComponent(value)}/`
}

export function readArticleRoute(locationLike = window.location) {
  const pathname = String(locationLike?.pathname || '/')
  const match = pathname.match(/^\/news\/([^/]+)\/?$/)
  if (match) {
    let slug = match[1]
    try { slug = decodeURIComponent(slug) } catch { /* keep encoded segment */ }
    return { type: 'article', value: slug, legacy: false }
  }

  const hashMatch = String(locationLike?.hash || '').match(/^#article-(.+)$/)
  if (hashMatch) {
    let id = hashMatch[1]
    try { id = decodeURIComponent(id) } catch { /* keep encoded segment */ }
    return { type: 'article', value: id, legacy: true }
  }
  return { type: 'home', value: null, legacy: false }
}

export function findArticleForRoute(articles, route) {
  if (!route || route.type !== 'article') return null
  const value = String(route.value)
  return (articles || []).find(article =>
    route.legacy
      ? String(article.id) === value
      : String(article.slug || '') === value || String(article.id) === value
  ) || null
}
