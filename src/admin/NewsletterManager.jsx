import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '../supabaseClient'
import { buildNewsletterStats } from '../lib/newsletter.mjs'
import './NewsletterManager.css'

const EMPTY_DRAFT = { subject: '', preview_text: '', content_text: '', audience: 'newsletter' }

function csvCell(value) {
  let text = String(value ?? '')
  if (/^[\s]*[=+\-@]/.test(text)) text = `'${text}`
  return `"${text.replaceAll('"', '""')}"`
}

function downloadCsv(rows) {
  const header = ['Email', 'Status', 'Newsletter consent', 'Breaking alerts consent', 'Consent date', 'Confirmed date', 'Unsubscribed date']
  const lines = [
    header.map(csvCell).join(','),
    ...rows.map(row => [
      row.email, row.status, row.newsletter_consent ? 'Yes' : 'No',
      row.breaking_alerts_consent ? 'Yes' : 'No', row.consented_at,
      row.confirmed_at, row.unsubscribed_at
    ].map(csvCell).join(','))
  ]
  const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `prime-media-newsletter-subscribers-${new Date().toISOString().slice(0, 10)}.csv`
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}

export default function NewsletterManager({ currentUserId }) {
  const [subscribers, setSubscribers] = useState([])
  const [campaigns, setCampaigns] = useState([])
  const [draft, setDraft] = useState(EMPTY_DRAFT)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [sendingId, setSendingId] = useState('')
  const [message, setMessage] = useState('')
  const [messageType, setMessageType] = useState('info')
  const [filter, setFilter] = useState('all')
  const [search, setSearch] = useState('')
  const [serverStats, setServerStats] = useState(() => buildNewsletterStats([]))

  const stats = serverStats
  const visibleSubscribers = useMemo(() => subscribers.filter(row =>
    (filter === 'all' || row.status === filter) &&
    String(row.email || '').toLowerCase().includes(search.trim().toLowerCase())
  ), [filter, search, subscribers])

  const load = useCallback(async () => {
    if (!supabase) {
      setMessage('Supabase is not configured. Connect the project before managing subscribers.')
      setMessageType('error')
      setLoading(false)
      return
    }
    setLoading(true)
    try {
      const [subscriberResult, campaignResult, totalCount, activeCount, pendingCount, unsubscribedCount, breakingCount] = await Promise.all([
        supabase.from('newsletter_subscribers')
          .select('id,email,status,newsletter_consent,breaking_alerts_consent,consented_at,confirmed_at,unsubscribed_at,created_at')
          .order('created_at', { ascending: false }).limit(1000),
        supabase.from('newsletter_campaigns')
          .select('id,subject,preview_text,audience,status,recipient_count,sent_count,last_error,created_at,sent_at')
          .order('created_at', { ascending: false }).limit(50),
        supabase.from('newsletter_subscribers').select('id', { count: 'exact', head: true }),
        supabase.from('newsletter_subscribers').select('id', { count: 'exact', head: true }).eq('status', 'active').eq('newsletter_consent', true),
        supabase.from('newsletter_subscribers').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
        supabase.from('newsletter_subscribers').select('id', { count: 'exact', head: true }).eq('status', 'unsubscribed'),
        supabase.from('newsletter_subscribers').select('id', { count: 'exact', head: true }).eq('status', 'active').eq('breaking_alerts_consent', true)
      ])
      const countError = [totalCount, activeCount, pendingCount, unsubscribedCount, breakingCount].find(result => result.error)?.error
      if (subscriberResult.error || campaignResult.error || countError) {
        setMessage(subscriberResult.error?.message || campaignResult.error?.message || countError?.message || 'Could not load newsletter data.')
        setMessageType('error')
      } else {
        setSubscribers(subscriberResult.data || [])
        setCampaigns(campaignResult.data || [])
        setServerStats({
          total: totalCount.count || 0,
          active: activeCount.count || 0,
          pending: pendingCount.count || 0,
          unsubscribed: unsubscribedCount.count || 0,
          breakingAlerts: breakingCount.count || 0
        })
      }
    } catch (error) {
      setMessage(error?.message || 'Could not load newsletter data.')
      setMessageType('error')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  function updateDraft(field, value) {
    setDraft(current => ({ ...current, [field]: value }))
  }

  async function saveDraft(event) {
    event.preventDefault()
    if (!supabase || saving) return
    if (!draft.subject.trim() || !draft.content_text.trim()) {
      setMessage('Add a subject and newsletter content before saving.')
      setMessageType('error')
      return
    }
    setSaving(true)
    setMessage('')
    try {
      const { error } = await supabase.from('newsletter_campaigns').insert({
        subject: draft.subject.trim(),
        preview_text: draft.preview_text.trim(),
        content_text: draft.content_text.trim(),
        audience: draft.audience,
        status: 'draft',
        created_by: currentUserId || null
      })
      if (error) {
        setMessage(error.message)
        setMessageType('error')
      } else {
        setDraft(EMPTY_DRAFT)
        setMessage('Newsletter draft saved.')
        setMessageType('success')
        await load()
      }
    } catch (error) {
      setMessage(error?.message || 'Could not save newsletter draft.')
      setMessageType('error')
    } finally {
      setSaving(false)
    }
  }

  async function sendCampaign(campaign) {
    if (!supabase || sendingId || campaign.status !== 'draft') return
    const audienceLabel = campaign.audience === 'breaking' ? 'confirmed breaking-news opt-ins' : 'confirmed newsletter subscribers'
    if (!window.confirm(`Send "${campaign.subject}" to ${audienceLabel}? This cannot be undone.`)) return
    setSendingId(campaign.id)
    setMessage('')
    try {
      const { data, error } = await supabase.functions.invoke('newsletter-send', {
        body: { campaign_id: campaign.id }
      })
      if (error) throw error
      if (data?.error) throw new Error(data.error)
      setMessage(`Campaign sent to ${data?.sent_count ?? 0} recipients.`)
      setMessageType('success')
      await load()
    } catch (error) {
      setMessage(error?.message || 'Newsletter could not be sent.')
      setMessageType('error')
      await load()
    } finally {
      setSendingId('')
    }
  }

  return (
    <div className="admin-newsletter-workspace">
      <div className="admin-section-heading admin-page-heading">
        <div>
          <p className="admin-eyebrow">THE PRIME MEDIA · AUDIENCE GROWTH</p>
          <h2>Newsletter & subscribers</h2>
          <p>Manage consented readers, prepare email briefings and review delivery history.</p>
        </div>
        <button type="button" className="admin-button admin-light" onClick={() => { setMessage(''); void load() }} disabled={loading || saving || Boolean(sendingId)}>Refresh audience</button>
      </div>

      {message && <p className={`admin-newsletter-message is-${messageType}`} role="status">{message}</p>}

      <div className="admin-newsletter-stats">
        {[
          ['Total records', stats.total],
          ['Confirmed subscribers', stats.active],
          ['Awaiting confirmation', stats.pending],
          ['Unsubscribed', stats.unsubscribed],
          ['Breaking alerts opt-in', stats.breakingAlerts]
        ].map(([label, value]) => (
          <article className="admin-newsletter-stat" key={label}>
            <span>{label}</span><strong>{value.toLocaleString()}</strong>
          </article>
        ))}
      </div>

      <section className="admin-panel admin-newsletter-panel">
        <div className="admin-newsletter-panel-heading">
          <div><h3>Prepare a newsletter</h3><p>Drafts are private until an administrator sends them.</p></div>
        </div>
        <form className="admin-newsletter-draft-form" onSubmit={saveDraft}>
          <label>Subject line<input className="admin-input" maxLength={180} value={draft.subject} onChange={event => updateDraft('subject', event.target.value)} required /></label>
          <label>Inbox preview text<input className="admin-input" maxLength={240} value={draft.preview_text} onChange={event => updateDraft('preview_text', event.target.value)} placeholder="A short summary shown beside the subject" /></label>
          <label>Audience
            <select className="admin-input" value={draft.audience} onChange={event => updateDraft('audience', event.target.value)}>
              <option value="newsletter">Confirmed newsletter subscribers</option>
              <option value="breaking">Readers who opted into breaking-news alerts</option>
            </select>
          </label>
          <label>Newsletter content<textarea className="admin-input" rows={9} maxLength={30000} value={draft.content_text} onChange={event => updateDraft('content_text', event.target.value)} placeholder="Write the briefing. Separate paragraphs with a blank line." required /></label>
          <div className="admin-newsletter-form-footer"><small>Plain text content is safely formatted for email. Each campaign includes an unsubscribe link.</small><button className="admin-button admin-primary" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save newsletter draft'}</button></div>
        </form>
      </section>

      <section className="admin-panel admin-newsletter-panel">
        <div className="admin-newsletter-panel-heading">
          <div><h3>Campaign history</h3><p>Only confirmed subscribers with newsletter consent are eligible to receive campaigns.</p></div>
        </div>
        {campaigns.length === 0 ? <p className="admin-newsletter-empty">No newsletter drafts or campaigns yet.</p> : (
          <div className="admin-newsletter-campaigns">
            {campaigns.map(campaign => (
              <article className="admin-newsletter-campaign" key={campaign.id}>
                <div className="admin-newsletter-campaign-copy">
                  <strong>{campaign.subject}</strong>
                  <span>{campaign.audience === 'breaking' ? 'BREAKING NEWS ALERTS' : 'NEWSLETTER'} · {campaign.preview_text || 'No preview text'}</span>
                  <small>{new Date(campaign.created_at).toLocaleString()} · {campaign.sent_count || 0}/{campaign.recipient_count || 0} sent</small>
                  {campaign.last_error && <small className="admin-newsletter-error">{campaign.last_error}</small>}
                </div>
                <div className="admin-newsletter-campaign-actions">
                  <span className={`admin-newsletter-status is-${campaign.status}`}>{campaign.status}</span>
                  {campaign.status === 'draft' && <button type="button" className="admin-button admin-primary" onClick={() => sendCampaign(campaign)} disabled={Boolean(sendingId)}>{sendingId === campaign.id ? 'Sending…' : 'Send campaign'}</button>}
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="admin-panel admin-newsletter-panel">
        <div className="admin-newsletter-panel-heading admin-newsletter-subscriber-heading">
          <div><h3>Subscriber directory</h3><p>Private audience records. The directory below shows the latest 1,000 records; totals above are database counts.</p></div>
          <button type="button" className="admin-button admin-light" onClick={() => downloadCsv(visibleSubscribers)} disabled={loading || !visibleSubscribers.length}>Export visible CSV</button>
        </div>
        <label>Search loaded subscribers<input className="admin-input" type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Search email address" /></label>
        <p>{visibleSubscribers.length.toLocaleString()} matching loaded records</p>
        <div className="admin-newsletter-filters" role="group" aria-label="Filter subscribers">
          {['all', 'active', 'pending', 'unsubscribed'].map(value => (
            <button type="button" key={value} className={filter === value ? 'is-active' : ''} onClick={() => setFilter(value)}>{value === 'all' ? 'All' : value[0].toUpperCase() + value.slice(1)}</button>
          ))}
        </div>
        {loading ? <p className="admin-newsletter-empty">Loading subscriber records…</p> : visibleSubscribers.length === 0 ? <p className="admin-newsletter-empty">No subscribers in this view.</p> : (
          <div className="admin-newsletter-table-wrap">
            <table className="admin-newsletter-table">
              <thead><tr><th>Email</th><th>Status</th><th>Newsletter</th><th>Breaking alerts</th><th>Consent date</th></tr></thead>
              <tbody>{visibleSubscribers.map(row => (
                <tr key={row.id}>
                  <td>{row.email}</td>
                  <td><span className={`admin-newsletter-status is-${row.status}`}>{row.status}</span></td>
                  <td>{row.newsletter_consent ? 'Yes' : 'No'}</td>
                  <td>{row.breaking_alerts_consent ? 'Yes' : 'No'}</td>
                  <td>{row.consented_at ? new Date(row.consented_at).toLocaleDateString() : '—'}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </section>

      <aside className="admin-newsletter-setup">
        <strong>Email delivery configuration</strong>
        <p>Before public signup and campaign sending can operate, configure the Resend API key, verified sender address, public website URL and unsubscribe signing secret in Supabase Edge Function secrets. Never add these secrets to VITE_ browser variables.</p>
        <code>RESEND_API_KEY · NEWSLETTER_FROM_EMAIL · NEWSLETTER_PUBLIC_ORIGIN · NEWSLETTER_UNSUBSCRIBE_SECRET</code>
      </aside>
    </div>
  )
}
