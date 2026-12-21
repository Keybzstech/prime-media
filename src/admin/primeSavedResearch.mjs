import { canExtractResearchText, researchHost } from '../../supabase/functions/_shared/researchEligibility.mjs'
/** Browser-side presentation only. Never grants research, approval or publication rights. */
const clean = value => typeof value === 'string' ? value.trim() : ''
const words = value => clean(value).split(/\s+/).filter(Boolean).length
const url = value => {
  try {
    const parsed = new URL(value)
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port) return ''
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
  if (!source || String(source.id) !== String(row.source_id) || !canExtractResearchText(source) ||
      (source.rights_expires_at != null && (!Number.isFinite(Date.parse(source.rights_expires_at)) || Date.parse(source.rights_expires_at) <= Date.now()))) {
    return { ...empty, reason: 'Saved text exists, but current publisher authorization is insufficient. Review source permissions.' }
  }
  if (!row.source_id || String(primary.source_id) !== String(row.source_id) ||
      primary.evidence_type !== 'authorized_primary_article_text' ||
      !url(primary.url) || url(primary.url) !== url(row.original_url) ||
      (source.source_homepage && researchHost(primary.url) !== researchHost(source.source_homepage))) {
    return { ...empty, reason: 'Saved reference does not match this registered story. Refresh authorized research.' }
  }
  const text = clean(primary.text)
  const capture = {
    text, words: words(text), characters: text.length, publisher: clean(primary.publisher) || clean(source.name),
    title: clean(primary.title), author: clean(primary.author), url: url(primary.url),
    publishedAt: clean(primary.published_at), capturedAt: clean(primary.retrieved_at), captureStatus: clean(primary.capture_status) || 'legacy_capture',
    limitations: Array.isArray(evidence.limitations) ? evidence.limitations.filter(x=>typeof x==='string').slice(0,10) : [],
  }
  // Only a separately marked editor-review draft is offered. The source text
  // itself is never passed to the article editor or the AI readiness gate.
  const candidate = evidence.manual_editorial_context
  let pilot = null
  if (candidate?.status === 'manual_context_draft_only' &&
      candidate.review_required === true && candidate.auto_gate_unchanged === true &&
      clean(candidate.body) && (words(candidate.body) >= 300 || (candidate.screening_version === 2 && candidate.needs_expansion === true && words(candidate.body) >= (candidate.generation_version===4?180:240))) &&
      clean(candidate.body) !== text && !text.includes(clean(candidate.body))) {
    pilot = { headline: clean(candidate.headline), body: clean(candidate.body), words: words(candidate.body), needsExpansion: words(candidate.body)<300, verificationNotes: clean(candidate.verification_notes), category: clean(candidate.category), preparedAt: clean(candidate.prepared_at) }
  }
  const progress=evidence.manual_verification_result
  const preparation=pilot?null:progress?.status==='preparing_private'
    ? {active:true,message:progress.stage==='draft'?'Background AI is writing from checked factual notes.':'Background AI is extracting factual notes.'}
    : progress?.status==='screened_out'
      ? {active:false,message:'AI draft held for editorial review: '+(clean(progress.reason)||'Quality checks did not pass.')}
      : null
  const savedNotes=evidence.manual_fact_notes
  const factNotes=savedNotes?.status==='research_reference_only' && savedNotes.review_required===true && Array.isArray(savedNotes.notes)
    ? savedNotes.notes.filter(x=>typeof x==='string' && x.trim()).slice(0,14) : []
  return {
    capture, pilot, preparation, factNotes,
    reason: row.research_status === 'candidate_ready'
      ? 'Recorded evidence-ready status; current permissions and evidence must still be checked by the drafting endpoint.'
      : 'Research held or pending. Use this reference for private editing; it does not qualify the story for automated drafting or publication.'
  }
}
