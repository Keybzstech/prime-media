import { useEffect, useState } from 'react'
import { supabase } from '../supabaseClient'

const groups = [
  ['Acquisition', [['discovered', 'Discovered']]],
  ['Research', [['research_pending', 'Pending'], ['research_ready', 'Evidence ready'], ['research_held', 'Held']]],
  ['AI preparation', [['preparation_queued', 'Queued'], ['preparation_retry', 'Retry'], ['preparation_held', 'Held'], ['drafted', 'Drafts prepared']]],
  ['Qwen jobs', [['qwen_queued', 'Queued'], ['qwen_processing', 'Processing'], ['qwen_failed', 'Failed']]],
  ['Editorial', [['awaiting_review', 'Awaiting review'], ['approved_unconverted', 'Approved, not converted'], ['rejected', 'Rejected']]],
  ['Website', [['linked', 'Linked queue items'], ['website_drafts', 'Website drafts'], ['website_review', 'Website review'], ['website_approved', 'Website approved'], ['scheduled', 'Scheduled'], ['published', 'Published']]]
]

export default function PrimeStageOverview() {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [updated, setUpdated] = useState(null)

  async function refresh() {
    setLoading(true)
    setError('')
    try {
      const result = await supabase.rpc('prime_newsroom_stage_counts')
      if (result.error) throw result.error
      setData(result.data || {})
      setUpdated(new Date())
    } catch (err) {
      setError(err?.message || 'Could not load newsroom stage counts.')
      setData(null)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { refresh() }, [])

  return (
    <section className="admin-panel prime-stage-panel">
      <div className="admin-panel-heading">
        <div>
          <h3>Newsroom stage monitor</h3>
          <p>Current database records by workflow stage. An article may appear in more than one stage.</p>
          {updated && <small className="prime-stage-updated">Last refreshed {updated.toLocaleTimeString()}</small>}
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
          </section>
        ))}
      </div>

      <p className="prime-stage-footnote">
        Counts show recorded database states, not unique articles or proof that a worker is currently running.
        Workflow stages overlap; use the relevant queue to inspect individual records.
      </p>
    </section>
  )
}
