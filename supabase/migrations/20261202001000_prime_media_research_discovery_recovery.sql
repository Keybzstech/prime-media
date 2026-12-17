BEGIN;

-- 1. Verify migration dependencies.
DO $preflight$
BEGIN
    IF to_regclass('public.newsroom_ingestion_queue') IS NULL
       OR to_regclass('public.newsroom_news_sources') IS NULL
       OR to_regclass('public.newsroom_research_evidence_archive') IS NULL THEN
        RAISE EXCEPTION
            'Recovery stopped: required tables are missing. Apply migration 020009 first.';
    END IF;
END
$preflight$;

-- 2. Serialize recovery against concurrent queue changes.
LOCK TABLE public.newsroom_ingestion_queue
    IN SHARE ROW EXCLUSIVE MODE;

LOCK TABLE public.newsroom_research_evidence_archive
    IN SHARE ROW EXCLUSIVE MODE;

-- 3. Extend the existing archive. Do not create a competing table.
ALTER TABLE public.newsroom_research_evidence_archive
    ADD COLUMN IF NOT EXISTS rewritten_draft text;

-- 4. Ensure retry scheduling support exists.
ALTER TABLE public.newsroom_ingestion_queue
    ADD COLUMN IF NOT EXISTS research_next_attempt_at timestamptz;

ALTER TABLE public.newsroom_ingestion_queue
    ADD COLUMN IF NOT EXISTS research_editorial_attempts
    integer NOT NULL DEFAULT 0;

COMMENT ON COLUMN
    public.newsroom_research_evidence_archive.rewritten_draft IS
    'Original rewritten draft preserved before research recovery.';

-- 5. Archive eligible evidence and original drafts.
-- Existing archive entries from migration 020009 remain untouched.
INSERT INTO public.newsroom_research_evidence_archive (
    queue_id,
    source_id,
    prior_research_status,
    research_evidence,
    rewritten_draft,
    archive_reason
)
SELECT
    q.id,
    q.source_id,
    q.research_status,
    q.research_evidence,
    q.rewritten_draft,
    'Preserved before approved-RSS research recovery.'
FROM public.newsroom_ingestion_queue q
JOIN public.newsroom_news_sources s
    ON s.id = q.source_id
WHERE q.review_status = 'pending'
  AND q.research_status = 'held'
  AND q.research_evidence IS NOT NULL
  AND q.rewritten_draft IS NOT NULL
  AND q.published_article_id IS NULL
  AND s.enabled IS TRUE
  AND s.usage_permission = 'approved'
  AND s.source_type = 'rss'
  AND NOT EXISTS (
      SELECT 1
      FROM public.newsroom_research_evidence_archive a
      WHERE a.queue_id = q.id
        AND a.research_evidence = q.research_evidence
        AND a.rewritten_draft = q.rewritten_draft
  );

-- 6. Verify every eligible record has a matching archive.
DO $verification$
DECLARE
    v_eligible integer;
    v_archived integer;
BEGIN
    SELECT COUNT(*)::integer
    INTO v_eligible
    FROM public.newsroom_ingestion_queue q
    JOIN public.newsroom_news_sources s
        ON s.id = q.source_id
    WHERE q.review_status = 'pending'
      AND q.research_status = 'held'
      AND q.research_evidence IS NOT NULL
      AND q.rewritten_draft IS NOT NULL
      AND q.published_article_id IS NULL
      AND s.enabled IS TRUE
      AND s.usage_permission = 'approved'
      AND s.source_type = 'rss';

    SELECT COUNT(*)::integer
    INTO v_archived
    FROM public.newsroom_ingestion_queue q
    JOIN public.newsroom_news_sources s
        ON s.id = q.source_id
    WHERE q.review_status = 'pending'
      AND q.research_status = 'held'
      AND q.research_evidence IS NOT NULL
      AND q.rewritten_draft IS NOT NULL
      AND q.published_article_id IS NULL
      AND s.enabled IS TRUE
      AND s.usage_permission = 'approved'
      AND s.source_type = 'rss'
      AND EXISTS (
          SELECT 1
          FROM public.newsroom_research_evidence_archive a
          WHERE a.queue_id = q.id
            AND a.research_evidence = q.research_evidence
            AND a.rewritten_draft = q.rewritten_draft
      );

    IF v_eligible <> v_archived THEN
        RAISE EXCEPTION
            'Archive verification failed. Eligible: %, Archived: %',
            v_eligible, v_archived;
    END IF;

    RAISE NOTICE
        'Research evidence and draft preservation verified: % records.',
        v_archived;
END
$verification$;

-- 7. Reset only records with verified archive entries.
UPDATE public.newsroom_ingestion_queue q
SET
    research_status = 'pending',
    research_evidence = NULL,
    research_attempted_at = NULL,
    research_next_attempt_at = NULL,
    research_editorial_done = false,
    research_editorial_due_at = NULL,
    research_editorial_error = NULL,
    research_editorial_attempts = 0,
    updated_at = now()
FROM public.newsroom_news_sources s
WHERE s.id = q.source_id
  AND q.review_status = 'pending'
  AND q.research_status = 'held'
  AND q.research_evidence IS NOT NULL
  AND q.rewritten_draft IS NOT NULL
  AND q.published_article_id IS NULL
  AND s.enabled IS TRUE
  AND s.usage_permission = 'approved'
  AND s.source_type = 'rss'
  AND EXISTS (
      SELECT 1
      FROM public.newsroom_research_evidence_archive a
      WHERE a.queue_id = q.id
        AND a.research_evidence = q.research_evidence
        AND a.rewritten_draft = q.rewritten_draft
  );

NOTIFY pgrst, 'reload schema';

COMMIT;