-- Prime Media: preserve and requeue eligible held research records after the
-- approved-RSS discovery resolver is deployed. No permissions are changed.
BEGIN;

DO $preflight$
BEGIN
  IF to_regclass('public.newsroom_research_evidence_archive') IS NULL
     OR to_regclass('public.newsroom_ingestion_queue') IS NULL
     OR to_regclass('public.newsroom_news_sources') IS NULL THEN
    RAISE EXCEPTION 'Research recovery preflight failed: required tables are missing.';
  END IF;
END
$preflight$;

ALTER TABLE public.newsroom_ingestion_queue
  ADD COLUMN IF NOT EXISTS research_next_attempt_at timestamptz;

INSERT INTO public.newsroom_research_evidence_archive (
  queue_id, source_id, prior_research_status, research_evidence, archive_reason
)
SELECT
  q.id,
  q.source_id,
  q.research_status,
  q.research_evidence,
  'Preserved before retrying held research with the approved-RSS metadata-to-feed resolver.'
FROM public.newsroom_ingestion_queue q
WHERE q.review_status = 'pending'
  AND q.research_status = 'held'
  AND q.research_evidence IS NOT NULL
  AND q.rewritten_draft IS NOT NULL
  AND q.published_article_id IS NULL
  AND EXISTS (
    SELECT 1 FROM public.newsroom_news_sources s
    WHERE s.id = q.source_id AND s.enabled IS TRUE AND s.usage_permission = 'approved'
      AND s.source_type = 'rss'
  )
  AND NOT EXISTS (
    SELECT 1 FROM public.newsroom_research_evidence_archive a
    WHERE a.queue_id = q.id AND a.research_evidence = q.research_evidence
  );

UPDATE public.newsroom_ingestion_queue q
SET research_status = 'pending',
    research_evidence = NULL,
    research_attempted_at = NULL,
    research_next_attempt_at = NULL,
    research_editorial_done = false,
    research_editorial_due_at = NULL,
    research_editorial_error = NULL,
    research_editorial_attempts = 0,
    updated_at = now()
WHERE q.review_status = 'pending'
  AND q.research_status = 'held'
  AND q.rewritten_draft IS NOT NULL
  AND q.published_article_id IS NULL
  AND EXISTS (
    SELECT 1 FROM public.newsroom_news_sources s
    WHERE s.id = q.source_id AND s.enabled IS TRUE AND s.usage_permission = 'approved'
      AND s.source_type = 'rss'
  );

NOTIFY pgrst, 'reload schema';
COMMIT;
