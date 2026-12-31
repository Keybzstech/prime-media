/**
 * Build an XML sitemap for the canonical public newsroom origin.
 * Only already-public article records passed by the prerender pipeline are included.
 */
function escapeXml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function isoDate(value) {
  if (!value) return ''
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : date.toISOString()
}

export function buildPublicSitemap(articles, origin) {
  const base = new URL(origin).origin
  const entries = new Map()
  entries.set(base + '/', '')

  for (const article of Array.isArray(articles) ? articles : []) {
    const slug = String(article?.slug || article?.id || '').trim()
    if (!slug || slug.includes('/') || slug.includes('\\')) continue
    const loc = base + '/news/' + encodeURIComponent(slug) + '/'
    const lastmod = isoDate(article.updated_at || article.published_at || article.created_at)
    if (!entries.has(loc) || lastmod) entries.set(loc, lastmod)
  }

  const urls = [...entries].map(([loc, lastmod]) => {
    const modified = lastmod ? '<lastmod>' + escapeXml(lastmod) + '</lastmod>' : ''
    return '<url><loc>' + escapeXml(loc) + '</loc>' + modified + '</url>'
  }).join('\n  ')

  return '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  ' +
    urls + '\n</urlset>\n'
}
