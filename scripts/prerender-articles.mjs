import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadEnv } from 'vite'
import { buildPublicSeo, safeJsonLd } from '../src/lib/publicSeo.mjs'
import { publicSummary } from '../src/lib/publicArticleContent.mjs'
import { buildPublicCatalogue } from '../src/lib/publicCatalogue.mjs'
import { NEWS_SECTIONS, sectionPath } from '../src/lib/publicDiscovery.mjs'
import { normalizeArticleCategory } from '../src/lib/primeCategories.mjs'
import { articlePath } from '../src/lib/publicRoutes.mjs'

const projectRoot = process.cwd()
const distDir = path.join(projectRoot, 'dist')
const indexPath = path.join(distDir, 'index.html')
const env = {
  ...loadEnv('production', projectRoot, ''),
  ...process.env
}

const required = String(env.REQUIRE_ARTICLE_PRERENDER || '').toLowerCase() === 'true'
const supabaseUrl = String(env.VITE_SUPABASE_URL || '').trim().replace(/\/$/, '')
const publishableKey = String(
  env.VITE_SUPABASE_PUBLISHABLE_KEY || env.VITE_SUPABASE_ANON_KEY || ''
).trim()
const siteOriginValue = String(
  env.VITE_PUBLIC_SITE_URL || env.URL || env.DEPLOY_PRIME_URL || ''
).trim()

function fail(message) {
  console.error(`\n[prerender] ERROR: ${message}`)
  process.exitCode = 1
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function stripMarkup(value, max = 1200) {
  return String(value ?? '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
}

function validOrigin(value) {
  if (!value) return ''
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:') return ''
    return url.origin
  } catch {
    return ''
  }
}

function removeHeadTag(html, tagName, attribute, value) {
  const escaped = String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const pattern = new RegExp(
    `<${tagName}\\b(?=[^>]*\\b${attribute}\\s*=\\s*["']${escaped}["'])[^>]*>\\s*`,
    'gi'
  )
  return html.replace(pattern, '')
}

function addSeoHead(html, seo, article, origin) {
  let output = html.replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeHtml(seo.title)}</title>`)
  output = removeHeadTag(output, 'meta', 'name', 'description')
  output = removeHeadTag(output, 'meta', 'property', 'og:type')
  output = removeHeadTag(output, 'meta', 'property', 'og:site_name')
  output = removeHeadTag(output, 'meta', 'property', 'og:title')
  output = removeHeadTag(output, 'meta', 'property', 'og:description')
  output = removeHeadTag(output, 'meta', 'property', 'og:url')
  output = removeHeadTag(output, 'meta', 'property', 'og:image')
  output = removeHeadTag(output, 'meta', 'property', 'og:image:alt')
  output = removeHeadTag(output, 'meta', 'name', 'twitter:card')
  output = removeHeadTag(output, 'meta', 'name', 'twitter:title')
  output = removeHeadTag(output, 'meta', 'name', 'twitter:description')
  output = removeHeadTag(output, 'meta', 'name', 'twitter:image')
  output = removeHeadTag(output, 'link', 'rel', 'canonical')
  output = removeHeadTag(output, 'script', 'id', 'prime-media-structured-data')

  const imageAlt = escapeHtml(article.hero_image_alt || article.title || 'THE PRIME MEDIA')
  const tags = [
    `<meta name="description" content="${escapeHtml(seo.description)}" />`,
    '<meta property="og:type" content="article" />',
    '<meta property="og:site_name" content="THE PRIME MEDIA" />',
    `<meta property="og:title" content="${escapeHtml(seo.title)}" />`,
    `<meta property="og:description" content="${escapeHtml(seo.description)}" />`,
    `<meta property="og:url" content="${escapeHtml(seo.canonical)}" />`,
    `<meta name="twitter:card" content="${seo.image ? 'summary_large_image' : 'summary'}" />`,
    `<meta name="twitter:title" content="${escapeHtml(seo.title)}" />`,
    `<meta name="twitter:description" content="${escapeHtml(seo.description)}" />`,
    `<link rel="canonical" href="${escapeHtml(seo.canonical)}" />`
  ]

  if (seo.image) {
    tags.push(`<meta property="og:image" content="${escapeHtml(seo.image)}" />`)
    tags.push(`<meta property="og:image:alt" content="${imageAlt}" />`)
    tags.push(`<meta name="twitter:image" content="${escapeHtml(seo.image)}" />`)
  }

  if (seo.published) tags.push(`<meta property="article:published_time" content="${escapeHtml(seo.published)}" />`)
  if (seo.modified) tags.push(`<meta property="article:modified_time" content="${escapeHtml(seo.modified)}" />`)
  if (article.category) tags.push(`<meta property="article:section" content="${escapeHtml(article.category)}" />`)

  tags.push(`<script id="prime-media-structured-data" type="application/ld+json">${safeJsonLd(seo.structuredData)}</script>`)

  // A no-JavaScript fallback gives crawlers and readers the headline and summary.
  const fallback = `<noscript><main><article><h1>${escapeHtml(article.title)}</h1><p>${escapeHtml(article.summary || '')}</p><p>Read more news at THE PRIME MEDIA.</p></article></main></noscript>`
  output = output.replace('</body>', `${fallback}\n</body>`)
  return output.replace('</head>', `${tags.join('\n')}\n</head>`)
}

async function fetchPublishedArticles() {
  const endpoint = new URL(`${supabaseUrl}/rest/v1/articles`)
  endpoint.searchParams.set(
    'select',
    'id,title,slug,summary,category,author_name,author,hero_image,featured_image,hero_image_alt,tags,published_at,created_at,updated_at'
  )
  endpoint.searchParams.set('status', 'eq.published')
  endpoint.searchParams.set('is_public', 'eq.true')
  endpoint.searchParams.set('order', 'published_at.desc.nullslast,id.asc')
  endpoint.searchParams.set('limit', '500')

  const rows = []
  for (let offset = 0; ; offset += 500) {
    endpoint.searchParams.set('offset', String(offset))
    const response = await fetch(endpoint, {
      headers: {
        apikey: publishableKey,
        ...(publishableKey.startsWith('eyJ') ? { Authorization: `Bearer ${publishableKey}` } : {}),
        Accept: 'application/json',
        'Cache-Control': 'no-cache'
      }
    })

    if (!response.ok) {
      const details = (await response.text()).slice(0, 1000)
      throw new Error(`Supabase public article request failed (${response.status}): ${details}`)
    }

    const batch = await response.json()
    if (!Array.isArray(batch)) throw new Error('Supabase returned an unexpected article response.')
    rows.push(...batch)
    if (batch.length < 500) break
  }
  // Match the live feed's historical-photo fallback. The public view exposes
  // only eligible linked media, so no private ingestion photographs are used.
  const missing = rows.filter(row => !String(row.hero_image || '').trim() && !String(row.featured_image || '').trim())
  const byId = new Map(missing.map(row => [String(row.id), row]))
  for (let offset = 0; offset < missing.length; offset += 50) {
    const view = new URL(`${supabaseUrl}/rest/v1/v_newsroom_public_article_featured_media`)
    view.searchParams.set('select', 'article_id,object_path,alt_text')
    view.searchParams.set('article_id', 'in.(' + missing.slice(offset, offset + 50).map(row => row.id).join(',') + ')')
    try {
      const response = await fetch(view, {
        headers: { apikey: publishableKey, ...(publishableKey.startsWith('eyJ') ? { Authorization: `Bearer ${publishableKey}` } : {}), Accept: 'application/json' }
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      for (const media of await response.json()) {
        const row = byId.get(String(media.article_id))
        if (row && media.object_path) {
          row.hero_image = `${supabaseUrl}/storage/v1/object/public/news-images/${String(media.object_path).split('/').map(encodeURIComponent).join('/')}`
          row.hero_image_alt = media.alt_text || row.hero_image_alt || ''
        }
      }
    } catch (error) {
      console.warn('[prerender] Linked public photographs unavailable:', error.message)
      break
    }
  }
  return rows
}

async function main() {
  const origin = validOrigin(siteOriginValue)
  const configReady = Boolean(supabaseUrl && publishableKey && origin)

  if (!configReady) {
    const missing = [
      !supabaseUrl && 'VITE_SUPABASE_URL',
      !publishableKey && 'VITE_SUPABASE_PUBLISHABLE_KEY (or VITE_SUPABASE_ANON_KEY)',
      !origin && 'VITE_PUBLIC_SITE_URL (or Netlify URL) using HTTPS'
    ].filter(Boolean)

    if (required) {
      fail(`Required article prerendering is enabled, but configuration is missing or invalid: ${missing.join(', ')}`)
      return
    }

    console.warn(`[prerender] Skipped: ${missing.join(', ')} not configured. Vite client build remains available.`)
    return
  }

  const baseHtml = await fs.readFile(indexPath, 'utf8')
  const articles = await fetchPublishedArticles()
  const files = buildPublicCatalogue(articles.map(row => ({...row, summary:publicSummary(row.summary)})), origin)
  for (const [name, content] of Object.entries(files)) await fs.writeFile(path.join(distDir,name),content,'utf8')
  const feedLink = '<link rel="alternate" type="application/rss+xml" title="Prime Media RSS" href="/feed.xml" />'
  const catalogueHtml = baseHtml.replace('</head>', feedLink + '\n</head>')
  for (const category of NEWS_SECTIONS) {
    const canonical = origin + sectionPath(category)
    const title = category === 'All News' ? 'THE PRIME MEDIA | Independent news. Informed communities.' : category + ' news | THE PRIME MEDIA'
    const rows = articles.filter(row => category === 'All News' || normalizeArticleCategory(row.category) === category)
    const safeRows = rows.filter(row => String(row.slug || row.id || '').trim() && !/[\\/]/.test(String(row.slug || row.id)))
    const links = safeRows.slice(0,48).map(row => '<li><a href="' + escapeHtml(articlePath(row)) + '">' + escapeHtml(row.title) + '</a></li>').join('')
    const nav = NEWS_SECTIONS.map(c => '<a href="' + sectionPath(c) + '">' + escapeHtml(c) + '</a>').join(' · ')
    const markup = '<noscript><main><h1>' + escapeHtml(title) + '</h1><nav>' + nav + '</nav><ul>' + links + '</ul><a href="/edition/">Daily ePaper</a></main></noscript>'
    const sectionHtml = catalogueHtml.replace(/<title>[\s\S]*?<\/title>/i,'<title>'+escapeHtml(title)+'</title>')
      .replace('</head>','<link rel="canonical" href="'+escapeHtml(canonical)+'" />\n</head>').replace('</body>',markup+'\n</body>')
    const output = path.join(distDir,sectionPath(category).replace(/^\//,''))
    await fs.mkdir(output,{recursive:true})
    await fs.writeFile(path.join(output,'index.html'),sectionHtml,'utf8')
  }
  console.log('[prerender] Generated public sitemap, news sitemap, RSS and section discovery pages.')
  if (!articles.length) {
    // An empty published article catalogue is valid before publication.
    console.warn('[prerender] No public published articles found; no article pages generated.')
    return
  }

  let generated = 0
  for (const row of articles) {
    const slug = String(row.slug || row.id || '').trim()
    if (!slug || slug.includes('/') || slug.includes('\\')) continue

    const article = {
      id: row.id,
      slug,
      title: row.title || 'Latest news',
      summary: row.summary || row.seo_description || '',
      category: row.category || '',
      author: row.author_name || row.author || 'Prime Media Editorial Desk',
      image: String(row.hero_image || '').trim() || String(row.featured_image || '').trim() || '',
      hero_image_alt: row.hero_image_alt || '',
      tags: Array.isArray(row.tags) ? row.tags : [],
      datePublished: row.published_at || row.created_at || '',
      date: row.published_at || row.created_at || '',
      dateModified: row.updated_at || ''
    }

    article.summary = publicSummary(article.summary)
    const seo = buildPublicSeo(article, origin)
    const encodedSlug = encodeURIComponent(slug)
    const outputDir = path.join(distDir, 'news', encodedSlug)
    await fs.mkdir(outputDir, { recursive: true })
    await fs.writeFile(path.join(outputDir, 'index.html'), addSeoHead(catalogueHtml, seo, article, origin), 'utf8')
    generated += 1
  }

  if (required && generated === 0) throw new Error('No valid article slugs were available for prerendering.')
  console.log(`[prerender] Generated ${generated} public article page(s) in dist/news/.`)
}

main().catch(error => fail(error?.message || String(error)))
