/**
 * Return a public summary only for genuine editorial content.
 * Demonstration/test articles retain their explicit TEST CONTENT label but
 * omit repeated boilerplate disclaimers from homepage and recommendation cards.
 */
export function getPublicArticleSummary(article, isTestContent = false) {
  if (!article || isTestContent) return ''
  if (typeof article.summary !== 'string') return ''
  return article.summary.trim()
}
