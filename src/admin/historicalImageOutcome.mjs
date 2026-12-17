/**
 * Classify a historical-image discovery run without hiding provider outages.
 * A successful provider may return no candidates while another provider is
 * rate-limited or unavailable; that outcome must remain retryable, not
 * be recorded as a definitive no-match.
 */
export function historicalDiscoveryStatus(discovery = {}, pendingCandidateCount = 0) {
  const count = Number(pendingCandidateCount) || 0
  if (count > 0) return 'candidates_found'

  const queries = Array.isArray(discovery.queries) ? discovery.queries : []
  const providerErrors = Array.isArray(discovery.providerErrors)
    ? discovery.providerErrors.filter(Boolean)
    : []

  if (queries.length === 0 || providerErrors.length > 0) return 'failed'
  return 'no_matches'
}
