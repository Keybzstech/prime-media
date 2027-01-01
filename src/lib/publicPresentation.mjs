const TEST_CATEGORY_BY_SLUG = Object.freeze({
  'community-libraries-learning-hubs': 'News',
  'grassroots-sport-community-belonging': 'Sports',
  'household-water-saving-habits': 'News',
  'keeping-local-heritage-alive': 'News',
  'public-spaces-belong-to-everyone': 'News',
  'reading-breaking-news-critically': 'News',
  'safer-online-payments-everyday-checks': 'Technology',
  'small-business-digital-storefront': 'Business',
  'urban-gardens-shared-green-spaces': 'News',
  'young-people-changing-world-of-work': 'Business'
})

export function isWebsiteTestArticle(article) {
  const tags = Array.isArray(article?.tags)
    ? article.tags
    : typeof article?.tags === 'string' ? article.tags.split(',') : []
  return tags.some(tag => String(tag).trim().toLowerCase() === 'website test')
}

export function getPublicArticleCategory(article) {
  const current = String(article?.category || 'News').trim() || 'News'
  if (!isWebsiteTestArticle(article)) return current
  const slug = String(article?.slug || '').trim().toLowerCase()
  return TEST_CATEGORY_BY_SLUG[slug] || current
}

export function getPublicArticleHeadline(article) {
  const title = String(article?.title || '').trim()
  if (!isWebsiteTestArticle(article)) return title
  return title.replace(/^website\s+test\s*[:\-–—]\s*/i, '').trim() || title
}

