import { rssEvidenceReady } from './freeResearch.mjs'
export function usableResearch(evidence, originalUrl) {
  return evidence?.ok === true && evidence?.research_summary?.gate === 'ready' && rssEvidenceReady(evidence.sources, originalUrl)
}
