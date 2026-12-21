import { PUBLIC_CATEGORIES } from './primeCategories.mjs'
import { readArticleRoute } from './publicRoutes.mjs'

export const NEWS_SECTIONS = Object.freeze(['All News', 'News', 'Politics', 'Business', 'Sports', 'Technology', 'Health', 'Entertainment'])
export function sectionPath(category = 'All News') {
  return PUBLIC_CATEGORIES.includes(category) && category !== 'All News'
    ? '/section/' + category.toLowerCase() + '/' : '/'
}
export function editionDate(value = new Date()) {
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return ''
  const parts = new Intl.DateTimeFormat('en-CA', {timeZone:'Africa/Nairobi',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(date)
  const part = type => parts.find(p => p.type === type)?.value
  return [part('year'),part('month'),part('day')].join('-')
}
export function validEditionDate(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value || '') &&
    editionDate(value + 'T12:00:00Z') === value
}
export function editionPath(date) { return '/edition/' + (validEditionDate(date) ? date + '/' : '') }
export function readPublicRoute(locationLike) {
  const article = readArticleRoute(locationLike)
  if (article.type === 'article') return article
  const path = String(locationLike?.pathname || '/').replace(/\/+$/, '') || '/'
  const query = new URLSearchParams(locationLike?.search || '')
  const section = path.match(/^\/section\/([a-z]+)$/i)
  const category = section && PUBLIC_CATEGORIES.find(c => c.toLowerCase() === section[1].toLowerCase())
  if (category) return {type:'section',category,search:query.get('q') || ''}
  if (path === '/reading-list') return {type:'saved',category:'All News',search:query.get('q') || ''}
  const edition = path.match(/^\/edition(?:\/(\d{4}-\d{2}-\d{2}))?$/)
  if (edition) return {type:'edition',date:validEditionDate(edition[1]) ? edition[1] : '',search:''}
  return {type:'home',category:'All News',search:query.get('q') || ''}
}
export function filterPublicStories(articles, {category='All News', search='', savedIds=null}={}) {
  const words = String(search).trim().toLocaleLowerCase('en-KE').split(/\s+/).filter(Boolean)
  const saved = savedIds === null ? null : new Set(savedIds.map(String))
  return articles.filter(a => {
    if (saved && !saved.has(String(a.id))) return false
    if (category !== 'All News' && a.category !== category) return false
    const haystack = [a.title,a.summary,a.category,...(a.tags || [])].join(' ').toLocaleLowerCase('en-KE')
    return words.every(word => haystack.includes(word))
  })
}
export function availableEditions(articles) {
  return [...new Set(articles.map(a => (a.datePublished || a.date) ? editionDate(a.datePublished || a.date) : '').filter(Boolean))].sort().reverse()
}
export function editionStories(articles, date) {
  return articles.filter(a => (a.datePublished || a.date) && editionDate(a.datePublished || a.date) === date)
}
