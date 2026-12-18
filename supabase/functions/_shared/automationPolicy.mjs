// Deterministic policy for scheduled editorial preparation.
// This controls draft preparation only; it never grants approval or publication.
export function isEligibleForAutomatedPreparation(settings) {
  return Boolean(
    settings &&
    settings.editorial_auto_enabled === true &&
    ['automatic', 'manual'].includes(settings.publishing_mode)
  )
}

// Both newsroom modes can use AI to prepare private editorial work.
// The publishing mode determines who authorises publication, never whether
// generated text is considered verified.
export function chooseAutomatedDraftAction(mode, item) {
  if (!['automatic', 'manual'].includes(mode)) return null

  const approvedFullText = item?.full_text_permission === 'approved'
  const fullText = typeof item?.source_full_text === 'string' ? item.source_full_text.trim() : ''
  // RSS-only items must enter research first. Never create a summary-only
  // briefing that can be mistaken for a complete article.
  return approvedFullText && fullText.length >= 600
    ? 'generate_article_draft'
    : null
}
