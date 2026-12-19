import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '../supabaseClient'
import { applyQueueStage } from './PrimeNewsroomStages.mjs'

export default function PrimeProductionStages({ onChooseStage, disabled = false }) {
  const [counts, setCounts] = useState(null)
  const [error, setError] = useState('')
  const [updated, setUpdated] = useState(null)
  const busy = useRef(false)
  const mounted = useRef(false)
  const refresh = useCallback(async () => {
    if (busy.current || !mounted.current || document.visibilityState === 'hidden') return
    busy.current = true
    try {
      const stageCount = stage => applyQueueStage(supabase.from('newsroom_ingestion_queue').select('id', { count: 'exact', head: true }), stage)
      const [overview, research, held, draft, missing, selected, publicRows, ready, saved, pilots, prepared, mode] = await Promise.all([
        supabase.rpc('prime_newsroom_stage_counts'),
        stageCount('research_pending'),
        stageCount('research_held'),
        stageCount('needs_draft'),
        stageCount('needs_image'),
        stageCount('image_selected'),
        supabase.from('articles').select('id', { count: 'exact', head: true }).eq('status', 'published').eq('is_public', true),
        stageCount('ready_to_draft'), stageCount('saved_capture'), stageCount('manual_pilot'), stageCount('needs_review'),
        supabase.from('newsroom_automation_settings').select('publishing_mode,approval_mode').eq('id', 1).maybeSingle()
      ])
      for (const result of [overview, research, held, draft, missing, selected, publicRows, prepared]) if (result.error) throw result.error
      if (!mounted.current) return
      setCounts({ ...overview.data, research_pending: research.count, research_held: held.count, needs_draft: draft.count, needs_image: missing.count, image_selected: selected.count, public: publicRows.count, ready_to_draft: ready.error ? null : ready.count, saved_capture: saved.error ? null : saved.count, manual_pilot: pilots.error ? null : pilots.count, prepared: prepared.count, mode: mode.error ? null : mode.data })
      setError([ready, saved, pilots, mode].some(result => result.error) ? 'Some new stage counts or the saved mode could not be loaded. Refresh to retry.' : '')
      setUpdated(new Date())
    } catch (e) {
      if (mounted.current) { setCounts(current => current ? { ...current, mode: null } : null); setError(e?.message || 'Unable to update stage counts.') }
    } finally {
      busy.current = false
    }
  }, [])
  useEffect(() => {
    mounted.current = true
    refresh()
    const timer = window.setInterval(refresh, 60_000)
    const visibility = () => { if (document.visibilityState === 'visible') refresh() }
    document.addEventListener('visibilitychange', visibility)
    return () => { mounted.current = false; window.clearInterval(timer); document.removeEventListener('visibilitychange', visibility) }
  }, [refresh])
  const stages = [
    ['01', 'Collection', 'discovered', 'all', 'RSS source inbox'],
    ['02', 'Research', 'research_pending', 'research_pending', 'Evidence pending'],
    ['03', 'Research ready to draft', 'ready_to_draft', 'ready_to_draft', 'Independent evidence ready'],
    ['04', 'Image desk', 'needs_image', 'needs_image', 'Draft without selected photo'],
    ['05', 'Editing desk', 'prepared', 'needs_review', 'Private drafts for editing'],
    ['06', 'Conversion', 'approved_unconverted', 'ready_to_convert', 'Approved queue item'],
    ['07', 'Website', 'linked', 'linked', 'Linked article (any status)']
  ]
  const manual = counts?.mode?.publishing_mode === 'manual' && counts?.mode?.approval_mode === 'manual'
  const automatic = counts?.mode?.publishing_mode === 'automatic' && counts?.mode?.approval_mode === 'automatic'
  return <section className="prime-production-stages" aria-label="Production stage dashboard">
    <div className="prime-workflow-heading">
      <div><h4>Production workflow</h4><p>Database-wide stage counts. Select a stage to open its queue.</p></div>
      <button type="button" className="admin-button admin-light" onClick={refresh}>Refresh counts</button>
    </div>
    <div className="prime-mode-notice" data-mode={manual ? 'manual' : automatic ? 'automatic' : 'unknown'}>
      <strong>{manual ? 'Manual mode · Drafts only' : automatic ? 'Automatic mode · Readiness gates active' : 'Publication mode not confirmed'}</strong>
      <span>{manual ? 'Automation stops at private drafts. An editor controls approval and publication.' : automatic ? 'Only eligible system-authorized reports can be scheduled. Check the due-publication service separately.' : 'Refresh settings before authorizing publication.'}</span>
    </div>
    <div className="prime-production-grid">
      {stages.map(([number,label,key,stage,description]) => <button type="button" className="prime-production-step" key={stage}
        onClick={() => onChooseStage(stage)} disabled={disabled}>
        <span className="prime-production-number">{number}</span><span>{label}</span>
        <strong>{counts?.[key] == null ? '—' : Number(counts[key]).toLocaleString()}</strong>
        <small>{description}</small>
      </button>)}
    </div>
    <div className="prime-production-secondary">
      <button type="button" disabled={disabled} onClick={() => onChooseStage('saved_capture')}>Saved source captures <strong>{counts?.saved_capture ?? '—'}</strong></button>
      <button type="button" disabled={disabled} onClick={() => onChooseStage('manual_pilot')}>Prepared manual drafts <strong>{counts?.manual_pilot ?? '—'}</strong></button>
      <button type="button" disabled={disabled} onClick={() => onChooseStage('needs_draft')}>Undrafted backlog <strong>{counts?.needs_draft ?? '—'}</strong></button>
      <button type="button" disabled={disabled} onClick={() => onChooseStage('research_held')}>Research held <strong>{counts?.research_held ?? '—'}</strong></button>
      <button type="button" disabled={disabled} onClick={() => onChooseStage('image_selected')}>Drafts with selected photo <strong>{counts?.image_selected ?? '—'}</strong></button>
      <button type="button" disabled={disabled} onClick={() => onChooseStage('preparation_retry')}>Draft retry <strong>{counts?.preparation_retry ?? '—'}</strong></button>
      <button type="button" disabled={disabled} onClick={() => onChooseStage('preparation_held')}>Draft held <strong>{counts?.preparation_held ?? '—'}</strong></button>
      <span>Website drafts <strong>{counts?.website_drafts ?? '—'}</strong></span>
      <span>Scheduled <strong>{counts?.scheduled ?? '—'}</strong></span>
      <span>Public articles <strong>{counts?.public ?? '—'}</strong></span>
    </div>
    {error && <p className="admin-alert admin-alert-error" role="status">Stage counts could not refresh. {error}</p>}
    <p className="prime-production-note">{updated ? 'Updated ' + updated.toLocaleTimeString() + ' · ' : ''}Counts overlap; source captures require current permission checks. Linked articles are not necessarily public.</p>
  </section>
}
