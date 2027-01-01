const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/
const VIMEO_ID = /^\d{6,12}$/

function parsedHttpsUrl(value) {
  try {
    const url = new URL(String(value ?? '').trim())
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return null
    return url
  } catch {
    return null
  }
}

/**
 * Return a privacy-enhanced, provider-allowlisted iframe URL.
 * Arbitrary hosts, javascript/data URLs, credentials and non-HTTPS URLs are rejected.
 */
export function safeVideoEmbedUrl(value) {
  const url = parsedHttpsUrl(value)
  if (!url) return ''

  const host = url.hostname.toLowerCase()
  const path = url.pathname.replace(/\/+$/, '') || '/'
  let id = ''

  if (host === 'youtu.be') {
    id = path.split('/').filter(Boolean)[0] || ''
  } else if (['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtube-nocookie.com', 'www.youtube-nocookie.com'].includes(host)) {
    if (path === '/watch') id = url.searchParams.get('v') || ''
    else id = path.match(/^\/(?:embed|shorts|live)\/([A-Za-z0-9_-]{11})$/)?.[1] || ''
  }

  if (YOUTUBE_ID.test(id)) {
    return `https://www.youtube-nocookie.com/embed/${id}?rel=0`
  }

  if (['vimeo.com', 'www.vimeo.com', 'player.vimeo.com'].includes(host)) {
    const match = path.match(host === 'player.vimeo.com'
      ? /^\/video\/(\d{6,12})$/
      : /^\/(\d{6,12})$/)
    id = match?.[1] || ''
    if (VIMEO_ID.test(id)) return `https://player.vimeo.com/video/${id}`
  }

  return ''
}
