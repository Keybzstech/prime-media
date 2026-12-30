function plainEditorialText(value) {
  return String(value ?? '').replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]*>/g, ' ').replace(/&nbsp;|&#160;/gi, ' ').replace(/\s+/g, ' ').trim()
}

function validHttps(value) {
  try {
    if (typeof value !== 'string' || !/^https:\/\//i.test(value.trim())) return false
    const u = new URL(value.trim())
    return u.protocol === 'https:' && !!u.hostname && !u.username && !u.password && !u.port &&
      u.hostname.includes('.') && !/^[\d.]+$/.test(u.hostname) &&
      !/\.(?:localhost|local|internal|test|invalid|lan|home|onion)$/i.test(u.hostname) && !u.hostname.endsWith('.')
  } catch { return false }
}

function meaningfulCitations(value) {
  let citations = value
  if (typeof value === 'string') {
    try { citations = JSON.parse(value) } catch { return false }
  }
  return Array.isArray(citations) && citations.some(item =>
    item && typeof item === 'object' && validHttps(item.url) &&
    Boolean(String(item.publisher || item.source_name || item.source_id || '').trim()))
}

export function assessEditorialReadiness(work, sourceUrl) {
  const issues = []
  const addIssue = (field, message, currentWords) => {
    issues.push({
      field,
      severity: 'blocking',
      message,
      ...(currentWords === undefined ? {} : { current_words: currentWords })
    })
  }

  if (!work?.queue_id || !validHttps(sourceUrl)) {
    addIssue('source', 'A valid linked original source is required.')
  }

  const headlineLength = String(work?.headline || '').trim().length
  if (headlineLength < 12 || headlineLength > 180) {
    addIssue('headline', 'Headline must contain 12 to 180 characters.')
  }

  const body = plainEditorialText(work?.body)
  const wordCount = body.match(/[\p{L}\p{N}]+(?:[-’'][\p{L}\p{N}]+)*/gu)?.length || 0
  if (wordCount < 180) addIssue('body', 'Article must contain at least 180 original words of visible text.', wordCount)
  const summary = plainEditorialText(work?.summary)
  if (body && summary && body.toLowerCase() === summary.toLowerCase()) addIssue('body', 'Article body must contain substantive reporting beyond its summary.')
  if (/\b(?:lorem ipsum|\[insert (?:details|text|quote|source)\]|\[citation needed\]|\[placeholder\])\b/i.test(body) || /\[(?:insert (?:details|text|quote|source)|citation needed|placeholder)\]/i.test(body)) addIssue('body', 'Remove unfinished placeholder text before publication.')

  if (summary.length < 40) addIssue('summary', 'Provide a meaningful article summary.')
  if (!String(work?.category || '').trim()) addIssue('category', 'Select an appropriate news category.')
  if (String(work?.seo_title || '').trim().length < 15) addIssue('seo_title', 'Provide a descriptive SEO title.')
  if (String(work?.seo_description || '').trim().length < 70) addIssue('seo_description', 'Provide an SEO description of at least 70 characters.')
  if (!String(work?.slug || '').trim()) addIssue('slug', 'An article URL slug is required.')

  if (!meaningfulCitations(work?.source_citations)) addIssue('source_citations', 'At least one documented publisher citation with a valid HTTPS URL is required.')

  if (!String(work?.verification_notes || '').trim()) addIssue('verification_notes', 'Record how the reported facts were verified.')
  if (work?.facts_checked !== true) addIssue('facts_checked', 'Fact verification must be completed.')
  if (work?.rights_checked !== true) addIssue('rights_checked', 'Content usage rights must be checked.')
  if (work?.attribution_checked !== true) addIssue('attribution_checked', 'Source attribution must be verified.')
  const featuredImageUrl = String(work?.featured_image_url || '').trim()
  const hasFeaturedImage = Boolean(featuredImageUrl)
  if (!hasFeaturedImage) {
    addIssue('featured_image_url', 'A featured image is required before publication.')
  } else {
    if (!validHttps(featuredImageUrl)) addIssue('featured_image_url', 'The featured image must use a valid public HTTPS URL without embedded credentials.')
  }

  // A selected image must be reviewed for relevance and permitted use.
  // Alt text, caption, credit and licence metadata remain optional fields.
  if (hasFeaturedImage && work?.image_checked !== true) {
    addIssue('image_checked', 'Review the selected image for relevance and permitted use.')
  }

  return {
    ready: issues.length === 0,
    word_count: wordCount,
    blocking_issue_count: issues.length,
    issues
  }
}
