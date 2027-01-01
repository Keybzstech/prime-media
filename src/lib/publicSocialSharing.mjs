/**
 * Build clean, reader-friendly text for sharing a published Prime Media story.
 * Social platforms control how external links open; this module only prepares
 * a compact preview and a canonical story URL for each platform.
 */
function cleanText(value, maxLength = 1000) {
  return String(value ?? '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength)
}

function truncate(value, maxLength) {
  const text = cleanText(value, 4000)
  if (text.length <= maxLength) return text
  const boundary = text.lastIndexOf(' ', Math.max(0, maxLength - 1))
  return `${text.slice(0, boundary > 80 ? boundary : maxLength - 1).trimEnd()}…`
}

export function buildArticleShareContent(article, canonicalUrl) {
  const title = cleanText(article?.seoTitle || article?.seo_title || article?.title || 'THE PRIME MEDIA', 220)
  const summary = truncate(article?.seoDescription || article?.seo_description || article?.summary || '', 180)
  const url = String(canonicalUrl || '').trim()
  const socialText = truncate([title, summary].filter(Boolean).join(' — '), 220)
  const copyText = [
    title,
    summary,
    url ? `Read the full story: ${url}` : '',
    'THE PRIME MEDIA'
  ].filter(Boolean).join('\n\n')
  const messageText = [title, summary].filter(Boolean).join('\n\n')

  return Object.freeze({
    title,
    summary,
    url,
    socialText,
    messageText,
    copyText
  })
}
