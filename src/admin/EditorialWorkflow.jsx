import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '../supabaseClient'
import { resolvePublicByline } from '../lib/publicIdentity.mjs'
import PrimeClaimReview from './PrimeClaimReview'
import PrimeImportedReview from './PrimeImportedReviewPanel.mjs'

// The Prime Media — Phase 15D
// Article workflow stays on the existing, permission-checked Supabase RPCs.
// This component never writes directly to publication status fields.
const ACTIONS = {
  draft: [['submit', 'Submit for Review']],
  changes_requested: [['submit', 'Resubmit for Review'], ['cancel', 'Cancel Review']],
  pending_review: [['approve', 'Approve Version'], ['changes', 'Request Changes'], ['cancel', 'Cancel Review']],
  approved: [['changes', 'Request Changes'], ['publish', 'Publish Now'], ['cancel', 'Cancel Review']],
  scheduled: [['changes', 'Request Changes'], ['cancel', 'Cancel Schedule']]
}

const STATUS_LABELS = {
  draft: 'Draft', pending_review: 'Pending review', changes_requested: 'Changes requested',
  approved: 'Approved', scheduled: 'Scheduled', published: 'Published'
}

const labelStatus = status => STATUS_LABELS[status] || String(status || 'Unknown').replaceAll('_', ' ')
const formatDate = value => {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString()
}

function plainText(html) {
  return String(html || '').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]*>/g, ' ').replace(/&(?:nbsp|amp|lt|gt|quot|#\d+|#x[0-9a-f]+);/gi, ' ')
    .replace(/\s+/g, ' ').trim()
}

function advisoryChecks(article) {
  if (!article) return []
  const body = plainText(article.body)
  const summary = String(article.summary || article.excerpt || '').trim()
  const title = String(article.title || '').trim()
  const checks = [
    { name: 'Headline', ok: title.length >= 12, detail: 'A descriptive headline of at least 12 characters' },
    { name: 'Body length', ok: body ? body.split(/\s+/u).length >= 180 : false, detail: 'At least 180 meaningful words; longer stories should add verified context, not padding' },
    { name: 'Complete article', ok: Boolean(body) && !/\[(?:lead|main body|write|insert|verify|add source|what happens next)[^\]]*\]/i.test(body) && !/SOURCE MATERIAL — FOR VERIFICATION|FINAL HANDOFF:/i.test(body), detail: 'Replace all editorial placeholders with complete, edited copy' },
    { name: 'Summary', ok: summary.length >= 40, detail: 'A useful summary of at least 40 characters' },
    { name: 'Category', ok: Boolean(String(article.category || '').trim()), detail: 'Select the appropriate category' },
    { name: 'URL slug', ok: Boolean(String(article.slug || '').trim()), detail: 'Set a readable article URL slug' },
    { name: 'Featured image', ok: Boolean(String(article.hero_image || article.featured_image || '').trim()), detail: 'Select a relevant featured image before publication' },
    { name: 'SEO description', ok: String(article.seo_description || '').trim().length >= 70, detail: 'Write a factual and unique SEO description (70+ characters)' }
  ]
  return checks
}

const panel = { border: '1px solid #e2e8f0', borderRadius: 12, padding: 16, background: '#fff' }
const inputStyle = { width: '100%', padding: '10px 12px', border: '1px solid #cbd5e1', borderRadius: 8 }

export default function EditorialWorkflow({ isAdmin = false, onEditDraft }) {
  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(false)
  const [busyId, setBusyId] = useState(null)
  const [message, setMessage] = useState('')
  const [messageType, setMessageType] = useState('info')
  const [notes, setNotes] = useState({})
  const [times, setTimes] = useState({})
  const [detailsId, setDetailsId] = useState(null)
  const [detailsArticle, setDetailsArticle] = useState(null)
  const [detailsLoading, setDetailsLoading] = useState(false)
  const [detailsError, setDetailsError] = useState('')
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')

  const report = (text, type = 'info') => { setMessage(text); setMessageType(type) }

  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      const { data, error } = await supabase.rpc('newsroom_editorial_queue')
      if (error) throw error
      if (!Array.isArray(data)) throw new Error('Unexpected editorial queue response.')
      setItems(data)
    } catch (error) {
      report(error.message || 'Could not load editorial queue.', 'error')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { refresh() }, [refresh])

  const expandDetails = async item => {
    if (detailsId === item.id) { setDetailsId(null); setDetailsArticle(null); return }
    setDetailsId(item.id)
    setDetailsArticle(null)
    setDetailsError('')
    setDetailsLoading(true)
    try {
      const { data, error } = await supabase.from('articles')
        .select('id,title,slug,summary,excerpt,body,category,seo_description,hero_image,featured_image,status,published_at')
        .eq('id', item.id).maybeSingle()
      if (error) throw error
      if (!data) throw new Error('Article details are unavailable to this account.')
      setDetailsArticle(data)
    } catch (error) {
      setDetailsError(error.message || 'Could not load article details.')
    } finally {
      setDetailsLoading(false)
    }
  }

  async function unpublish(item) {
    if (!isAdmin || item.article_status !== 'published' || busyId !== null) return
    if (!window.confirm(`Unpublish “${item.title}” and return it to draft?`)) return
    setBusyId(item.id)
    report('')
    try {
      const { data, error } = await supabase.rpc('newsroom_unpublish_article', {
        p_article_id: String(item.id)
      })
      if (error) throw error
      if (data?.ok !== true) throw new Error('Supabase did not confirm the change.')
      await refresh()
      setDetailsId(null)
      report('Article unpublished. It has returned to draft for further editing.', 'success')
    } catch (error) {
      report(error.message || 'Unpublishing failed.', 'error')
    } finally {
      setBusyId(null)
    }
  }

  async function act(item, action) {
    if (busyId !== null || loading) return
    if (action === 'approve' && !window.confirm(`Approve the current version of “${item.title}”? Any subsequent content edits will require another review.`)) return
    if (['publish', 'cancel'].includes(action) &&
      !window.confirm(`${action === 'publish' ? 'Publish' : 'Cancel the review or schedule for'} “${item.title}”?`)) return

    const note = String(notes[item.id] || '').trim()
    if (action === 'changes' && note.length < 10) {
      report('Please explain the requested changes in at least 10 characters.', 'error')
      return
    }

    let scheduledAt = null
    if (action === 'schedule') {
      const raw = times[item.id]
      const date = raw ? new Date(raw) : null
      if (!date || !Number.isFinite(date.getTime()) || date.getTime() <= Date.now()) {
        report('Choose a valid future publication date and time in your local timezone.', 'error')
        return
      }
      if (!window.confirm(`Schedule “${item.title}” for ${date.toLocaleString()}?`)) return
      scheduledAt = date.toISOString()
    }

    setBusyId(item.id)
    report('')
    try {
      const { data, error } = await supabase.rpc('newsroom_editorial_manage', {
        p_article_id: String(item.id), p_action: action, p_note: note || null, p_schedule_at: scheduledAt
      })
      if (error) throw error
      if (data?.ok !== true) throw new Error('Supabase did not confirm the editorial action.')
      await refresh()
      setDetailsId(null)
      if (action === 'schedule') {
        report(`Article scheduled for ${formatDate(scheduledAt)}. Server-side scheduled publishing must be configured and verified separately.`, 'success')
      } else if (action === 'approve') {
        report('Current article version approved. Changes to the article require a new review.', 'success')
      } else if (action === 'publish') {
        report('Article published successfully through the editorial RPC.', 'success')
      } else {
        report(`Editorial action completed: ${action.replaceAll('_', ' ')}.`, 'success')
      }
    } catch (error) {
      report(`Action blocked or failed: ${error.message || 'Unknown error'}. Check editorial permission, review status, content readiness and approval version.`, 'error')
    } finally {
      setBusyId(null)
    }
  }

  async function editArticleContent(item) {
    if (!item || item.article_status === 'published') return
    const status = item.workflow_status || 'draft'
    setBusyId(item.id)
    report('')
    try {
      if (status !== 'draft') {
        const { data, error } = await supabase.rpc('newsroom_editorial_manage', {
          p_article_id: String(item.id),
          p_action: 'cancel',
          p_note: 'Editorial team opened the article for direct content editing.',
          p_schedule_at: null
        })
        if (error) throw error
        if (data?.ok !== true) throw new Error('Could not return the article to draft editing.')
      }
      await refresh()
      setDetailsId(null)
      setDetailsArticle(null)
      report('Article returned to the draft workspace. Edit the content directly, save the revision, then resubmit it for review.', 'success')
      onEditDraft?.(item.id)
    } catch (error) {
      report(`Could not open direct editing: ${error?.message || 'Unknown error'}`, 'error')
    } finally {
      setBusyId(null)
    }
  }

  const counts = useMemo(() => {
    const result = { all: items.length, draft: 0, pending_review: 0, changes_requested: 0, approved: 0, scheduled: 0, published: 0 }
    items.forEach(item => {
      const status = item.article_status === 'published' ? 'published' : (item.workflow_status || 'draft')
      result[status] = (result[status] || 0) + 1
    })
    return result
  }, [items])

  const filteredItems = useMemo(() => items.filter(item => {
    const status = item.article_status === 'published' ? 'published' : (item.workflow_status || 'draft')
    const matchStatus = statusFilter === 'all' || status === statusFilter
    const q = query.trim().toLowerCase()
    return matchStatus && (!q || [item.title, item.category, item.author_name]
      .some(value => String(value || '').toLowerCase().includes(q)))
  }), [items, statusFilter, query])

  return (
    <section className="admin-panel" style={{ padding: 24 }}>
      <div className="admin-panel-heading" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 16 }}>
        <div>
          <h3>Editorial Review &amp; Publishing</h3>
          <p>Review article versions, request corrections, schedule publication and publish through the secure editorial workflow.</p>
        </div>
        <button type="button" className="admin-button" disabled={loading || busyId !== null} onClick={() => { report(''); refresh() }}>
          {loading ? 'Refreshing…' : '↻ Refresh'}
        </button>
      </div>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 14 }}>
        {['draft', 'pending_review', 'changes_requested', 'approved', 'scheduled', 'published'].map(status => (
          <button key={status} type="button" className="admin-button" aria-pressed={statusFilter === status}
            onClick={() => setStatusFilter(current => current === status ? 'all' : status)}
            style={{ background: statusFilter === status ? '#e0e7ff' : undefined }}>
            {labelStatus(status)} ({counts[status] || 0})
          </button>
        ))}
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 16 }}>
        <input type="search" aria-label="Search editorial articles" placeholder="Search headline, category or author"
          value={query} onChange={event => setQuery(event.target.value)}
          style={{ ...inputStyle, flex: '1 1 230px', minWidth: 0 }} />
        <select aria-label="Filter editorial status" value={statusFilter} onChange={event => setStatusFilter(event.target.value)} style={{ ...inputStyle, width: 'auto' }}>
          <option value="all">All statuses ({counts.all})</option>
          {['draft', 'pending_review', 'changes_requested', 'approved', 'scheduled', 'published'].map(status => (
            <option value={status} key={status}>{labelStatus(status)}</option>
          ))}
        </select>
      </div>

      {message && <p role={messageType === 'error' ? 'alert' : 'status'}
        style={{ padding: 12, marginTop: 12, borderRadius: 8, background: '#f1f5f9', color: messageType === 'error' ? '#991b1b' : '#334155' }}>
        {message}
      </p>}
      <p style={{ fontSize: 13, color: '#64748b', marginTop: 12 }}>
        Readiness details are advisory. Final permissions, verification, approval fingerprints and publication rules are enforced by Supabase.
        Scheduling records a date; automatic execution also requires a separately configured background scheduler.
      </p>
      {!loading && filteredItems.length === 0 && <p>No matching articles in the editorial queue.</p>}

      <div style={{ display: 'grid', gap: 14, marginTop: 18 }}>
        {filteredItems.map(item => {
          const workflowStatus = item.workflow_status || 'draft'
          const displayStatus = item.article_status === 'published' ? 'published' : workflowStatus
          const unpublished = item.article_status === 'draft'
          const available = unpublished ? ACTIONS[workflowStatus] || [] : []
          const scheduledDue = workflowStatus === 'scheduled' && item.scheduled_at && new Date(item.scheduled_at).getTime() <= Date.now()
          const showDetails = detailsId === item.id
          const checks = showDetails ? advisoryChecks(detailsArticle) : []
          const missing = checks.filter(check => !check.ok)
          return (
            <article key={item.id} style={panel}>
              <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
                <div>
                  <strong>{item.title || 'Untitled article'}</strong>
                  <p style={{ margin: '6px 0', color: '#475569', fontSize: 13 }}>
                    {item.category || 'Uncategorised'} · {item.author_name || resolvePublicByline(import.meta.env.VITE_PUBLIC_BYLINE)}
                  </p>
                </div>
                <span style={{ alignSelf: 'start', fontSize: 12, fontWeight: 700, background: '#f1f5f9', padding: '6px 10px', borderRadius: 18 }}>
                  {labelStatus(displayStatus)}
                </span>
              </div>
              {item.scheduled_at && displayStatus === 'scheduled' &&
                <p style={{ fontSize: 13, marginTop: 8 }}><strong>Scheduled:</strong> {formatDate(item.scheduled_at)}{scheduledDue ? ' · Due for publication' : ''}</p>}
              {item.review_note && <p style={{ fontSize: 13, overflowWrap: 'anywhere' }}><strong>Review note:</strong> {item.review_note}</p>}

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
                <button type="button" className="admin-button" onClick={() => expandDetails(item)} disabled={busyId !== null} aria-expanded={showDetails}>
                  {showDetails ? 'Hide article details' : 'Check article readiness'}
                </button>
                {isAdmin && item.article_status === 'published' &&
                  <button type="button" className="admin-button" disabled={busyId !== null} onClick={() => unpublish(item)}>Unpublish</button>}
              </div>

              {showDetails && (
                <div style={{ marginTop: 14, padding: 14, border: '1px solid #cbd5e1', borderRadius: 9, background: '#f8fafc' }}>
                  <p style={{ fontSize: 13 }}><strong>Article ID:</strong> {item.id}</p>
                  <p style={{ fontSize: 13 }}><strong>Article:</strong> {item.article_status} · <strong>Workflow:</strong> {labelStatus(workflowStatus)}</p>
                  <p style={{ fontSize: 13 }}><strong>Created:</strong> {formatDate(item.created_at)} · <strong>Submitted:</strong> {formatDate(item.submitted_at)}</p>
                  <p style={{ fontSize: 13 }}><strong>Reviewed:</strong> {formatDate(item.reviewed_at)} · <strong>Published:</strong> {formatDate(item.published_at)}</p>
                  <p style={{ fontSize: 13 }}><strong>Scheduled:</strong> {formatDate(item.scheduled_at)}</p>
                  {detailsLoading && <p role="status">Loading article content checks…</p>}
                  {detailsError && <p role="alert" style={{ color: '#991b1b' }}>{detailsError}</p>}
                  {!detailsLoading && detailsArticle && (
                    <>
                      {isAdmin && <PrimeClaimReview key={item.id} articleId={item.id} />}
                      {isAdmin && unpublished && <PrimeImportedReview key={item.id} articleId={item.id} disabled={busyId !== null} />}
                      {unpublished && onEditDraft && <div style={{display:'grid',gap:8}}><button type="button" className="admin-button admin-primary" disabled={busyId !== null} onClick={()=>editArticleContent(item)}>Edit article directly</button><p>Editors can revise the headline, summary, article body, category and media in the article editor. A content revision returns the story to draft and requires a fresh review before publication.</p><div style={{display:'flex',gap:8,flexWrap:'wrap'}}><button type="button" className="admin-button" onClick={async()=>{try{await navigator.clipboard.writeText(plainText(detailsArticle.body));report('Draft text copied. Review returned edits before saving.','success')}catch(e){report('Could not copy draft: '+e.message,'error')}}}>Copy draft text</button><a href="https://quillbot.com/" target="_blank" rel="noopener noreferrer">Open QuillBot</a><a href="https://stealthwriter.io/" target="_blank" rel="noopener noreferrer">Open StealthWriter</a></div></div>}
                      <p><strong>Basic content checks:</strong> {checks.length - missing.length}/{checks.length} passed</p>
                      <div style={{ display: 'grid', gap: 5 }}>
                        {checks.map(check => (
                          <div key={check.name} style={{ fontSize: 13 }}>
                            <span style={{ color: check.ok ? '#166534' : '#991b1b' }}>{check.ok ? '✓' : '!'}</span>{' '}
                            <strong>{check.name}:</strong> {check.detail}
                          </div>
                        ))}
                      </div>
                      <p style={{ fontSize: 12, color: '#475569', marginBottom: 0 }}>
                        This is a quick content checklist, not verification of sourcing, originality, image licensing, actual SEO quality or the server-side approval fingerprint.
                        Edit incomplete content in Admin Dashboard → Articles, then resubmit for review.
                      </p>
                    </>
                  )}
                </div>
              )}

              {unpublished && available.length > 0 && (
                <div style={{ marginTop: 14, display: 'grid', gap: 12 }}>
                  <label style={{ fontSize: 13 }}>
                    Editorial note {workflowStatus === 'pending_review' ? '(include verification details for approval)' : '(required when requesting changes)'}
                    <textarea rows={2} maxLength={3000} value={notes[item.id] || ''}
                      onChange={event => setNotes(previous => ({ ...previous, [item.id]: event.target.value }))}
                      style={{ ...inputStyle, marginTop: 6 }} />
                  </label>
                  {workflowStatus === 'approved' && (
                    <label style={{ fontSize: 13 }}>
                      Publication date and time (your device's local timezone)
                      <input type="datetime-local" value={times[item.id] || ''} onChange={event => setTimes(previous => ({ ...previous, [item.id]: event.target.value }))}
                        style={{ ...inputStyle, marginTop: 6 }} />
                      <small style={{ display: 'block', color: '#64748b', marginTop: 5 }}>
                        Saved as an absolute timestamp. Confirm your local timezone before scheduling.
                      </small>
                    </label>
                  )}
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                    {available.map(([action, label]) => (
                      <button key={action} type="button" className="admin-button" disabled={busyId !== null || loading} onClick={() => act(item, action)}>
                        {busyId === item.id ? 'Processing…' : label}
                      </button>
                    ))}
                    {workflowStatus === 'approved' &&
                      <button type="button" className="admin-button" disabled={busyId !== null || loading} onClick={() => act(item, 'schedule')}>Schedule Publication</button>}
                    {scheduledDue &&
                      <button type="button" className="admin-button" disabled={busyId !== null || loading} onClick={() => act(item, 'publish')}>Publish Due Article</button>}
                  </div>
                </div>
              )}
            </article>
          )
        })}
      </div>
    </section>
  )
}
