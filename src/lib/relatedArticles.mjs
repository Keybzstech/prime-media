import { articlePath } from './publicRoutes.mjs'

const key = value => String(value ?? '').trim().toLowerCase()
const STOP = new Set('the a an and of in on to for from with by as is are was were will be has have had about after before over under into at this that new news latest today kenya africa report says said updates article media prime'.split(' '))
const words = value => new Set(key(value).match(/[\p{L}\p{N}]{3,}/gu)?.filter(word => !STOP.has(word)) || [])
const overlap = (a, b) => [...a].filter(value => b.has(value)).length
const tags = article => new Set((Array.isArray(article?.tags) ? article.tags : []).map(key).filter(tag => tag && !STOP.has(tag)))
const date = item => Date.parse(item.datePublished || item.date || item.published_at || '') || 0

/** Input must be the public-published article feed, never the editorial queue. */
export function selectRelatedArticles(articles, current, { excludeIds = [] } = {}) {
  if (!current || !Array.isArray(articles)) return []
  const currentPath = articlePath(current)
  const excluded = new Set((Array.isArray(excludeIds) ? excludeIds : []).map(value => String(value)))
  const currentWords = words(current.title)
  const currentTags = tags(current)
  const rows = articles
    .filter(item => item && item.id && key(item.title) && !String(item.id).startsWith('demo-') &&
      String(item.id) !== String(current.id) && !excluded.has(String(item.id)) && articlePath(item) !== currentPath &&
      articlePath(item) !== '/' && (item.status == null || item.status === 'published') &&
      item.is_public !== false && item.isPublic !== false)
    .map(item => ({
      item,
      score: (key(current.category) && key(item.category) === key(current.category) ? 3 : 0) +
        7 * overlap(currentTags, tags(item)) + 2 * overlap(currentWords, words(item.title))
    }))
    .sort((a, b) => b.score - a.score || date(b.item) - date(a.item) ||
      String(a.item.id).localeCompare(String(b.item.id)))
  // Prefer only genuinely relevant stories when at least two exist. If the
  // public feed has fewer than two relevant candidates, fill the remaining
  // slots with the best eligible fallback stories rather than showing nothing.
  const relevantRows = rows.filter(row => row.score > 0)
  const rankedRows = relevantRows.length >= 2 ? relevantRows : rows
  const seen = new Set()
  return rankedRows.filter(row => {
    const path = articlePath(row.item)
    if (seen.has(path)) return false
    seen.add(path)
    return true
  }).slice(0, 3).map(row => row.item)
}


/** Select distinct recent sidebar stories without repeating the lead story. */
export function selectSidebarStories(articles, featured, limit = 5) {
  if (!Array.isArray(articles) || limit <= 0) return []
  const featuredPath = featured ? articlePath(featured) : null
  const seen = new Set()
  return articles.filter(item => {
    if (!item || !item.id || !key(item.title) || String(item.id).startsWith('demo-')) return false
    if ((item.status != null && item.status !== 'published') || item.is_public === false || item.isPublic === false) return false
    const path = articlePath(item)
    if (!path || path === '/' || path === featuredPath || seen.has(path)) return false
    seen.add(path)
    return true
  }).slice(0, limit)
}
