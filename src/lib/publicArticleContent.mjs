/**
 * Remove internal research notes and source lists from public article copy.
 * Source evidence remains in newsroom metadata and editorial audit records.
 */
export function sanitizePublicArticleBody(value) {
  let body = String(value ?? '').trim()
  if (!body) return ''

  // Explicit editorial reference headings are not part of the reader copy.
  // Keep ordinary reporting, publisher attribution, disclosure and inline links.
  const label = '(?:sources?|references|source links|source citations|research sources)'
  const htmlHeading = new RegExp('(?:<p\\b[^>]*>|<h[1-6]\\b[^>]*>)\\s*(?:<(?:strong|b|em)\\b[^>]*>\\s*)?' + label + '\\s*:?\\s*(?:<\\/(?:strong|b|em)>\\s*)?:?\\s*(?:<\\/p>|<\\/h[1-6]>)[\\s\\S]*$', 'i')
  const plainHeading = new RegExp('(?:^|\\n)[ \\t]*(?:#{1,6}[ \\t]+)?(?:\\*\\*|__)?' + label + '[ \\t]*:?[ \\t]*(?:\\*\\*|__)?[ \\t]*:?[ \\t]*(?:\\n|$)[\\s\\S]*$', 'i')
  body = body.replace(htmlHeading, '').replace(plainHeading, '')

  // Legacy CMS imports sometimes append one standalone Source: URL paragraph.
  // Only delete an explicit source line/paragraph with a URL, never an inline claim.
  body = body.replace(/<p\b[^>]*>\s*(?:<strong>\s*)?(?:Sources?|References|Source links)\s*:\s*(?:<\/strong>\s*)?(?:(?!<\/p>)[\s\S])*?https?:\/\/(?:(?!<\/p>)[\s\S])*?<\/p>\s*$/i, '')
  body = body.replace(/(?:^|\n)[ \t]*(?:\*\*)?(?:Sources?|References|Source links)\s*:\s*(?:\*\*)?[^\n]*https?:\/\/[^\n]*[ \t]*$/i, '')
  // Existing private verification-note cleanup; do not drop provenance disclosures.
  body = body.split(/(<[^>]*>)/g).map(part => part.startsWith('<') ? part : cleanEditorialNotes(part)).join('')
  return body.trim()
}


/** Avoid rendering the same opening sentence twice when the CMS summary is also the body lead. */
export function removeDuplicateSummaryLead(value, summary) {
  const body = String(value ?? '')
  const cleanSummary = comparableText(summary)
  if (!body.trim() || !cleanSummary) return body

  const htmlLead = body.match(/^\s*(<p\b[^>]*>[\s\S]*?<\/p>)/i)
  if (htmlLead) {
    if (comparableText(htmlLead[1]) === cleanSummary) {
      return body.slice(htmlLead[0].length).trim()
    }
    return body
  }

  const paragraphs = body.split(/\n\s*\n/)
  if (paragraphs.length && comparableText(paragraphs[0]) === cleanSummary) {
    return paragraphs.slice(1).join('\n\n').trim()
  }
  return body
}

function comparableText(value) {
  return String(value ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.!?]+$/, '')
    .toLocaleLowerCase()
}

// Limit legacy editorial-note removal to explicit, sentence-level instructions.
function cleanEditorialNotes(text) {
  return text.replace(/(^|[.!?]\s+)(?:(?:potential\s+)?verification checks(?:\s+for the human editor include)?\s*:|no specific verification checks provided\.|(?:the )?original URL is\b|URL:\s*https?:|for verification, check the original article at\b)[\s\S]*$/i, '$1')
    .replace(/\s+and the original URL is\b[^<\n]*/gi, '.')
    .replace(/\s+(?:reports this from the original article at|at)\s+https?:\/\/\S+\s*$/i, '.')
}
/** True only when a real editorial summary is repeated in the public body. */
export function summaryRepeatsBody(body, summary) {
  const safeSummary = sanitizePublicArticleBody(summary)
  const normalizedSummary = comparableText(safeSummary)
  const normalizedBody = comparableText(sanitizePublicArticleBody(body))
  if (!normalizedSummary || !normalizedBody) return false
  if (/ai-assisted report based on publisher reporting|not independently verified/i.test(normalizedSummary)) return false
  return normalizedBody.includes(normalizedSummary)
}

export function publicSummary(value) {
  const withoutExecutableContent = String(value ?? '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
  return sanitizePublicArticleBody(withoutExecutableContent).replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim()
}
