// Only article paths on this publication may be clickable links in editorial copy.
// Ads, reader-initiated sharing, and required licence attribution are separate.
export function internalArticleHref(value, origin) {
  const raw = typeof value === 'string' ? value.trim() : ''
  if (!raw || /^\/\//.test(raw) || /[\\\u0000-\u0020]/.test(raw)) return null
  try {
    const base = new URL(origin)
    const target = new URL(raw, base)
    if (target.origin !== base.origin || target.username || target.password || target.search || target.hash) return null
    if (!/^\/news\/[a-z0-9][a-z0-9-]{0,199}\/?$/i.test(target.pathname)) return null
    return target.pathname
  } catch { return null }
}
export function keepInternalArticleLinks(doc, origin) {
  for (const anchor of doc.body.querySelectorAll('a, area')) {
    const href=internalArticleHref(anchor.getAttribute('href'),origin)
    if (href) {
      anchor.setAttribute('href',href)
      anchor.removeAttribute('target')
      anchor.removeAttribute('rel')
      anchor.removeAttribute('ping')
      anchor.removeAttribute('download')
    } else {
      anchor.replaceWith(...anchor.childNodes)
    }
  }
  return doc
}

/** Preserve native modified clicks, downloads and explicit target behaviour. */
export function isOrdinaryArticleClick(event) {
  if (!event || event.defaultPrevented || event.button !== 0) return false
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return false
  const anchor = event.currentTarget?.closest?.('a[href]') || event.target?.closest?.('a[href]')
  if (anchor?.hasAttribute('download')) return false
  if (anchor?.target && anchor.target !== '_self') return false
  return true
}
