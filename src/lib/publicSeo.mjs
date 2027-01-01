/**
 * Metadata and Schema.org data for the public newsroom.
 * Values are sourced only from the published article record.
 */
const clean = (value, max = 300) => String(value ?? '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max)

export function buildPublicSeo(article, origin = 'https://example.invalid') {
  const base = String(origin).replace(/\/$/, '')
  if (!article) {
    const title = 'THE PRIME MEDIA | Independent news. Informed communities.'
    const description = 'Read the latest news from Kenya, Africa and around the world on THE PRIME MEDIA.'
    return {
      title,
      description,
      canonical: `${base}/`,
      image: '',
      structuredData: {
        '@context': 'https://schema.org',
        '@type': 'NewsMediaOrganization',
        name: 'THE PRIME MEDIA',
        url: `${base}/`,
        logo: { '@type': 'ImageObject', url: `${base}/favicon.svg` },
        sameAs: []
      }
    }
  }

  const headline = clean(article.title, 300) || 'Latest news'
  const seoHeadline = clean(article.seo_title, 300) || headline
  const title = `${seoHeadline} | THE PRIME MEDIA`
  const description = clean(article.seo_description, 160) || clean(article.summary, 160) || clean(article.title, 160)
  const slug = clean(article.slug || article.id, 180)
  const canonical = `${base}/news/${encodeURIComponent(slug)}/`
  const image = /^https:\/\//i.test(String(article.image || '')) ? article.image : ''
  const imageAlt = clean(article.imageAlt || article.hero_image_alt || article.image_alt || headline, 200)
  const published = validDate(article.datePublished || article.date)
  const modified = validDate(article.dateModified)
  const authorName = clean(article.author, 120) || 'Prime Media Editorial Desk'
  const schema = {
    '@context': 'https://schema.org',
    '@type': 'NewsArticle',
    mainEntityOfPage: { '@type': 'WebPage', '@id': canonical },
    headline,
    description,
    inLanguage: 'en-KE',
    datePublished: published || undefined,
    dateModified: modified || undefined,
    author: { '@type': /desk|editorial|newsroom/i.test(authorName) ? 'Organization' : 'Person', name: authorName },
    publisher: {
      '@type': 'NewsMediaOrganization',
      name: 'THE PRIME MEDIA',
      url: `${base}/`,
      logo: { '@type': 'ImageObject', url: `${base}/favicon.svg` }
    },
    image: image ? [image] : undefined,
    articleSection: clean(article.category, 80) || undefined,
    keywords: Array.isArray(article.tags) && article.tags.length
      ? article.tags.map(tag => clean(tag, 60)).filter(Boolean).slice(0, 20)
      : undefined
  }
  return { title, description, canonical, image, imageAlt, published, modified, structuredData: schema }
}

function validDate(value) {
  if (!value) return undefined
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString()
}

export function safeJsonLd(value) {
  // Prevent an article title/body value from terminating the script element.
  return JSON.stringify(value).replace(/</g, '\\u003c')
}


/** Canonical homepage metadata and discoverable organization/site schemas. */
export function buildPublicHomeSeo(origin = 'https://the-prime-media.pages.dev') {
  let parsed
  try { parsed = new URL(String(origin)) } catch { throw new Error('Public site origin must use HTTPS') }
  if (parsed.protocol !== 'https:' || !parsed.hostname) {
    throw new Error('Public site origin must use HTTPS')
  }
  const canonical = `${parsed.origin}/`
  const title = 'THE PRIME MEDIA | Independent news. Informed communities.'
  const description = 'Read the latest news from Kenya, Africa and around the world on THE PRIME MEDIA.'
  const organization = {
    '@type': 'NewsMediaOrganization',
    name: 'THE PRIME MEDIA',
    url: canonical,
    logo: { '@type': 'ImageObject', url: `${canonical}favicon.svg` },
    sameAs: []
  }
  const website = {
    '@type': 'WebSite',
    name: 'THE PRIME MEDIA',
    url: canonical,
    inLanguage: 'en-KE',
    potentialAction: {
      '@type': 'SearchAction',
      target: `${canonical}?q={search_term_string}`,
      'query-input': 'required name=search_term_string'
    }
  }
  return {
    title,
    description,
    canonical,
    image: '',
    imageAlt: 'THE PRIME MEDIA',
    structuredData: {
      '@context': 'https://schema.org',
      '@graph': [organization, website]
    }
  }
}
