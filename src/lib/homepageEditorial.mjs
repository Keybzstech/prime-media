const RELATIVE_UNITS = [
  ['year', 365 * 24 * 60 * 60],
  ['month', 30 * 24 * 60 * 60],
  ['week', 7 * 24 * 60 * 60],
  ['day', 24 * 60 * 60],
  ['hour', 60 * 60],
  ['minute', 60]
]

export function formatRelativeNewsTime(value, now = Date.now()) {
  const timestamp = Date.parse(value || '')
  if (!Number.isFinite(timestamp)) return 'Latest update'
  const difference = Math.floor((now - timestamp) / 1000)
  if (difference < -60) return 'Recently published'
  if (difference < 45) return 'Just now'
  const formatter = new Intl.RelativeTimeFormat('en', { numeric: 'always' })
  const age = Math.max(0, difference)
  for (const [unit, seconds] of RELATIVE_UNITS) {
    if (age >= seconds) return formatter.format(-Math.floor(age / seconds), unit)
  }
  return `${age} seconds ago`
}


/** Keep the lead story in the hero slot, not duplicated in the latest feed. */
export function getHomepageFeed(articles, featured, isHomepage = true) {
  if (!Array.isArray(articles)) return []
  if (!isHomepage || featured?.id == null) return articles
  return articles.filter(item => String(item?.id) !== String(featured.id))
}
