// THE PRIME MEDIA — shared public and editorial subject taxonomy.
// Geography is metadata/tags, never a top-level subject category.
export const ARTICLE_CATEGORIES = Object.freeze([
  'Sports',
  'Technology',
  'Health',
  'Politics',
  'Business',
  'News',
  'Entertainment'
])

export const PUBLIC_CATEGORIES = Object.freeze(['All News', ...ARTICLE_CATEGORIES])

const canonicalByKey = new Map(ARTICLE_CATEGORIES.map(category => [category.toLowerCase(), category]))
const legacyEntertainmentLabels = new Set(['lifestyle', 'celebrity', 'celebrities', 'music', 'film', 'culture', 'fashion'])
const legacyGeographyLabels = new Set([
  'kenya', 'africa', 'world', 'international', 'global', 'east africa', 'west africa',
  'north africa', 'southern africa', 'central africa', 'europe', 'asia', 'middle east',
  'north america', 'south america', 'oceania'
])

export function normalizeArticleCategory(value) {
  const raw = String(value ?? '').trim()
  const key = raw.toLowerCase()
  if (canonicalByKey.has(key)) return canonicalByKey.get(key)
  if (legacyEntertainmentLabels.has(key)) return 'Entertainment'
  // Old location-only categories do not tell us the subject. Keep the location as a tag
  // and use the neutral News section rather than guessing a topic.
  if (legacyGeographyLabels.has(key)) return 'News'
  return 'News'
}

export function normalizeArticleTags(category, tags) {
  const values = Array.isArray(tags)
    ? tags.map(value => String(value ?? '').trim()).filter(Boolean)
    : typeof tags === 'string'
      ? tags.split(',').map(value => value.trim()).filter(Boolean)
      : []
  const rawCategory = String(category ?? '').trim()
  const canonical = canonicalByKey.has(rawCategory.toLowerCase())
  if (rawCategory && rawCategory.toLowerCase() !== 'all news' && !canonical &&
      !values.some(value => value.toLowerCase() === rawCategory.toLowerCase())) {
    values.push(rawCategory)
  }
  return [...new Map(values.map(value => [value.toLowerCase(), value])).values()]
}

export function normalizeArticleRecord(article) {
  const rawCategory = article?.category || 'News'
  return {
    ...article,
    category: normalizeArticleCategory(rawCategory),
    tags: normalizeArticleTags(rawCategory, article?.tags)
  }
}
