const makeLink = (id, label, url, enabled = true) => ({ id, label, url, enabled })

export const DEFAULT_PUBLIC_SITE_NAVIGATION = Object.freeze({
  version: 1,
  headerBehavior: {
    position: 'sticky',
    desktopMenuTrigger: 'hover'
  },
  brandName: 'THE PRIME MEDIA',
  tagline: 'Independent journalism. Informed communities.',
  copyrightText: '© {year} THE PRIME MEDIA. All rights reserved.',
  footerColumns: [
    {
      id: 'about', title: 'About Prime Media', kind: 'links',
      items: [
        makeLink('about-us', 'About Us', '/about/'),
        makeLink('editorial-standards', 'Editorial Standards', '/editorial-standards/'),
        makeLink('corrections', 'Corrections', '/corrections/'),
        makeLink('contact-us', 'Contact Us', '/contact/')
      ]
    },
    {
      id: 'social', title: 'Follow Us', kind: 'social',
      items: [
        makeLink('facebook', 'Facebook', '', false),
        makeLink('x', 'X', '', false),
        makeLink('instagram', 'Instagram', '', false),
        makeLink('youtube', 'YouTube', '', false),
        makeLink('tiktok', 'TikTok', '', false),
        makeLink('whatsapp', 'WhatsApp', '', false)
      ]
    },
    {
      id: 'explore', title: 'Explore & Read', kind: 'links',
      items: [
        makeLink('news', 'News', '/section/news/'),
        makeLink('sports', 'Sports', '/section/sports/'),
        makeLink('technology', 'Technology', '/section/technology/'),
        makeLink('health', 'Health', '/section/health/'),
        makeLink('politics', 'Politics', '/section/politics/'),
        makeLink('business', 'Business', '/section/business/'),
        makeLink('entertainment', 'Entertainment', '/section/entertainment/'),
        makeLink('daily-edition', 'Daily ePaper', '/edition/'),
        makeLink('rss-feed', 'RSS feed', '/rss.xml')
      ]
    },
    { id: 'sections', title: 'Our Sections', kind: 'topics', items: [] }
  ],
  topics: [
    {
      id: 'world', label: 'World', active: true, showInHeader: true, showInFooter: true,
      children: [
        { id: 'united-states', label: 'United States', active: true },
        { id: 'asia', label: 'Asia', active: true },
        { id: 'canada', label: 'Canada', active: true },
        { id: 'europe', label: 'Europe', active: true },
        { id: 'middle-east', label: 'Middle East', active: true }
      ]
    },
    {
      id: 'africa', label: 'Africa', active: true, showInHeader: true, showInFooter: true,
      children: [
        { id: 'kenya', label: 'Kenya', active: true },
        { id: 'uganda', label: 'Uganda', active: true },
        { id: 'tanzania', label: 'Tanzania', active: true },
        { id: 'nigeria', label: 'Nigeria', active: true },
        { id: 'south-africa', label: 'South Africa', active: true }
      ]
    }
  ],
  legalLinks: [
    makeLink('editorial-standards', 'Editorial standards', '/editorial-standards/'),
    makeLink('corrections', 'Corrections', '/corrections/'),
    makeLink('contact', 'Contact', '/contact/'),
    makeLink('privacy', 'Privacy policy', '/privacy/'),
    makeLink('rss', 'RSS feed', '/rss.xml')
  ]
})

export function safePublicHref(value, { social = false } = {}) {
  const href = String(value ?? '').trim()
  if (!href || href.length > 500) return ''
  if (/^https:\/\//i.test(href)) {
    try {
      const parsed = new URL(href)
      return parsed.protocol === 'https:' && parsed.hostname ? href : ''
    } catch { return '' }
  }
  if (!social && /^\/(?!\/)/.test(href) && !href.includes('\\')) return href
  if (!social && /^(mailto|tel):[^\s]+$/i.test(href)) return href
  return ''
}

function cleanText(value, fallback, max = 100) {
  const text = String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max)
  return text || fallback
}

function cleanId(value, fallback) {
  const id = String(value ?? '').toLowerCase().trim().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64)
  return id || fallback
}

function normalizeLink(item, fallbackId, social = false) {
  const id = cleanId(item?.id, fallbackId)
  const label = cleanText(item?.label, 'Link', 80)
  const url = safePublicHref(item?.url, { social })
  return { id, label, url, enabled: item?.enabled !== false && Boolean(url) }
}

export function normalizePublicSiteNavigation(value) {
  const source = value && typeof value === 'object' && !Array.isArray(value) ? value : {}
  const defaults = DEFAULT_PUBLIC_SITE_NAVIGATION
  const suppliedHeaderBehavior = source.headerBehavior && typeof source.headerBehavior === 'object' && !Array.isArray(source.headerBehavior)
    ? source.headerBehavior
    : {}
  const headerBehavior = {
    position: ['static', 'sticky', 'fixed'].includes(suppliedHeaderBehavior.position)
      ? suppliedHeaderBehavior.position
      : defaults.headerBehavior.position,
    desktopMenuTrigger: ['hover', 'click', 'both'].includes(suppliedHeaderBehavior.desktopMenuTrigger)
      ? suppliedHeaderBehavior.desktopMenuTrigger
      : defaults.headerBehavior.desktopMenuTrigger
  }
  const suppliedColumns = Array.isArray(source.footerColumns) ? source.footerColumns : []
  const footerColumns = defaults.footerColumns.map(defaultColumn => {
    const column = suppliedColumns.find(item => item?.id === defaultColumn.id) || defaultColumn
    const items = Array.isArray(column.items) ? column.items : defaultColumn.items
    return {
      id: defaultColumn.id,
      title: cleanText(column.title, defaultColumn.title, 60),
      kind: defaultColumn.kind,
      items: items.slice(0, 30).map((item, index) => normalizeLink(item, `${defaultColumn.id}-${index + 1}`, defaultColumn.kind === 'social'))
    }
  })

  const topicsInput = Array.isArray(source.topics) ? source.topics : defaults.topics
  const topics = topicsInput.slice(0, 40).map((topic, index) => ({
    id: cleanId(topic?.id, `topic-${index + 1}`),
    label: cleanText(topic?.label, `Topic ${index + 1}`, 60),
    active: topic?.active !== false,
    showInHeader: topic?.showInHeader !== false,
    showInFooter: topic?.showInFooter !== false,
    children: (Array.isArray(topic?.children) ? topic.children : []).slice(0, 40).map((child, childIndex) => ({
      id: cleanId(child?.id, `topic-${index + 1}-child-${childIndex + 1}`),
      label: cleanText(child?.label, `Subtopic ${childIndex + 1}`, 60),
      active: child?.active !== false
    }))
  }))

  const legalInput = Array.isArray(source.legalLinks) ? source.legalLinks : defaults.legalLinks
  const legalLinks = legalInput.slice(0, 12).map((item, index) => normalizeLink(item, `legal-${index + 1}`))

  return {
    version: 1,
    headerBehavior,
    brandName: cleanText(source.brandName, defaults.brandName, 80),
    tagline: cleanText(source.tagline, defaults.tagline, 140),
    copyrightText: cleanText(source.copyrightText, defaults.copyrightText, 160),
    footerColumns,
    topics,
    legalLinks
  }
}

export function validatePublicSiteNavigation(value) {
  const source = value && typeof value === 'object' && !Array.isArray(value) ? value : {}
  const config = normalizePublicSiteNavigation(source)
  const errors = []
  const allIds = new Set()
  const rawColumns = Array.isArray(source.footerColumns) ? source.footerColumns : []
  for (const column of config.footerColumns) {
    if (!column.title.trim()) errors.push('Every footer column needs a heading.')
    const rawColumn = rawColumns.find(item => item?.id === column.id) || {}
    const rawItems = Array.isArray(rawColumn.items) ? rawColumn.items : []
    for (const item of column.items) {
      if (allIds.has(item.id)) errors.push(`Duplicate link identifier: ${item.id}`)
      allIds.add(item.id)
      const rawItem = rawItems.find(candidate => candidate?.id === item.id) || item
      if (rawItem.enabled !== false && !safePublicHref(rawItem.url, { social: column.kind === 'social' })) {
        errors.push(`Add a valid ${column.kind === 'social' ? 'HTTPS' : 'public'} URL for “${item.label}” or turn it off.`)
      }
    }
  }
  const topicIds = new Set()
  for (const topic of config.topics) {
    if (topicIds.has(topic.id)) errors.push(`Duplicate topic identifier: ${topic.id}`)
    topicIds.add(topic.id)
    const childIds = new Set()
    for (const child of topic.children) {
      if (childIds.has(child.id)) errors.push(`Duplicate subtopic identifier under ${topic.label}: ${child.id}`)
      childIds.add(child.id)
    }
  }
  const rawLegal = Array.isArray(source.legalLinks) ? source.legalLinks : []
  for (const item of config.legalLinks) {
    const rawItem = rawLegal.find(candidate => candidate?.id === item.id) || item
    if (rawItem.enabled !== false && !safePublicHref(rawItem.url)) {
      errors.push(`Add a valid public URL for “${item.label}” or turn it off.`)
    }
  }
  return [...new Set(errors)]
}

export function publicTopicHref(label) {
  return `/?q=${encodeURIComponent(String(label || '').trim())}`
}
