// Mirrors the publisher-bound evidence prerequisites of the deployed research RPC.
// Search snippets are discovery leads, never eligible article evidence.
export function researchHost(raw) {
  try {
    const u = new URL(raw)
    if (u.protocol !== 'https:' || u.username || u.password || u.port) return null
    return u.hostname.toLowerCase().replace(/^www\./, '')
  } catch { return null }
}
export function approvedResearchPublisher(source) {
  return Boolean(source?.id && source.enabled === true && source.usage_permission === 'approved' && source.rights_status !== 'revoked')
}
export function canExtractResearchText(source, now = Date.now()) {
  if (!approvedResearchPublisher(source) || source.full_text_research_allowed !== true || !['approved','partial'].includes(source.rights_status)) return false
  // An explicit, active owner/admin research-only grant permits factual research of
  // publicly accessible pages. It grants no commercial, text or image reuse rights.
  if (source.rights_management_mode === 'admin_command') {
    if (source.rights_expires_at == null) return true
    const expiry = Date.parse(String(source.rights_expires_at))
    return Number.isFinite(expiry) && expiry > now
  }
  const reference = String(source.rights_reference ?? '').trim()
  return Boolean(reference && (!/^[a-z][a-z0-9+.-]*:\/\//i.test(reference) || researchHost(reference)))
}
export function plainText(value) {
  return String(value ?? '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(?:#x[0-9a-f]+|#\d+|[a-z][a-z0-9]+);/gi, ' ')
    .replace(/AI-assisted news brief[^.]*\./gi, ' ')
    .replace(/Sources:.*$/gim, ' ')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}
export function evidenceWordCount(text) {
  const clean = plainText(text)
  return clean ? clean.split(/\s+/).length : 0
}
export function assessPublisherEvidence(sources, publishers, originalSourceId, publisherKey = host => host) {
  const registry = new Map(publishers.map(source => [source.id, source]))
  const accepted = [], rejected = [], ids = new Set(), domains = new Set()
  for (const evidence of sources) {
    const publisher = registry.get(evidence?.source_id)
    const host = researchHost(evidence?.url)
    const domain = host && publisherKey(host)
    let reason = ''
    if (!['approved_rss_excerpt','authorized_article_text'].includes(evidence?.evidence_type)) reason = 'discovery_only'
    else if (!approvedResearchPublisher(publisher) || publisher.source_type !== 'rss' || publisher.id === originalSourceId) reason = 'publisher_not_eligible'
    else if (!host || host !== researchHost(publisher.source_homepage)) reason = 'publisher_host_mismatch'
    else if (evidence.evidence_type === 'authorized_article_text' && !canExtractResearchText(publisher)) reason = 'extraction_not_authorized'
    else if (evidenceWordCount(evidence.text) < 25) reason = 'insufficient_source_words'
    else if (ids.has(publisher.id) || domains.has(domain)) reason = 'duplicate_publisher'
    else {
      // Exact and near-verbatim reuse across domains is not independent evidence.
      const tokenize = value => new Set(plainText(value).toLowerCase().match(/[\p{L}\p{N}]+/gu) || [])
      const tokens = tokenize(evidence.text)
      if (accepted.some(other => {
        const prior = tokenize(other.text)
        if (Math.min(prior.size, tokens.size) < 8) return false
        return [...tokens].filter(token => prior.has(token)).length / Math.min(prior.size, tokens.size) >= 0.82
      })) reason = 'possible_syndication'
    }
    if (reason) { rejected.push({source_id: evidence?.source_id ?? null, reason}); continue }
    ids.add(publisher.id); domains.add(domain); accepted.push(evidence)
  }
  const words = accepted.reduce((sum, evidence) => sum + evidenceWordCount(evidence.text), 0)
  return {accepted, rejected, domains: [...domains], words, ready: accepted.length >= 2 && domains.size >= 2 && words >= 300}
}





export function isSubstantiveDuplicate(left, right, threshold = 0.82) {
  const tokens = value => new Set((plainText(value).toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || []))
  const a = tokens(left), b = tokens(right)
  if (!a.size || !b.size) return false
  const smaller = Math.min(a.size,b.size)
  if (smaller < 8) return false
  let shared = 0
  for (const token of a) if (b.has(token)) shared++
  return shared / smaller >= threshold
}
