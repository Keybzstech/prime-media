/** Pure read-only summary: reported counts are not predictions of publication. */
export function summarizeRoutinePublishing({ settings, runs, articles, publicationError, logError, checkedAt, now = Date.now() }) {
  const last = (Array.isArray(runs) ? runs : []).find(run => run.run_type === 'editorial_preparation') || null
  const mode = settings?.publishing_mode
  const enabled = settings?.editorial_auto_enabled === true
  const details = last?.details || {}
  const count = value => value != null && value !== '' && Number.isFinite(Number(value)) ? Math.max(0, Number(value)) : null
  const lastTime = Date.parse(last?.created_at || '')
  const interval = Math.max(2, Number(settings?.editorial_interval_minutes) || 5)
  const stale = Number.isFinite(lastTime) && now - lastTime > (interval * 2 + 3) * 60000
  const available = !publicationError && checkedAt && Array.isArray(articles)
  const completed = available ? articles.filter(item => item.article_status === 'published') : null
  const scheduled = available ? articles.filter(item => item.article_status !== 'published' && item.workflow_status === 'scheduled') : null
  const latest = completed ? [...completed].sort((a,b) => (Date.parse(b.published_at || '')||0) - (Date.parse(a.published_at || '')||0))[0] || null : null
  let status='Loading settings', tone='neutral'
  if (settings) {
    if (!enabled) { status='Paused'; tone='neutral' }
    else if (logError) { status='Run history unavailable'; tone='warning' }
    else if (!last) { status='Waiting for first run'; tone='neutral' }
    else if (stale) { status='Run overdue'; tone='warning' }
    else if (['failed','error'].includes(last.status) || details.config_failure || details.approval_mode_mismatch || count(last.error_count)>0) { status='Attention needed'; tone='error' }
    else if (count(details.publication_scheduled)>0) { status='Publication scheduled'; tone='success' }
    else if (count(details.local_jobs_pending)>0) { status='Writing in background'; tone='success' }
    else if (count(details.research_held)>0) { status='Waiting for sufficient evidence'; tone='neutral' }
    else if (last.status === 'partial') { status='Work in progress'; tone='neutral' }
    else { status='Routine processing'; tone='success' }
  }
  return {mode, enabled, status, tone, last, interval, latest,
    published:completed?.length ?? null, scheduled:scheduled?.length ?? null,
    awaitingReview:available ? articles.filter(item => item.article_status !== 'published' && ['pending_review','changes_requested'].includes(item.workflow_status)).length : null,
    overdue:scheduled?.filter(item=>Number.isFinite(Date.parse(item.scheduled_at)) && now-Date.parse(item.scheduled_at)>120000).length ?? null,
    drafted:count(details.article_drafts_saved ?? last?.drafted), researched:count(details.research_ready),
    researchHeld:count(details.research_held), pending:count(details.local_jobs_pending),
    errors:last ? count(last.error_count) : null, authorized:count(details.publication_scheduled)}
}
