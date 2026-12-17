// The Prime Media — Phase 18E: source-aware original Qwen reporting and final polish before pending draft save.
// Runs only while the dashboard is open. No remote writing subscriptions or AI keys.
import { useState } from 'react'
import {
  detectLocalModels, generateEditorialDraft, polishEditorialDraft, sourcePreflight,
} from './PrimeEditorialEngine.mjs'

const panel = { border: '1px solid #93c5fd', borderRadius: 12, padding: 16, background: '#f8fbff', display: 'grid', gap: 12 }
const small = { color: '#475569', fontSize: 13, margin: 0 }
const button = { border: '1px solid #bfdbfe', borderRadius: 8, padding: '10px 14px', cursor: 'pointer', fontWeight: 650, background: '#fff', color: '#0f172a' }


// Image suggestions are editorial references only. The RSS image URL does not
// grant republication rights. We check pixels; we never infer a licence.
function imageCandidates(raw) {
  if (!Array.isArray(raw)) return []
  return raw.slice(0, 8).map(candidate => {
    const urlText = typeof candidate === 'string' ? candidate : candidate?.url || candidate?.src || ''
    try {
      const url = new URL(urlText)
      if (url.protocol !== 'https:' || url.username || url.password || url.port || !url.hostname.includes('.')) return null
      return { url: url.toString(), credit: typeof candidate === 'object' ? String(candidate?.credit || candidate?.author || '') : '',
        licence: typeof candidate === 'object' ? String(candidate?.license || candidate?.licence || '') : '' }
    } catch { return null }
  }).filter(Boolean)
}

function CandidateImage({ candidate, index, permission }) {
  const [dimensions, setDimensions] = useState(null)
  const [failed, setFailed] = useState(false)
  const meetsPixels = dimensions && dimensions.width >= 1200 && dimensions.height >= 675
  return (
    <div style={{ border: '1px solid #cbd5e1', borderRadius: 9, padding: 9, display: 'grid', gap: 6, minWidth: 0 }}>
      {!failed ? <img src={candidate.url} alt={`Source image candidate ${index + 1} — publication rights unverified`} loading="lazy" referrerPolicy="no-referrer"
        onLoad={event => setDimensions({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })}
        onError={() => setFailed(true)} style={{ width: '100%', aspectRatio: '16/9', objectFit: 'contain', background: '#e2e8f0' }} />
        : <span role="status">Preview unavailable. Inspect the original link.</span>}
      <strong style={{ fontSize: 12 }}>Source candidate {index + 1}</strong>
      <span style={{ fontSize: 12 }}>{dimensions ? `${dimensions.width} × ${dimensions.height} px — ${meetsPixels ? 'Meets preferred pixel dimensions' : 'Below preferred 1200 × 675 pixels'}` : 'Checking dimensions…'}</span>
      <span style={{ fontSize: 12 }}>Credit: {candidate.credit || 'Not supplied — verify'}</span>
      <span style={{ fontSize: 12 }}>Licence: {candidate.licence || 'Not supplied — verify independently'}</span>
      <span style={{ fontSize: 12 }}>Source permission flag: {permission === 'approved' ? 'Approved in database; verify specific image rights' : 'Unverified — do not publish'}</span>
      <a href={candidate.url} target="_blank" rel="noopener noreferrer" style={{ fontSize: 12, overflowWrap: 'anywhere' }}>Inspect original image</a>
    </div>
  )
}

function ImageSuggestions({ item }) {
  const candidates = imageCandidates(item?.source_images)
  const search = encodeURIComponent(String(item?.title || '').slice(0, 180))
  return (
    <details style={{ border: '1px solid #cbd5e1', borderRadius: 9, padding: 12, background: '#fff' }}>
      <summary style={{ cursor: 'pointer', fontWeight: 650 }}>Relevant image suggestions · source previews & pixel checks ({candidates.length})</summary>
      <p style={small}>The bot checks source-image dimensions and provides a licensed-alternative search. Sharpness, subject match, licence and credit still require editorial verification. Feed images cannot be reused automatically.</p>
      {candidates.length ? <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 }}>
        {candidates.map((candidate, index) => <CandidateImage key={candidate.url} candidate={candidate} index={index} permission={item?.image_permission} />)}
      </div> : <p style={small}>No source images were provided in this story's feed.</p>}
      <p style={small}>If none are usable, search for a clear, closely related, appropriately licensed image. Check the individual file licence and attribution; a search result is not proof of reuse rights.</p>
      <a href={`https://commons.wikimedia.org/w/index.php?search=${search}&title=Special:MediaSearch&type=image`} target="_blank" rel="noopener noreferrer">Search Wikimedia Commons for related images</a>
    </details>
  )
}

export default function PrimeEditorialPipeline({ item, sourceText, currentDraft, onSaveGeneratedDraft, onApplyDraft, disabled = false }) {
  const [busy, setBusy] = useState(false)
  const [stage, setStage] = useState('Waiting to run')
  const [log, setLog] = useState([])
  const [models, setModels] = useState([])
  const [selectedModel, setSelectedModel] = useState('')
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const [enablePolish, setEnablePolish] = useState(true)
  const isPending = item?.review_status === 'pending'
  const preflight = sourcePreflight({ sourceText, originalUrl: item?.original_url, title: item?.title })
  const existingSaved = Boolean(String(item?.rewritten_draft || '').trim())

  function progress(message) {
    setStage(message)
    setLog(current => [...current, { at: new Date().toLocaleTimeString(), message }].slice(-12))
  }

  async function refreshModels() {
    setError('')
    try {
      const available = await detectLocalModels()
      setModels(available)
      if (!selectedModel || !available.includes(selectedModel)) setSelectedModel(available[0] || '')
      if (!available.length) setError('Ollama is available, but no model is installed. Install a suitable model before running AI writing.')
      return available
    } catch (err) { setError(err.message); return [] }
  }

  async function runStages() {
    if (busy || disabled || !isPending) return
    setError('')
    setResult(null)
    setSaved(false)
    setLog([])
    if (!preflight.ok) { setStage('Needs source material'); setError(preflight.issues.join(' ')); return }
    // Do not silently replace a draft someone has already edited or saved.
    if (String(currentDraft || '').trim() && !window.confirm('There is already a working draft. Generate a new candidate and, if it passes checks, replace it and save to the pending review queue?')) return
    setBusy(true)
    try {
      progress('Stage 1/5 — Source reference validated')
      let useModel = selectedModel
      if (!useModel) {
        progress('Stage 2/5 — Connecting to your local AI model')
        const available = await detectLocalModels()
        setModels(available)
        useModel = available[0] || ''
        setSelectedModel(useModel)
      }
      if (!useModel) throw new Error('Ollama is running but there is no installed AI model. Install a model before continuing.')
      progress('Stage 3/5 — Drafting original news copy')
      let draft = await generateEditorialDraft({
        article: { title: item.title, sourceName: item.source_name, originalUrl: item.original_url, sourceText },
        model: useModel,
        onProgress: message => progress(message),
      })
      setResult(draft)
      if (!draft.quality.passed) {
        progress('One controlled correction attempt — initial candidate retained until retry succeeds')
        try {
          const retry = await generateEditorialDraft({
            article: { title: item.title, sourceName: item.source_name, originalUrl: item.original_url, sourceText },
            model: useModel, correctionIssues: draft.quality.issues, onProgress: progress,
          })
          if (retry.quality.passed || retry.quality.issues.length < draft.quality.issues.length) {
            draft = retry
            setResult(draft)
          }
        } catch (retryError) { progress(`Correction unavailable: ${retryError.message}`) }
      }
      if (!draft.quality.passed) {
        progress('Stage 4/5 — Held for editing: quality checks did not pass')
        setError('The local AI draft was generated but not automatically saved. Review the issues below and edit the candidate manually.')
        return
      }
      progress('Stage 4/6 — Initial screening passed; facts remain unverified')
      let candidate = draft
      if (enablePolish) {
        progress('Stage 5/6 — Qwen final editorial polish')
        try {
          const polished = await polishEditorialDraft({
            article: { title: item.title, sourceName: item.source_name, originalUrl: item.original_url, sourceText },
            draft, model: useModel, onProgress: message => progress(message),
          })
          candidate = { ...draft, body: polished.body, quality: polished.quality,
            verificationNotes: [...draft.verificationNotes, ...polished.editorNotes] }
          setResult(candidate)
          if (!candidate.quality.passed) {
            progress('Held — polished candidate requires revision before saving')
            setError('Polishing changed or introduced claims, or failed a quality check. Review the candidate; it has not been saved.')
            return
          }
        } catch (polishError) {
          progress('Held — final polish failed; original candidate remains available')
          setError(`Final polishing failed: ${polishError.message}. You can insert the original candidate manually. No draft was saved.`)
          return
        }
      } else {
        progress('Stage 5/6 — Optional polishing skipped')
      }
      if (!window.confirm('Automated screening passed, but facts are not verified. Save this candidate privately for human editorial review? Nothing will be published.')) {
        progress('Candidate retained for review — not saved')
        return
      }
      progress('Stage 6/6 — Saving to Supabase as pending editorial review')
      const ok = await onSaveGeneratedDraft(candidate.body)
      if (!ok) throw new Error('Saving was not confirmed by Supabase. The candidate remains available below; no approval or publication occurred.')
      setSaved(true)
      progress('Saved — article awaits human verification and approval')
    } catch (err) {
      setError(err.message || 'An unexpected editorial pipeline error occurred.')
      progress('Paused — intervention needed')
    } finally { setBusy(false) }
  }

  function insertForRevision() {
    if (!result?.body || disabled) return
    if (String(currentDraft || '').trim() && !window.confirm('Replace the current UNSAVED editor text with the AI candidate? This will not save or publish anything.')) return
    onApplyDraft(result.body)
    setStage('Candidate inserted for manual revision — save through the existing editor')
  }

  return (
    <section style={panel} aria-label="Automated editorial stages">
      <div>
        <strong style={{ display: 'block', fontSize: 17 }}>Prime Bot — Multi-Source Editorial Stages (18E)</strong>
        <p style={small}>Research source index → original Qwen reporting → overlap and numerical screening → optional polish → private pending draft → human review. Qwen must create original copy, not reproduce a publisher article. Works while this browser tab is open; publishing is always separate.</p>
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {['1 · Source', '2 · AI writing', '3 · Quality', '4 · Qwen polish', '5 · Save draft', '6 · Human review'].map(label =>
          <span key={label} style={{ padding: '5px 9px', borderRadius: 18, border: '1px solid #cbd5e1', background: '#fff', fontSize: 12 }}>{label}</span>
        )}
      </div>
      <div style={{ background: '#fff', padding: 12, border: '1px solid #dbeafe', borderRadius: 8, fontSize: 13 }}>
        <strong>Source readiness:</strong> {preflight.ok ? `Ready (${preflight.words} evidence words)` : 'More information needed'}
        {preflight.sourceCount > 0 && <p style={{ margin: '7px 0 0' }}>Evidence blocks: {preflight.sourceCount} · distinct publisher domains: {preflight.publisherDomains.length} · authorized original source: {preflight.primaryAuthorized ? 'yes' : 'no'}.</p>}
        {preflight.publisherDomains.length > 0 && <p style={{ margin: '4px 0 0', overflowWrap: 'anywhere' }}>Publisher domains: {preflight.publisherDomains.join(', ')}</p>}
        {!preflight.ok && <ul style={{ margin: '8px 0 0', paddingLeft: 19 }}>{preflight.issues.map(issue => <li key={issue}>{issue}</li>)}</ul>}
        {existingSaved && <p style={{ margin: '7px 0 0' }}>A saved draft already exists. Rewriting it requires your confirmation and existing Supabase revision safeguards.</p>}
      </div>
      <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 9 }}>
        <button type="button" style={button} disabled={busy} onClick={refreshModels}>Check local AI models</button>
        {models.length > 0 && <label style={{ fontSize: 13 }}>AI model{' '}
          <select style={{ padding: 7, borderRadius: 7, border: '1px solid #cbd5e1' }} value={selectedModel} onChange={event => setSelectedModel(event.target.value)}>
            {models.map(model => <option key={model} value={model}>{model}</option>)}
          </select>
        </label>}
      </div>
      <ImageSuggestions item={item} />
      <label style={{ ...small, display: 'flex', gap: 8, alignItems: 'center' }}>
        <input type="checkbox" checked={enablePolish} onChange={event => setEnablePolish(event.target.checked)} disabled={busy} />
        Final Qwen editorial polish before draft save (recommended)
      </label>
      <button type="button" className="admin-button admin-primary" disabled={busy || disabled || !isPending || !preflight.ok} onClick={runStages}>
        {busy ? 'Prime Bot is processing…' : 'Run all available stages and save pending draft'}
      </button>
      <p role="status" style={{ ...small, fontWeight: 650 }}>Current stage: {stage}</p>
      {error && <p role="alert" style={{ margin: 0, padding: 10, background: '#fff1f2', borderRadius: 8, color: '#9f1239' }}>{error}</p>}
      {saved && <p role="status" style={{ margin: 0, padding: 10, background: '#f1f5f9', borderRadius: 8 }}>Saved privately. The story remains pending: verify factual claims, attribution, licensing and editorial value before approval. No article was published.</p>}
      {result && <details open={!saved}>
        <summary style={{ cursor: 'pointer', fontWeight: 650 }}>AI candidate — {result.quality.words} words · {result.quality.paragraphs} paragraphs</summary>
        <div style={{ display: 'grid', gap: 10, marginTop: 10 }}>
          <strong>Suggested headline (not automatically replacing original):</strong>
          <p style={{ margin: 0 }}>{result.headline || item.title}</p>
          <textarea aria-label="AI candidate article preview" rows={12} readOnly style={{ width: '100%', padding: 10, borderRadius: 8, border: '1px solid #cbd5e1' }} value={result.body}/>
          {!saved && <button type="button" style={button} onClick={insertForRevision}>Insert candidate into editor for revisions (no save)</button>}
          {result.quality.issues.length > 0 && <><strong>Blocking checks</strong><ul style={{ margin: 0 }}>{result.quality.issues.map(x => <li key={x}>{x}</li>)}</ul></>}
          <strong>Editorial verification required</strong>
          <ul style={{ margin: 0 }}>{[...result.verificationNotes, ...result.quality.warnings].map((x, i) => <li key={i}>{x}</li>)}</ul>
          <p style={small}>Source: <a target="_blank" rel="noopener noreferrer" href={item.original_url}>{item.source_name || item.original_url}</a></p>
        </div>
      </details>}
      {log.length > 0 && <details><summary style={{ cursor: 'pointer' }}>Processing stage log</summary>
        <ol style={{ fontSize: 12, lineHeight: 1.7 }}>{log.map((entry, index) => <li key={index}>{entry.at}: {entry.message}</li>)}</ol>
      </details>}
      <small style={{ color: '#64748b' }}>Local model requests use this computer's Ollama endpoint (127.0.0.1:11434). No AI API subscription is used. The browser must remain open during processing. SEO remains deferred; this stage does not publish or verify facts. Research search summaries are leads, not proof, and all factual claims require human verification.</small>
    </section>
  )
}
