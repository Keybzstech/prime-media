import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '../supabaseClient'

const groups = [
  ['Acquisition', [['discovered', 'Discovered']]],
  ['Research', [['research_pending', 'Pending'], ['research_ready', 'Evidence ready'], ['research_held', 'Held'], ['research_older','Older than 72 hours']]],
  ['AI preparation', [['preparation_waiting_research', 'Awaiting evidence'], ['preparation_queued', 'Eligible for preparation'], ['preparation_retry', 'Retry'], ['preparation_held', 'Held'], ['drafted', 'Saved drafts']]],
  ['Qwen jobs', [['qwen_queued', 'Queued'], ['qwen_processing', 'Processing'], ['qwen_failed', 'Recorded failures']]],
  ['Editorial', [['awaiting_review', 'Awaiting review'], ['approved_unconverted', 'Approved, not converted'], ['rejected', 'Rejected']]],
  ['Website', [['linked', 'Linked queue items'], ['website_drafts', 'Website drafts'], ['website_review', 'Website review'], ['website_approved', 'Website approved'], ['scheduled', 'Scheduled'], ['published', 'Published']]]
]

export default function PrimeStageOverview({ onInspect }) {
  const inFlight = useRef(false)
  const actions = {
    Acquisition: ['automation', 'Open incoming news'],
    Research: ['automation', 'Inspect research queue'],
    'AI preparation': ['automation', 'Inspect preparation queue'],
    'Qwen jobs': ['automation', 'Inspect AI jobs'],
    Editorial: ['editorial', 'Open editorial review'],
    Website: ['articles', 'Open website articles'],
  }
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [updated, setUpdated] = useState(null)

  const refresh = useCallback(async () => {
    if (inFlight.current) return
    inFlight.current = true
    setLoading(true)
    setError('')
    try {
      const result = await supabase.rpc('prime_newsroom_stage_counts')
      if (result.error) throw result.error
      setData(result.data || {})
      setUpdated(new Date())
    } catch (err) {
      setError(err?.message || 'Could not load newsroom stage counts.')
    } finally {
      inFlight.current = false
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    refresh()
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') refresh()
    }, 30000)
    return () => window.clearInterval(interval)
  }, [refresh])

  return (
    <section className="admin-panel prime-stage-panel">
      <div className="admin-panel-heading">
        <div>
          <h3>Newsroom stage monitor</h3>
          <p>Active newsroom records and actual Qwen jobs. Published stories are excluded from outstanding research and review.</p>
          {updated && <small className="prime-stage-updated">{error ? 'Last successful refresh' : 'Last refreshed'} {updated.toLocaleTimeString()} · Refreshes every 30 seconds while visible</small>}
        </div>
        <button className="admin-button" type="button" onClick={refresh} disabled={loading}>
          {loading ? 'Refreshing…' : 'Refresh stages'}
        </button>
      </div>

      {error && <p className="admin-alert admin-alert-error" role="alert">Stage data unavailable: {error}</p>}

      <div className="prime-stage-grid">
        {groups.map(([title, fields]) => (
          <section key={title} aria-label={`${title} counts`}>
            <h4>{title}</h4>
            {fields.map(([key, label]) => (
              <div key={key}>
                <span>{label}</span>
                <strong>{data?.[key] ?? '—'}</strong>
              </div>
            ))}
            {onInspect && actions[title] && onInspect.canOpen(actions[title][0]) && (
              <button className="prime-stage-action" type="button" onClick={() => onInspect.open(actions[title][0])}>
                {actions[title][1]} →
              </button>
            )}
          </section>
        ))}
      </div>

      <p className="prime-stage-footnote">
        Counts overlap. Older stories remain available to editors, but the routine worker prioritizes recent news. Recorded Qwen failures are historical; publication still requires live validation.
      </p>
    </section>
  )
}
