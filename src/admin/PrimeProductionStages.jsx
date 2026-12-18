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
      const [overview, research, held, draft, missing, selected, publicRows] = await Promise.all([
        supabase.rpc('prime_newsroom_stage_counts'),
        stageCount('research_pending'),
        stageCount('research_held'),
        stageCount('needs_draft'),
        stageCount('needs_image'),
        stageCount('image_selected'),
        supabase.from('articles').select('id', { count: 'exact', head: true }).eq('status', 'published').eq('is_public', true)
      ])
      for (const result of [overview, research, held, draft, missing, selected, publicRows]) if (result.error) throw result.error
      if (!mounted.current) return
      setCounts({ ...overview.data, research_pending: research.count, research_held: held.count, needs_draft: draft.count, needs_image: missing.count, image_selected: selected.count, public: publicRows.count })
      setError('')
      setUpdated(new Date())
    } catch (e) {
      if (mounted.current) setError(e?.message || 'Unable to update stage counts.')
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
    ['03', 'Drafting', 'needs_draft', 'needs_draft', 'Pending draft'],
    ['04', 'Image desk', 'needs_image', 'needs_image', 'Draft without selected photo'],
    ['05', 'Review', 'awaiting_review', 'needs_review', 'Pending editorial decision'],
    ['06', 'Conversion', 'approved_unconverted', 'ready_to_convert', 'Approved queue item'],
    ['07', 'Website', 'linked', 'linked', 'Linked article (any status)']
  ]
  return <section className="prime-production-stages" aria-label="Production stage dashboard">
    <div className="prime-workflow-heading">
      <div><h4>Production workflow</h4><p>Database-wide stage counts. Select a stage to open its queue.</p></div>
      <button type="button" className="admin-button admin-light" onClick={refresh}>Refresh counts</button>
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
      <button type="button" disabled={disabled} onClick={() => onChooseStage('research_held')}>Research held <strong>{counts?.research_held ?? '—'}</strong></button>
      <button type="button" disabled={disabled} onClick={() => onChooseStage('image_selected')}>Drafts with selected photo <strong>{counts?.image_selected ?? '—'}</strong></button>
      <button type="button" disabled={disabled} onClick={() => onChooseStage('preparation_retry')}>Draft retry <strong>{counts?.preparation_retry ?? '—'}</strong></button>
      <button type="button" disabled={disabled} onClick={() => onChooseStage('preparation_held')}>Draft held <strong>{counts?.preparation_held ?? '—'}</strong></button>
      <span>Website drafts <strong>{counts?.website_drafts ?? '—'}</strong></span>
      <span>Scheduled <strong>{counts?.scheduled ?? '—'}</strong></span>
      <span>Public articles <strong>{counts?.public ?? '—'}</strong></span>
    </div>
    {error && <p className="admin-alert admin-alert-error" role="status">Stage counts could not refresh. {error}</p>}
    <p className="prime-production-note">{updated ? 'Updated ' + updated.toLocaleTimeString() + ' · ' : ''}Stages overlap. A selected image is not proof of reuse rights; a linked article is not necessarily published.</p>
  </section>
}
