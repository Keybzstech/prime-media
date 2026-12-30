/**
 * Classify a scheduled newsroom run using the work completed and outstanding
 * operational outcomes. A queued local-AI job, held item or retry is never
 * reported as a clean success merely because no HTTP error was raised.
 */
export function calculateAutomationRunStatus(report = {}, { configFailure = false } = {}) {
  const count = key => Math.max(0, Number(report?.[key]) || 0)
  const errors = Array.isArray(report?.errors) ? report.errors.length : count('error_count')

  const madeProgress = [
    'drafted',
    'briefings_saved',
    'article_drafts_saved',
    'editorial_work_created',
    'publication_scheduled',
    'research_ready',
    'photo_discovery_leads',
    'photo_discovery_imported'
  ].some(key => count(key) > 0)

  if (configFailure) return madeProgress ? 'partial' : 'failed'
  if (errors > 0) return madeProgress ? 'partial' : 'failed'

  const needsFollowUp = [
    'held',
    'retried',
    'local_jobs_pending',
    'photo_discovery_errors',
    'photo_discovery_deferred',
    'photo_discovery_import_errors',
    'research_held',
    'run_budget_deferred',
    'publication_held',
    'publication_awaiting_readiness',
    'approval_mode_mismatch'
  ].some(key => count(key) > 0)

  return needsFollowUp ? 'partial' : 'success'
}

