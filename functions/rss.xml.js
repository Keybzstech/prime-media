const SITE_ORIGIN = 'https://the-prime-media.pages.dev'

function xmlEscape(value) {
  return String(value ?? '').replace(/[<>&'"]/g, character => ({
    '<': '&lt;',
    '>': '&gt;',
    '&': '&amp;',
    "'": '&apos;',
    '"': '&quot;'
  })[character])
}

function publicSupabaseConfig(env) {
  const url = String(env?.VITE_SUPABASE_URL || '').trim().replace(/\/+$/, '')
  const key = String(env?.VITE_SUPABASE_PUBLISHABLE_KEY || env?.VITE_SUPABASE_ANON_KEY || '').trim()
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(url) || !key) return null
  return { url, key }
}

export async function onRequestGet({ env }) {
  const config = publicSupabaseConfig(env)
  if (!config) {
    return new Response('RSS feed is temporarily unavailable.', {
      status: 503,
      headers: {
        'Content-Type': 'application/rss+xml; charset=utf-8',
        'Cache-Control': 'no-store'
      }
    })
  }

  const endpoint = new URL('/rest/v1/articles', config.url)
  endpoint.searchParams.set('select', 'id,title,slug,summary,category,published_at,updated_at')
  endpoint.searchParams.set('status', 'eq.published')
  endpoint.searchParams.set('is_public', 'eq.true')
  endpoint.searchParams.set('order', 'published_at.desc')
  endpoint.searchParams.set('limit', '50')

  try {
    const response = await fetch(endpoint, {
      headers: {
        apikey: config.key,
        Authorization: `Bearer ${config.key}`,
        Accept: 'application/json'
      }
    })
    if (!response.ok) throw new Error(`Public article query returned ${response.status}`)
    const rows = await response.json()
    const items = (Array.isArray(rows) ? rows : []).map(article => {
      const slug = String(article.slug || article.id || '').trim()
      const link = `${SITE_ORIGIN}/news/${encodeURIComponent(slug)}/`
      const title = xmlEscape(article.title || 'THE PRIME MEDIA')
      const description = xmlEscape(article.summary || '')
      const category = xmlEscape(article.category || 'News')
      const publishedDate = new Date(article.published_at || article.updated_at || Date.now())
      const published = Number.isNaN(publishedDate.getTime()) ? new Date().toUTCString() : publishedDate.toUTCString()
      return `<item><title>${title}</title><link>${xmlEscape(link)}</link><guid isPermaLink="true">${xmlEscape(link)}</guid><description>${description}</description><category>${category}</category><pubDate>${published}</pubDate></item>`
    }).join('')

    const xml = `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel><title>THE PRIME MEDIA</title><link>${SITE_ORIGIN}</link><description>Latest published news from THE PRIME MEDIA.</description><language>en-KE</language><atom:link href="${SITE_ORIGIN}/rss.xml" rel="self" type="application/rss+xml"/>${items}</channel></rss>`
    return new Response(xml, {
      status: 200,
      headers: {
        'Content-Type': 'application/rss+xml; charset=utf-8',
        'Cache-Control': 'public, max-age=300, stale-while-revalidate=600',
        'X-Content-Type-Options': 'nosniff'
      }
    })
  } catch {
    return new Response('RSS feed is temporarily unavailable.', {
      status: 503,
      headers: {
        'Content-Type': 'application/rss+xml; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff'
      }
    })
  }
}
