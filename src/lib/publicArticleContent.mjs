/**
 * Remove internal research notes and source lists from public article copy.
 * Source evidence remains in newsroom metadata and editorial audit records.
 */
export function sanitizePublicArticleBody(value) {
  let body = String(value ?? '').trim()
  if (!body) return ''

  // Only an exact standalone heading is a source section, not an ordinary
  // sentence such as "Sources close to the negotiations said...".
  body = body.replace(/(?:<p\b[^>]*>|<h[1-6]\b[^>]*>)\s*(?:<strong\b[^>]*>\s*)?(?:sources?|references|source links)\s*:?[ \t]*(?:<\/strong>\s*)?(?:<\/p>|<\/h[1-6]>)[\s\S]*$/i, '')
  body = body.replace(/(?:^|\n)[ \t]*(?:#{1,6}[ \t]+)?(?:sources?|references|source links)[ \t]*:?[ \t]*(?:\n|$)[\s\S]*$/i, '')

  // Remove standalone AI provenance/verification disclaimers from the reader copy.
  body = body.replace(
    /<(?:p|div|em|i)\b[^>]*>\s*(?:<em\b[^>]*>|<i\b[^>]*>)?\s*AI-assisted\s+(?:news\s+)?(?:brief|summary|report)[\s\S]*?<\/(?:em|i)>\s*<\/(?:p|div)>/gi,
    ''
  )
  body = body.replace(
    /(?:^|\n)\s*AI-assisted\s+(?:news\s+)?(?:brief|summary|report)\b[^\n]*(?:\n|$)/gi,
    '\n'
  )

  // Remove legacy source-attribution lines that were appended to draft text.
  body = body.replace(
    /(?:<p\b[^>]*>\s*)?Source:\s*[^<\n]*(?:https?:\/\/\S+)[^<\n]*(?:<\/p>)?/gi,
    ''
  )
  // Remove exposed source URLs from visible text, not HTML attributes.
  // Keep descriptive Markdown link labels and ordinary punctuation.
  body = body.replace(/\[([^\]\n]+)\]\(https?:\/\/[^\s)]+\)/gi, '$1')
  body = body.split(/(<[^>]*>)/g).map(part => part.startsWith('<') ? part :
    cleanEditorialNotes(part).replace(/https?:\/\/[^\s<>"']+/gi, match => match.match(/[.,;:!?)]*$/)?.[0] || '')
  ).join('')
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
export function publicSummary(value) {
  return sanitizePublicArticleBody(String(value ?? '').replace(/<[^>]*>/g,' ')).replace(/\s+/g,' ').trim()
}
