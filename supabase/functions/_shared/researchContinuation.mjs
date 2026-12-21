import { rssEvidenceReady } from './freeResearch.mjs'
import { evidenceWordCount } from './researchEligibility.mjs'

export function primaryArticleEvidenceReady(evidence, originalUrl, sourceId = null) {
  const sources = [
    ...(Array.isArray(evidence?.sources) ? evidence.sources : []),
    ...(evidence?.primary_source && typeof evidence.primary_source === 'object' ? [evidence.primary_source] : [])
  ]
  let original
  try { original = new URL(String(originalUrl || '')) } catch { return false }
  const normalHost = value => {
    const host = String(value || '').toLowerCase()
    return host.startsWith('www.') ? host.slice(4) : host
  }
  const normalPath = value => {
    const path = String(value || '')
    return path.endsWith('/') ? path.slice(0, -1) : path
  }
  return sources.some(source => {
    if (source?.evidence_type !== 'authorized_primary_article_text') return false
    if (sourceId && source.source_id !== sourceId) return false
    try {
      const candidate = new URL(String(source.url || ''))
      return candidate.protocol === 'https:' &&
        normalHost(candidate.hostname) === normalHost(original.hostname) &&
        normalPath(candidate.pathname) === normalPath(original.pathname) &&
        evidenceWordCount(source.text) >= 95
    } catch { return false }
  })
}

export function usableResearch(evidence, originalUrl, sourceId = null) {
  return evidence?.ok === true && evidence?.research_summary?.gate === 'ready' &&
    rssEvidenceReady(evidence.sources, originalUrl)
}
