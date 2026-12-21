import { useEffect, useState, useRef } from 'react'
import { supabase } from '../supabaseClient'
import { savedResearchView } from './primeSavedResearch.mjs'

export default function PrimeSavedResearchDesk({ itemId, currentDraft, disabled, onLoadDraft }) {
  const [view, setView] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const generation = useRef(0)
  async function refresh() {
    const request = ++generation.current
    setBusy(true)
    setError('')
    setView(null)
    try {
      const { data: row, error: rowError } = await supabase.from('newsroom_ingestion_queue')
        .select('id,source_id,original_url,review_status,published_article_id,research_status,research_evidence')
        .eq('id', itemId).maybeSingle()
      if (rowError) throw rowError
      if (!row || row.review_status !== 'pending' || row.published_article_id) throw new Error('This story is no longer an unlinked pending item. Refresh the queue.')
      let source = null
      if (row.research_evidence?.primary_source?.text && row.source_id) {
        const result = await supabase.from('newsroom_news_sources')
          .select('id,name,enabled,usage_permission,full_text_research_allowed,rights_status,rights_reference,rights_management_mode,rights_expires_at,source_homepage')
          .eq('id', row.source_id).maybeSingle()
        if (result.error) throw result.error
        source = result.data
      }
      if (request === generation.current) setView(savedResearchView(row, source))
    } catch (err) {
      if(request === generation.current) setError(err?.message || 'Saved evidence could not be read.')
    } finally {
      if(request === generation.current) setBusy(false)
    }
  }
  useEffect(() => {
    void refresh()
    return () => { generation.current++ }
  }, [itemId])
  const capture = view?.capture
  const pilot = view?.pilot
  return <section className="prime-saved-research" aria-label="Saved private editorial research">
    <div className="prime-saved-research-header">
      <div><h4>Saved research & editorial draft</h4><p>Review stored evidence without repeating the web search.</p></div>
      <button className="admin-button admin-light" type="button" disabled={busy || disabled} onClick={refresh}>{busy ? 'Loading…' : 'Refresh saved research'}</button>
    </div>
    {busy && <p role="status">Checking saved evidence and current source permissions…</p>}
    {error && <p role="alert" className="admin-alert admin-alert-error">{error}</p>}
    {view && <p className="prime-saved-research-note" role="status">{view.reason}</p>}
    {capture && <div className="prime-saved-research-item">
      <strong>{capture.title || 'Captured original article'}</strong>
      <small>{capture.publisher}{capture.author ? ' · ' + capture.author : ''} · {capture.words.toLocaleString()} words · {capture.characters.toLocaleString()} characters</small>
      <small>{capture.captureStatus === 'visible_body_captured' ? 'Visible article body captured; completeness is not independently certified.' : 'Earlier or limited capture — check completeness against original.'}</small>
      <a href={capture.url} target="_blank" rel="noopener noreferrer">Open original article for verification</a>
      <details><summary>Read saved source text (private reference only)</summary><pre className="prime-saved-research-text">{capture.text}</pre></details>
      {capture.limitations.length > 0 && <details><summary>Research limitations</summary><ul>{capture.limitations.map((message,index)=><li key={index}>{message}</li>)}</ul></details>}
    </div>}
    {pilot && <div className="prime-saved-research-item">
      <strong>Prepared private draft · {pilot.words.toLocaleString()} words</strong>
      <p>{pilot.headline || 'Original editorial draft'}</p>
      <small>Not approved. Verify claims, attribution, image rights and complete publication fields.</small>
      <details><summary>Preview prepared draft</summary><pre className="prime-saved-research-text">{pilot.body}</pre></details>
      <button type="button" className="admin-button admin-primary" disabled={disabled || Boolean(String(currentDraft || '').trim())} onClick={() => {
        if (String(currentDraft || '').trim()) return
        onLoadDraft?.(pilot.body)
      }}>Load prepared draft into empty editor</button>
      {String(currentDraft || '').trim() && <small>Your current text is protected. The prepared draft can still be previewed.</small>}
      <small>Loading is not saving, approving, scheduling or publishing.</small>
    </div>}
  </section>
}
