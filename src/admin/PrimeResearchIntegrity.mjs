// Phase 18C — deterministic research relevance and factual-consistency screening.
// This module identifies review signals in supplied text. It does not browse,
// authenticate publishers, verify facts, infer semantic contradictions, or publish.
const STOP_WORDS = new Set((
  'a an the and or to of in on at by for from with as is are was were be been has have had will would could ' +
  'should can after before over into about amid says said say new latest news update report reports its their ' +
  'his her it this that these those more up out how why what when who which where not no denies deny denied ' +
  'against during while according via told announces announced than then them they we you your our he she ' +
  'may might must also still only just now today yesterday who whose'
).split(/\s+/))

const META_LINE = /^\s*(?:WORKING HEADLINE|Publisher|Source date|Original link|RSS excerpt|SOURCE MATERIAL|ORIGINAL ARTICLE|SOURCE COMPARISON MATRIX|STORY QUALITY GATES|VERIFICATION CHECKLIST|Image plan|Final handoff)\s*(?::|—|$)/i
const GENERIC_NAME_PHRASES = new Set([
  'breaking news', 'latest news', 'prime media', 'source material', 'original article',
  'united nations', 'prime minister', 'central bank', 'world cup', 'champions league'
])

export function normalizeResearchText(value) {
  return String(value ?? '').normalize('NFKD').replace(/\p{M}/gu, '')
    .toLowerCase().replace(/[^\p{L}\p{N}%]+/gu, ' ').trim().replace(/\s+/g, ' ')
}

export function fingerprintResearchText(value) {
  const text = String(value ?? '')
  let hash = 2166136261
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

function researchBody(value) {
  return String(value ?? '').split(/\r?\n/)
    .filter(line => {
      const trimmed = line.trim()
      if (!trimmed || META_LINE.test(trimmed)) return false
      if (/^\s*\[\s*[x ]\s*\]/i.test(trimmed)) return false
      if (/^\s*\[(?:Lead|Main body|Why this matters|What happens next|Add one row|Choose relevant)/i.test(trimmed)) return false
      if (/^\s*(?:https?:\/\/\S+)\s*$/i.test(trimmed)) return false
      return true
    })
    .join('\n')
    .replace(/\bhttps?:\/\/[^\s<>"')\]]+/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function words(value) {
  return normalizeResearchText(value).split(' ').filter(Boolean)
}

function tokenSet(value) {
  return new Set(words(value).filter(token => token.length >= 3 && !STOP_WORDS.has(token)))
}

function coverageOf(reference, evidence) {
  const wanted = tokenSet(reference)
  const available = tokenSet(evidence)
  if (!wanted.size || !available.size) return 0
  let matched = 0
  for (const token of wanted) if (available.has(token)) matched++
  return matched / wanted.size
}

function safeHost(raw) {
  try {
    const url = new URL(raw)
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null
    return { host: url.hostname.toLowerCase().replace(/^www\./, ''), secure: url.protocol === 'https:', url: url.toString() }
  } catch {
    return null
  }
}

function extractUrls(value) {
  const matches = String(value ?? '').match(/\bhttps?:\/\/[^\s<>"'`]+/gi) || []
  const unique = new Map()
  for (let raw of matches) {
    raw = raw.replace(/[),.;!?}\]]+$/g, '')
    const parsed = safeHost(raw)
    if (parsed && !unique.has(parsed.url)) unique.set(parsed.url, parsed)
  }
  return [...unique.values()]
}

function extractNumberAnchors(value) {
  const matches = String(value ?? '').match(/\b\d[\d,]*(?:\.\d+)?(?:\s?(?:%|percent|million|billion|thousand|km|kilometres?|miles?|years?|days?|people|cases|votes|seats|shillings?|dollars?|euros?|pounds?))?\b/gi) || []
  return [...new Set(matches.map(value => value.toLowerCase().replace(/,/g, '').replace(/\s+/g, ' ').trim()))]
}

function extractDateAnchors(value) {
  const text = String(value ?? '')
  const patterns = [
    /\b20\d{2}-\d{1,2}-\d{1,2}\b/g,
    /\b(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+\d{1,2},?\s+20\d{2}\b/gi,
    /\b\d{1,2}\s+(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+20\d{2}\b/gi
  ]
  const found = []
  for (const pattern of patterns) found.push(...(text.match(pattern) || []))
  return [...new Set(found.map(value => normalizeResearchText(value)))]
}

function extractNamedPhrases(value) {
  const text = String(value ?? '')
  const phrases = text.match(/\b\p{Lu}[\p{L}\p{M}'’.-]*(?:\s+(?:of|the|and|de|van|[A-Z][\p{L}\p{M}'’.-]*)){1,3}\b/gu) || []
  const acronyms = text.match(/\b[A-Z]{2,6}\b/g) || []
  return [...new Set([...phrases, ...acronyms]
    .map(value => normalizeResearchText(value))
    .filter(value => value.length >= 3 && !GENERIC_NAME_PHRASES.has(value)))]
}

function sentenceCandidates(value) {
  return String(value ?? '').replace(/\s+/g, ' ').split(/(?<=[.!?])\s+/)
    .map(sentence => sentence.trim())
    .filter(sentence => sentence.length >= 45 &&
      (/\d/.test(sentence) || /["“”‘’]/.test(sentence) ||
       /\b(?:said|says|according to|reported|alleged|claims|announced|expects|plans|will)\b/i.test(sentence)))
    .slice(0, 8)
    .map(sentence => sentence.length > 320 ? `${sentence.slice(0, 317)}…` : sentence)
}

function checkAnchors(item, body) {
  const headline = String(item?.title || '')
  const excerpt = String(item?.source_excerpt || '')
  const reference = `${headline}\n${excerpt}`
  const normalizedBody = normalizeResearchText(body)
  const checks = []

  for (const value of extractNumberAnchors(reference).slice(0, 12)) {
    const found = normalizedBody.includes(normalizeResearchText(value))
    checks.push({ type: 'Number / figure', value, found, status: found ? 'Located in research text' : 'Not located — verify manually' })
  }
  for (const value of extractDateAnchors(reference).slice(0, 8)) {
    const found = normalizedBody.includes(value)
    checks.push({ type: 'Date', value, found, status: found ? 'Located in research text' : 'Not located — verify manually' })
  }
  for (const value of extractNamedPhrases(headline).slice(0, 8)) {
    const found = normalizedBody.includes(value)
    checks.push({ type: 'Named phrase / acronym', value, found, status: found ? 'Located in research text' : 'Not located — verify manually' })
  }
  return checks
}

export function screenResearchEvidence(item = {}, researchText = '', options = {}) {
  const suppliedText = String(researchText ?? '')
  const body = researchBody(suppliedText)
  const evidenceWords = words(body).length
  const title = String(item.title || '')
  const excerpt = String(item.source_excerpt || '')
  const titleCoverage = coverageOf(title, body)
  const excerptCoverage = excerpt.trim() ? coverageOf(excerpt, body) : null
  const relevanceScore = Math.round((titleCoverage * 0.7 + (excerptCoverage === null ? titleCoverage : excerptCoverage) * 0.3) * 100)
  const urls = extractUrls(suppliedText)
  const domains = [...new Set(urls.map(entry => entry.host))]
  const originalHost = safeHost(item.original_url || '')?.host || ''
  const additionalDomains = domains.filter(domain => domain !== originalHost)
  const anchorChecks = checkAnchors(item, body)
  const missingAnchors = anchorChecks.filter(check => !check.found)
  const issues = []

  if (evidenceWords < 80) issues.push('Research text is short or incomplete; this screen cannot assess the story adequately.')
  if (urls.length === 0) issues.push('No usable HTTP(S) source links were found in the supplied research text.')
  if (additionalDomains.length === 0) issues.push('No additional source domains were identified beyond the original publisher; independent corroboration is not established.')
  if (titleCoverage < 0.35) issues.push('The supplied research text has limited keyword overlap with the headline.')
  if (missingAnchors.length) issues.push(`${missingAnchors.length} headline/excerpt anchor(s) were not located in the research text. Verify names, dates and figures manually.`)
  if (urls.some(entry => !entry.secure)) issues.push('One or more research links use HTTP rather than HTTPS; inspect the destination before relying on it.')

  const relevanceBand = evidenceWords < 50 ? 'Insufficient material'
    : relevanceScore >= 65 ? 'Strong relevance signal'
    : relevanceScore >= 35 ? 'Partial relevance signal'
    : 'Low relevance signal'

  const consistencyLabel = evidenceWords < 50 ? 'Insufficient research text'
    : missingAnchors.length ? 'Key anchors not located — manual review required'
    : 'No obvious anchor mismatch detected — not fact-checked'

  const reviewRequired = issues.length > 0 || relevanceScore < 65 || evidenceWords < 120
  const candidateClaims = sentenceCandidates(body)

  return {
    version: '18C.1',
    title,
    origin: String(options.origin || 'Supplied research/reference text'),
    fingerprint: fingerprintResearchText(suppliedText),
    evidenceWords,
    relevanceScore,
    relevanceBand,
    titleCoverage: Number(titleCoverage.toFixed(3)),
    excerptCoverage: excerptCoverage === null ? null : Number(excerptCoverage.toFixed(3)),
    consistencyLabel,
    reviewRequired,
    publicationClearance: false,
    urls: urls.map(entry => ({ host: entry.host, secure: entry.secure })),
    distinctDomains: domains,
    additionalDomains,
    originalSourceDomain: originalHost || null,
    anchorChecks,
    missingAnchors,
    candidateClaims,
    issues,
    limitations: [
      'This is deterministic text screening, not an independent fact-check or publisher credibility certification.',
      'A missing anchor is a review warning, not proof that the headline is false.',
      'Different domains are not necessarily independent publishers; syndication and common ownership are not resolved.',
      'Semantic contradictions and the truth of claims cannot be established by this local comparison.'
    ]
  }
}
