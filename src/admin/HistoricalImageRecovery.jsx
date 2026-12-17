import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '../supabaseClient'
import PrimeImageDiscovery from './PrimeImageDiscovery.jsx'
import {
  discoverHistoricalImageCandidates,
  publicHttps
} from './PrimeImageDiscovery.mjs'
import { historicalDiscoveryStatus } from './historicalImageOutcome.mjs'

const PAGE_SIZE = 20
const CANDIDATE_TABLE = 'newsroom_historical_image_candidates'
const RUN_TABLE = 'newsroom_historical_image_recovery_runs'
const ATTEMPT_TABLE = 'newsroom_historical_image_recovery_attempts'
const EMPTY_CANDIDATES = []

function dateLabel(value) {
  if (!value) return 'Publication date unavailable'
  const date = new Date(value)
  return Number.isNaN(date.getTime())
    ? 'Publication date unavailable'
    : date.toLocaleDateString()
}

function candidateRecord(articleId, candidate, query) {
  const relevanceScore = Number(candidate.score) || 0
  if (relevanceScore < 2) {
    throw new Error('Photograph failed the minimum article-relevance threshold.')
  }

  const imageUrl = publicHttps(candidate.url)
  const sourcePage = publicHttps(candidate.page)
  if (!imageUrl || !sourcePage) {
    throw new Error('Photograph is missing a valid HTTPS image or source-page URL.')
  }

  return {
    article_id: articleId,
    provider: candidate.provider,
    provider_id: String(candidate.id),
    title: String(candidate.title || 'Untitled photograph').slice(0, 500),
    description: String(candidate.description || '').slice(0, 2000) || null,
    image_url: imageUrl,
    thumbnail_url: publicHttps(candidate.thumb) || null,
    source_page: sourcePage,
    creator: String(candidate.author || '').slice(0, 600) || null,
    licence: String(candidate.licence || '').slice(0, 120),
    licence_url: publicHttps(candidate.licenceUrl) || null,
    width: Number(candidate.width) || null,
    height: Number(candidate.height) || null,
    relevance_score: relevanceScore,
    query_text: String(query || '').slice(0, 500)
  }
}

async function runWithConcurrency(items, concurrency, worker) {
  let cursor = 0
  const workers = Array.from(
    { length: Math.min(concurrency, items.length) },
    async () => {
      while (cursor < items.length) {
        const index = cursor
        cursor += 1
        await worker(items[index], index)
      }
    }
  )
  await Promise.all(workers)
}

// Fetch the complete recovery set in bounded PostgREST pages. The review
// cards remain paginated, while the bulk discovery action covers every row.
async function fetchAllMissingArticles() {
  const rows = []
  const chunkSize = 500

  for (let from = 0; ; from += chunkSize) {
    const { data, error } = await supabase
      .from('v_newsroom_articles_missing_featured_image')
      .select('*')
      .order('published_at', { ascending: false, nullsFirst: false })
      .order('id')
      .range(from, from + chunkSize - 1)

    if (error) throw error

    const page = data || []
    rows.push(...page)
    if (page.length < chunkSize) break
  }

  return rows
}

async function fetchAllRecoveryRuns() {
  const rows = []
  const chunkSize = 500

  for (let from = 0; ; from += chunkSize) {
    const { data, error } = await supabase
      .from(RUN_TABLE)
      .select('article_id,status,candidate_count,last_error,attempted_at')
      .order('attempted_at', { ascending: false, nullsFirst: false })
      .order('article_id')
      .range(from, from + chunkSize - 1)

    if (error) throw error

    const page = data || []
    rows.push(...page)
    if (page.length < chunkSize) break
  }

  return rows
}

async function fetchReadyArticleIds() {
  const ids = new Set()
  for (let from = 0; ; from += 500) {
    const { data, error } = await supabase.from(CANDIDATE_TABLE)
      .select('article_id').eq('status', 'pending').gte('relevance_score', 2)
      .order('id').range(from, from + 499)
    if (error) throw error
    for (const row of data || []) ids.add(String(row.article_id))
    if ((data || []).length < 500) break
  }
  return ids
}

export default function HistoricalImageRecovery() {
  const [articles, setArticles] = useState([])
  const [totalMissing, setTotalMissing] = useState(0)
  const [readyOnly, setReadyOnly] = useState(false)
  const [readyCount, setReadyCount] = useState(0)
  const [offset, setOffset] = useState(0)
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [batchBusy, setBatchBusy] = useState(false)
  const [retryExisting, setRetryExisting] = useState(false)
  const [search, setSearch] = useState('')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [candidateByArticle, setCandidateByArticle] = useState({})
  const [runByArticle, setRunByArticle] = useState({})
  const [attemptsByArticle, setAttemptsByArticle] = useState({})
  const [schedulerHeartbeat, setSchedulerHeartbeat] = useState(null)
  const [progress, setProgress] = useState({
    completed: 0,
    total: 0,
    found: 0,
    noMatches: 0,
    failed: 0
  })

  const load = useCallback(async (reset = true, mode = readyOnly) => {
    if (reset) setLoading(true)
    else setLoadingMore(true)

    setError('')
    try {
      const { data: allowed, error: permissionError } =
        await supabase.rpc('prime_media_can_manage_images')

      if (permissionError) throw permissionError
      if (allowed !== true) {
        throw new Error('Your newsroom account does not have permission to recover historical images.')
      }

      const pageOffset = reset ? 0 : offset
      const [allMissing, readyIds] = await Promise.all([fetchAllMissingArticles(), fetchReadyArticleIds()])
      const ready = allMissing.filter(article => readyIds.has(String(article.id)))
      const list = mode ? ready : allMissing
      const page = list.slice(pageOffset, pageOffset + PAGE_SIZE)
      const count = allMissing.length
      setReadyCount(ready.length)
      const ids = page.map(article => article.id)
      let candidateRows = []
      let runRows = []
      let attemptRows = []

      if (ids.length) {
        const [candidateResult, runResult, attemptResult] = await Promise.all([
          supabase
            .from(CANDIDATE_TABLE)
            .select('*')
            .in('article_id', ids)
            .eq('status', 'pending')
            .gte('relevance_score', 2)
            .order('relevance_score', { ascending: false }),
          supabase
            .from(RUN_TABLE)
            .select('*')
            .in('article_id', ids),
          supabase
            .from(ATTEMPT_TABLE)
            .select('attempt_id,article_id,trigger_source,status,candidate_count,last_error,started_at,completed_at')
            .in('article_id', ids)
            .order('started_at', { ascending: false })
            .limit(100)
        ])

        if (candidateResult.error) throw candidateResult.error
        if (runResult.error) throw runResult.error
        if (attemptResult.error) throw attemptResult.error
        candidateRows = candidateResult.data || []
        runRows = runResult.data || []
        attemptRows = attemptResult.data || []
      }

      const { data: heartbeat, error: heartbeatError } = await supabase
        .from('newsroom_scheduler_heartbeat')
        .select('last_triggered_at,last_request_id,last_updated_at')
        .eq('scheduler_name', 'historical_image_recovery')
        .maybeSingle()
      setSchedulerHeartbeat(heartbeatError ? { unavailable: true } : heartbeat)

      const grouped = {}
      for (const row of candidateRows) {
        const key = String(row.article_id)
        if (!grouped[key]) grouped[key] = []
        grouped[key].push(row)
      }

      const runs = Object.fromEntries(
        runRows.map(row => [String(row.article_id), row])
      )
      const attempts = {}
      for (const row of attemptRows) {
        const key = String(row.article_id)
        if (!attempts[key]) attempts[key] = []
        if (attempts[key].length < 5) attempts[key].push(row)
      }

      setArticles(previous => reset ? page : [...previous, ...page])
      setCandidateByArticle(previous => reset
        ? grouped
        : { ...previous, ...grouped })
      setRunByArticle(previous => reset
        ? runs
        : { ...previous, ...runs })
      setAttemptsByArticle(previous => reset
        ? attempts
        : { ...previous, ...attempts })
      setTotalMissing(Number(count || 0))
      setOffset(pageOffset + PAGE_SIZE)
      setHasMore(pageOffset + PAGE_SIZE < list.length)
      setMessage('Bulk discovery searches Wikimedia Commons and Openverse, stores eligible candidates for review, and never attaches an image automatically.')
    } catch (loadError) {
      setError(loadError?.message || 'Historical image recovery could not load.')
    } finally {
      setLoading(false)
      setLoadingMore(false)
    }
  }, [offset, readyOnly])

  useEffect(() => {
    load(true)
    // The first page is loaded once when the administrator opens this workspace.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const visibleArticles = useMemo(() => {
    const query = search.trim().toLocaleLowerCase()
    if (!query) return articles
    return articles.filter(article => [
      article.title,
      article.category,
      article.slug,
      ...(Array.isArray(article.tags) ? article.tags : [])
    ].some(value => String(value || '').toLocaleLowerCase().includes(query)))
  }, [articles, search])

  const pageCandidateCount = useMemo(
    () => articles.reduce((total, article) =>
      total + (candidateByArticle[String(article.id)] || []).length, 0),
    [articles, candidateByArticle]
  )

  async function discoverPage() {
    if (batchBusy || loading || loadingMore) return

    setBatchBusy(true)
    setError('')
    setProgress({
      completed: 0,
      total: totalMissing,
      found: 0,
      noMatches: 0,
      failed: 0
    })
    setMessage('Loading the complete historical recovery list and previous discovery outcomes…')

    let foundTotal = 0
    let noMatchTotal = 0
    let failedTotal = 0

    try {
      // One user action processes the full missing-image view. The visible
      // review list stays paginated to keep the dashboard responsive.
      const [allArticles, previousRuns] = await Promise.all([
        fetchAllMissingArticles(),
        fetchAllRecoveryRuns()
      ])

      const runMap = Object.fromEntries(
        previousRuns.map(row => [String(row.article_id), row])
      )
      setRunByArticle(previous => ({ ...previous, ...runMap }))
      setTotalMissing(allArticles.length)

      // Resume failed work by default. Existing candidate/no-match outcomes
      // are skipped unless the operator explicitly enables retry.
      const targets = allArticles.filter(article => {
        if (retryExisting) return true
        const previous = runMap[String(article.id)]
        return !previous || previous.status === 'failed'
      })

      if (!targets.length) {
        setProgress({
          completed: 0,
          total: 0,
          found: 0,
          noMatches: 0,
          failed: 0
        })
        setMessage(
          'All missing articles already have saved discovery outcomes. Enable retry to search the full outstanding set again.'
        )
        return
      }

      setProgress({
        completed: 0,
        total: targets.length,
        found: 0,
        noMatches: 0,
        failed: 0
      })
      setMessage(
        `Discovering images across ${targets.length} of ${allArticles.length} missing published articles. Results are saved as each article completes.`
      )

      const { data: auth, error: authError } = await supabase.auth.getUser()
      if (authError || !auth?.user) {
        throw new Error('Your newsroom session has expired. Sign in again.')
      }

      let persistenceFailures = 0
      await runWithConcurrency(targets, 1, async article => {
        const articleId = String(article.id)
        const startedAt = new Date().toISOString()

        try {
          const discovery = await discoverHistoricalImageCandidates(article)
          const records = discovery.candidates
            .filter(candidate => candidate.usable && Number(candidate.score) >= 2)
            .map(candidate => candidateRecord(
              article.id,
              candidate,
              discovery.queries.join(' | ')
            ))
            .filter(record => record.image_url && record.source_page)

          let saved = []
          if (records.length) {
            const { data, error: saveError } = await supabase
              .from(CANDIDATE_TABLE)
              .upsert(records, {
                onConflict: 'article_id,provider,provider_id'
              })
              .select('*')

            if (saveError) throw saveError
            saved = data || []
            const pendingSaved = saved.filter(row => row.status === 'pending' && Number(row.relevance_score) >= 2)
            foundTotal += pendingSaved.length

            setCandidateByArticle(previous => {
              const existing = previous[articleId] || []
              const merged = new Map(existing.map(row => [
                `${row.provider}:${row.provider_id}`, row
              ]))
              for (const row of saved) {
                if (row.status === 'pending' && Number(row.relevance_score) >= 2) {
                  merged.set(`${row.provider}:${row.provider_id}`, row)
                }
              }
              return { ...previous, [articleId]: [...merged.values()] }
            })
          }

          const { count, error: countError } = await supabase.from(CANDIDATE_TABLE)
            .select('id', { count: 'exact', head: true })
            .eq('article_id', article.id).eq('status', 'pending').gte('relevance_score', 2)
          if (countError) throw countError
          const pendingCount = count || 0
          const runStatus = historicalDiscoveryStatus(discovery, pendingCount)

          if (runStatus === 'no_matches') noMatchTotal += 1
          if (runStatus === 'failed') failedTotal += 1

          const runRecord = {
            article_id: article.id,
            query_text: discovery.queries.join(' | ').slice(0, 500),
            status: runStatus,
            candidate_count: pendingCount,
            last_error: discovery.providerErrors.join(' | ').slice(0, 1000) || null,
            attempted_by: auth.user.id,
            attempted_at: startedAt
          }
          const completedAt = new Date().toISOString()
          const attemptRecord = {
            article_id: article.id,
            trigger_source: 'manual',
            status: runStatus,
            query_text: runRecord.query_text,
            candidate_count: pendingCount,
            last_error: runRecord.last_error,
            attempted_by: auth.user.id,
            started_at: startedAt,
            completed_at: completedAt
          }
          try {
            const { data: savedAttempt, error: attemptSaveError } = await supabase
              .from(ATTEMPT_TABLE)
              .insert(attemptRecord)
              .select('attempt_id,article_id,trigger_source,status,candidate_count,last_error,started_at,completed_at')
              .single()
            if (attemptSaveError) persistenceFailures += 1
            else {
              setAttemptsByArticle(previous => ({
                ...previous,
                [articleId]: [savedAttempt, ...(previous[articleId] || [])].slice(0, 5)
              }))
            }
          } catch {
            persistenceFailures += 1
          }

          try {
            const { error: runError } = await supabase
              .from(RUN_TABLE)
              .upsert(runRecord, { onConflict: 'article_id' })
            if (runError) persistenceFailures += 1
          } catch {
            persistenceFailures += 1
          }

          setRunByArticle(previous => ({
            ...previous,
            [articleId]: runRecord
          }))
        } catch (articleError) {
          failedTotal += 1
          const failureMessage = String(articleError?.message || 'Discovery failed').slice(0, 1000)
          const completedAt = new Date().toISOString()
          const runRecord = {
            article_id: article.id,
            query_text: '',
            status: 'failed',
            candidate_count: 0,
            last_error: failureMessage,
            attempted_by: auth.user.id,
            attempted_at: startedAt
          }

          try {
            const { data: savedAttempt, error: attemptSaveError } = await supabase
              .from(ATTEMPT_TABLE)
              .insert({
                article_id: article.id,
                trigger_source: 'manual',
                status: 'failed',
                query_text: '',
                candidate_count: 0,
                last_error: failureMessage,
                attempted_by: auth.user.id,
                started_at: startedAt,
                completed_at: completedAt
              })
              .select('attempt_id,article_id,trigger_source,status,candidate_count,last_error,started_at,completed_at')
              .single()
            if (attemptSaveError) persistenceFailures += 1
            else {
              setAttemptsByArticle(previous => ({
                ...previous,
                [articleId]: [savedAttempt, ...(previous[articleId] || [])].slice(0, 5)
              }))
            }
          } catch {
            persistenceFailures += 1
          }

          try {
            const { error: runError } = await supabase
              .from(RUN_TABLE)
              .upsert(runRecord, { onConflict: 'article_id' })
            if (runError) persistenceFailures += 1
          } catch {
            persistenceFailures += 1
          }

          setRunByArticle(previous => ({
            ...previous,
            [articleId]: runRecord
          }))
        } finally {
          setProgress(previous => ({
            ...previous,
            completed: previous.completed + 1,
            found: foundTotal,
            noMatches: noMatchTotal,
            failed: failedTotal
          }))
        }
      })

      await load(true)
      setMessage(
        `Bulk discovery finished across ${targets.length} article(s): ${foundTotal} eligible candidate(s) saved, ` +
        `${noMatchTotal} article(s) had no eligible matches, and ${failedTotal} article(s) need a retry. ` +
        'Candidates are saved for editorial review; nothing has been attached or published.' +
        (persistenceFailures ? ` ${persistenceFailures} status/history write(s) need reconciliation; refresh and inspect the attempt history.` : '')
      )
    } catch (discoveryError) {
      setError(discoveryError?.message || 'Bulk historical image discovery failed.')
    } finally {
      setBatchBusy(false)
    }
  }

  async function attachVerifiedImage(article, photo) {
    const mediaId = String(photo?.hero_image_media_id || '')
    if (!mediaId) throw new Error('The selected image has no verified media-library ID.')

    const { data, error: attachError } = await supabase.rpc(
      'prime_media_attach_historical_article_image',
      {
        p_article_id: article.id,
        p_media_id: mediaId
      }
    )

    if (attachError) throw attachError
    if (data === false || data?.ok === false) throw new Error(data?.error || "The database declined the historical image attachment.")

    let reconciliationWarning = ''
    const { data: authData, error: attachAuthError } = await supabase.auth.getUser()
    const reviewerId = !attachAuthError ? authData?.user?.id || null : null
    const attachedAt = new Date().toISOString()

    if (photo?.candidate_record_id && reviewerId) {
      try {
        const { error: candidateUpdateError } = await supabase
          .from(CANDIDATE_TABLE)
          .update({
            status: 'imported',
            reviewed_by: reviewerId,
            reviewed_at: attachedAt
          })
          .eq('id', photo.candidate_record_id)
          .eq('article_id', article.id)
          .eq('status', 'pending')

        if (candidateUpdateError) {
          reconciliationWarning += ` Candidate review status needs reconciliation: ${candidateUpdateError.message}`
        }
      } catch (candidateUpdateError) {
        reconciliationWarning += ` Candidate review status needs reconciliation: ${candidateUpdateError?.message || 'network error'}`
      }
    } else if (photo?.candidate_record_id) {
      reconciliationWarning += ' The image was attached, but its candidate review identity could not be confirmed.'
    }

    try {
      const { error: runUpdateError } = await supabase
        .from(RUN_TABLE)
        .upsert({
          article_id: article.id,
          status: 'attached',
          candidate_count: 0,
          last_error: null,
          attempted_by: reviewerId,
          attempted_at: attachedAt
        }, { onConflict: 'article_id' })
      if (runUpdateError) {
        reconciliationWarning += ` Latest recovery summary needs reconciliation: ${runUpdateError.message}`
      }
    } catch (runUpdateError) {
      reconciliationWarning += ` Latest recovery summary needs reconciliation: ${runUpdateError?.message || 'network error'}`
    }

    if (reviewerId) {
      try {
        const { data: attachedAttempt, error: attachedAttemptError } = await supabase
          .from(ATTEMPT_TABLE)
          .insert({
            article_id: article.id,
            trigger_source: 'manual',
            status: 'attached',
            query_text: 'Verified media attachment',
            candidate_count: 0,
            last_error: null,
            attempted_by: reviewerId,
            started_at: attachedAt,
            completed_at: attachedAt
          })
          .select('attempt_id,article_id,trigger_source,status,candidate_count,last_error,started_at,completed_at')
          .single()
        if (attachedAttemptError) {
          reconciliationWarning += ` Attachment history needs reconciliation: ${attachedAttemptError.message}`
        } else {
          setAttemptsByArticle(previous => ({
            ...previous,
            [String(article.id)]: [attachedAttempt, ...(previous[String(article.id)] || [])].slice(0, 5)
          }))
        }
      } catch (attachedAttemptError) {
        reconciliationWarning += ` Attachment history needs reconciliation: ${attachedAttemptError?.message || 'network error'}`
      }
    } else {
      reconciliationWarning += ' Attachment succeeded, but the user session could not be read to record its history.'
    }

    setArticles(previous => previous.filter(row => row.id !== article.id))
    setCandidateByArticle(previous => {
      const next = { ...previous }
      delete next[String(article.id)]
      return next
    })
    setRunByArticle(previous => {
      const next = { ...previous }
      delete next[String(article.id)]
      return next
    })
    await load(true)
    setMessage(`Verified image attached to “${article.title}”. The published article, content hash and approval history were not edited.${reconciliationWarning}`)
    return data
  }

  return (
    <section className="admin-content">
      <div className="admin-section-heading admin-page-heading">
        <div>
          <p className="admin-eyebrow">HISTORICAL MEDIA RECOVERY</p>
          <h2>Published articles missing images</h2>
          <p>
            Recover photographs for previously published stories without changing
            their article text, publication status, timestamps, content hashes or approval records.
          </p>
        </div>
        <button
          type="button"
          className="admin-button admin-light"
          disabled={loading || loadingMore || batchBusy}
          onClick={() => {
            setOffset(0)
            load(true)
          }}
        >
          Refresh list
        </button>
      </div>

      <section className="admin-panel" style={{ marginBottom: 14 }}>
        <strong>Scheduled image discovery</strong>
        <p className="admin-muted" style={{ marginBottom: 0 }}>
          {schedulerHeartbeat?.last_triggered_at
            ? `Last scheduler trigger enqueued: ${new Date(schedulerHeartbeat.last_triggered_at).toLocaleString()}. This is an enqueue timestamp, not proof that the Edge Function completed successfully.`
            : schedulerHeartbeat?.unavailable
              ? 'Scheduler heartbeat could not be read. Check the database migration and image-management permissions.'
              : 'No scheduled recovery trigger has been recorded yet. Deploy the recovery worker and install its dedicated cron job to enable automatic discovery.'}
        </p>
      </section>

      <section className="admin-panel">
        <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between' }}>
          <div>
            <strong style={{ fontSize: 28 }}>{totalMissing}</strong>
            <div className="admin-muted">Published articles still needing a verified image</div>
          </div>
          <button type="button" className="admin-button admin-light"
            disabled={loading || loadingMore || batchBusy}
            onClick={() => { const next = !readyOnly; setReadyOnly(next); load(true, next) }}>
            {readyOnly ? 'Show all missing images' : `Review saved candidates (${readyCount} articles)`}
          </button>
          <input
            className="admin-search"
            value={search}
            onChange={event => setSearch(event.target.value)}
            placeholder="Search headline, category or tag…"
            aria-label="Search articles needing images"
          />
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginTop: 14 }}>
          <button
            type="button"
            className="admin-button admin-primary"
            disabled={batchBusy || loading || loadingMore || visibleArticles.length === 0}
            onClick={discoverPage}
          >
            {batchBusy ? `Discovering ${progress.completed}/${progress.total}…` : `${retryExisting ? 'Retry discovery across' : 'Discover images across'} all ${totalMissing} missing articles`}
          </button>
          <label className="admin-muted" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <input
              type="checkbox"
              checked={retryExisting}
              disabled={batchBusy}
              onChange={event => setRetryExisting(event.target.checked)}
            />
            Retry articles with previous discovery outcomes
          </label>
          <span className="admin-muted">
            {pageCandidateCount} saved candidate(s) on this page
          </span>
        </div>

        {batchBusy && (
          <div style={{ marginTop: 12, padding: 12, border: '1px solid #93c5fd', borderRadius: 8 }}>
            <strong>Batch discovery progress</strong>
            <div style={{ height: 8, background: '#e2e8f0', borderRadius: 99, overflow: 'hidden', margin: '8px 0' }}>
              <div style={{
                width: `${progress.total ? (progress.completed / progress.total) * 100 : 0}%`,
                height: '100%',
                background: '#2563eb',
                transition: 'width 180ms ease'
              }} />
            </div>
            <p className="admin-muted">
              {progress.completed} of {progress.total} completed · {progress.found} candidates · {progress.noMatches} no matches · {progress.failed} failed
            </p>
          </div>
        )}

        <p className="admin-muted">
          The bulk action processes the complete missing-image list, not just the 20 articles currently displayed. It searches Wikimedia Commons and Openverse, saves eligible candidates and per-article outcomes as work completes, and resumes failed articles. Previously searched articles can be re-run using the retry option. Search results are never attached automatically: an editor must confirm the person, place or event, and the secure importer rechecks rights before media can be marked verified.
        </p>

        {message && <p role="status" className="admin-muted">{message}</p>}
        {error && <p role="alert" style={{ color: '#b91c1c' }}>{error}</p>}

        {loading && <p>Loading published articles…</p>}

        {!loading && visibleArticles.length === 0 && !error && (
          <p>No articles on this page match the search. Refresh the list or load another page.</p>
        )}

        <div style={{ display: 'grid', gap: 14 }}>
          {visibleArticles.map(article => {
            const id = String(article.id)
            const candidates = candidateByArticle[id] || EMPTY_CANDIDATES
            const run = runByArticle[id]
            return (
              <article
                key={article.id}
                style={{ border: '1px solid #dbe2ea', borderRadius: 10, padding: 14 }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                  <strong>{article.title}</strong>
                  <span className="admin-muted">
                    {article.category || 'News'} · {dateLabel(article.published_at)}
                  </span>
                </div>
                {article.summary && (
                  <p className="admin-muted" style={{ marginBottom: 8 }}>
                    {String(article.summary).slice(0, 260)}
                  </p>
                )}
                {run && (
                  <p className="admin-muted" style={{ fontSize: 12 }}>
                    Latest discovery: {run.status.replaceAll('_', ' ')} · {run.candidate_count || 0} pending candidate(s) · {run.attempted_at ? new Date(run.attempted_at).toLocaleString() : 'not dated'}
                    {run.last_error ? ` · ${run.last_error}` : ''}
                  </p>
                )}
                {(attemptsByArticle[id] || []).length > 0 && (
                  <div className="admin-muted" style={{ fontSize: 12, marginBottom: 8 }}>
                    <strong>Recent attempt history</strong>
                    {(attemptsByArticle[id] || []).slice(0, 3).map(attempt => (
                      <div key={attempt.attempt_id}>
                        {attempt.status.replaceAll('_', ' ')} · {attempt.trigger_source} · {attempt.candidate_count || 0} candidate(s) · {attempt.started_at ? new Date(attempt.started_at).toLocaleString() : 'date unavailable'}
                        {attempt.last_error ? ` · ${attempt.last_error}` : ''}
                      </div>
                    ))}
                  </div>
                )}
                <PrimeImageDiscovery
                  key={article.id}
                  item={article}
                  recoveryMode
                  initialCandidates={candidates}
                  disabled={loading || loadingMore || batchBusy}
                  onSave={async () => undefined}
                  onSelectMedia={attachVerifiedImage}
                />
              </article>
            )
          })}
        </div>

        {hasMore && (
          <div style={{ display: 'flex', justifyContent: 'center', marginTop: 18 }}>
            <button
              type="button"
              className="admin-button admin-primary"
              disabled={loading || loadingMore || batchBusy}
              onClick={() => load(false)}
            >
              {loadingMore ? 'Loading…' : 'Load next 20 articles'}
            </button>
          </div>
        )}
      </section>
    </section>
  )
}
