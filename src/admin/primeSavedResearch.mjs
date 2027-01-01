/** Browser-side presentation only. Never grants research, approval or publication rights. */
const clean = value => typeof value === 'string' ? value.trim() : ''
const words = value => clean(value).split(/\s+/).filter(Boolean).length
const url = value => {
  try {
    const parsed = new URL(value)
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return ''
    parsed.hash = ''
    return parsed.href
  } catch { return '' }
}

export function savedResearchView(row, source) {
  const empty = { capture: null, pilot: null, reason: 'No saved authorized article capture yet.' }
  if (!row || row.review_status !== 'pending' || row.published_article_id) return empty
  const evidence = row.research_evidence
  const primary = evidence?.primary_source
  if (!primary || !clean(primary.text)) return empty
  if (!source || String(source.id) !== String(row.source_id) ||
      source.enabled !== true || source.usage_permission !== 'approved' ||
      source.full_text_research_allowed !== true || !['partial','verified','approved'].includes(source.rights_status) ||
      !clean(source.rights_reference) ||
      (source.rights_expires_at != null && (!Number.isFinite(Date.parse(source.rights_expires_at)) || Date.parse(source.rights_expires_at) <= Date.now()))) {
    return { ...empty, reason: 'Saved text exists, but current publisher authorization is insufficient. Review source permissions.' }
  }
  if (!row.source_id || String(primary.source_id) !== String(row.source_id) ||
      primary.evidence_type !== 'authorized_primary_article_text' ||
      !url(primary.url) || url(primary.url) !== url(row.original_url)) {
    return { ...empty, reason: 'Saved reference does not match this registered story. Refresh authorized research.' }
  }
  const text = clean(primary.text)
  const capture = {
    text, words: words(text), characters: text.length, publisher: clean(primary.publisher) || clean(source.name),
    title: clean(primary.title), author: clean(primary.author), url: url(primary.url),
    capturedAt: clean(primary.retrieved_at), captureStatus: clean(primary.capture_status) || 'legacy_capture',
    limitations: Array.isArray(evidence.limitations) ? evidence.limitations.filter(x=>typeof x==='string').slice(0,10) : [],
  }
  // Only a separately marked editor-review draft is offered. The source text
  // itself is never passed to the article editor or the AI readiness gate.
  const candidate = evidence.manual_editorial_context
  const factNoteRecord = evidence.manual_fact_notes
  const factNotes = factNoteRecord?.status === 'research_reference_only' &&
    factNoteRecord.review_required === true && Array.isArray(factNoteRecord.notes)
    ? factNoteRecord.notes.filter(note => typeof note === 'string' && note.trim()).slice(0, 20)
    : null
  let pilot = null
  if (candidate?.status === 'manual_context_draft_only' &&
      candidate.review_required === true && candidate.auto_gate_unchanged === true &&
      candidate.generation_version !== 3 &&
      clean(candidate.body) &&
      (words(candidate.body) >= 300 || (candidate.needs_expansion === true && candidate.screening_version === 2 && words(candidate.body) >= 180 && words(candidate.body) < 300)) &&
      clean(candidate.body) !== text && !text.includes(clean(candidate.body))) {
    pilot = {
      headline: clean(candidate.headline),
      body: clean(candidate.body),
      words: words(candidate.body),
      needsExpansion: candidate.needs_expansion === true || words(candidate.body) < 300,
      category: clean(candidate.category),
      preparedAt: clean(candidate.prepared_at)
    }
  }
  return {
    capture, pilot, factNotes,
    reason: row.research_status === 'candidate_ready'
      ? 'Recorded evidence-ready status; current permissions and evidence must still be checked by the drafting endpoint.'
      : 'Research held or pending. Use this reference for manual editing; it does not qualify the story for automated drafting or publication.'
  }
}
