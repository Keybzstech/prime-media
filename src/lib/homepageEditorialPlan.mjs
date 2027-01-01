const DEFAULT_CATEGORY_ORDER = Object.freeze([
  'News', 'Politics', 'Business', 'Sports', 'Technology', 'Health', 'Entertainment'
])

function articleKey(article) {
  const id = article?.id
  if (id == null || String(id).trim() === '') return ''
  return String(id).trim()
}

/**
 * Allocate each homepage story to one editorial slot only.
 * The featured lead, latest feed, sidebar and category desks never repeat an ID.
 * Unrecognised categories are appended after the publication's canonical desks.
 */
export function createHomepageEditorialPlan(articles, featured, options = {}) {
  const latestLimit = Math.max(0, Math.min(12, Math.floor(Number(options.latestLimit ?? 4) || 0)))
  const moreLimit = Math.max(0, Math.min(8, Math.floor(Number(options.moreLimit ?? 3) || 0)))
  const categoryLimit = Math.max(0, Math.min(6, Math.floor(Number(options.categoryLimit ?? 3) || 0)))
  const requestedOrder = Array.isArray(options.categoryOrder) && options.categoryOrder.length
    ? options.categoryOrder
    : DEFAULT_CATEGORY_ORDER

  const unique = []
  const seen = new Set()
  for (const article of Array.isArray(articles) ? articles : []) {
    const key = articleKey(article)
    if (!key || seen.has(key)) continue
    seen.add(key)
    unique.push(article)
  }

  const featuredKey = articleKey(featured)
  const lead = featuredKey ? unique.find(item => articleKey(item) === featuredKey) || null : null
  const used = new Set(lead ? [featuredKey] : [])
  const available = unique.filter(item => !used.has(articleKey(item)))

  const take = limit => {
    const selected = []
    for (const article of available) {
      if (selected.length >= limit) break
      const key = articleKey(article)
      if (used.has(key)) continue
      used.add(key)
      selected.push(article)
    }
    return selected
  }

  const latest = take(latestLimit)
  const moreStories = take(moreLimit)

  const categories = []
  const categorySeen = new Set()
  for (const value of [...requestedOrder, ...unique.map(item => item.category)]) {
    const category = String(value || '').trim()
    const key = category.toLowerCase()
    if (!category || categorySeen.has(key)) continue
    categorySeen.add(key)
    categories.push(category)
  }

  const categorySections = {}
  for (const category of categories) {
    const selected = []
    for (const article of available) {
      if (selected.length >= categoryLimit) break
      if (String(article.category || '').toLowerCase() !== category.toLowerCase()) continue
      const key = articleKey(article)
      if (used.has(key)) continue
      used.add(key)
      selected.push(article)
    }
    if (selected.length) categorySections[category] = selected
  }

  return {
    featured: lead,
    latest,
    moreStories,
    categorySections,
    allocatedIds: [...used]
  }
}
