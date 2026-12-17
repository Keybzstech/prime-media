-- Prime Media: align historical image candidate constraints with the
-- provider safety policy and allow retry of articles blocked only by stale,
-- below-threshold pending candidates.
--
-- Additive schema/function repair. It does not alter articles, publish content,
-- attach media, import photographs, or delete/reject candidate records.

BEGIN;

DO $preflight$
BEGIN
  IF to_regclass('public.newsroom_historical_image_candidates') IS NULL THEN
    RAISE EXCEPTION 'Historical image candidate table is missing.';
  END IF;
  IF to_regclass('public.newsroom_historical_image_recovery_attempts') IS NULL THEN
    RAISE EXCEPTION 'Historical image recovery attempts table is missing.';
  END IF;
  IF to_regclass('public.articles') IS NULL THEN
    RAISE EXCEPTION 'Articles table is missing.';
  END IF;
END;
$preflight$;

-- Public-domain metadata may legitimately have no licence URL. The prior
-- provider-safety CHECK already permits this case, but the original column
-- remained NOT NULL and caused valid Public Domain candidates to fail inserts.
ALTER TABLE public.newsroom_historical_image_candidates
  ALTER COLUMN licence_url DROP NOT NULL;

-- Enforce the minimum score only when a candidate is inserted or its score
-- changes. This preserves the ability to review/reject legacy low-score rows:
-- status-only updates must remain possible for historical audit cleanup.
CREATE OR REPLACE FUNCTION public.prime_media_validate_historical_image_candidate_relevance()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $function$
BEGIN
  IF NEW.relevance_score IS NULL OR NEW.relevance_score < 2 THEN
    RAISE EXCEPTION 'Historical image candidate relevance score must be at least 2.'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS newsroom_historical_image_candidate_relevance_guard
  ON public.newsroom_historical_image_candidates;

CREATE TRIGGER newsroom_historical_image_candidate_relevance_guard
  BEFORE INSERT OR UPDATE OF relevance_score
  ON public.newsroom_historical_image_candidates
  FOR EACH ROW
  EXECUTE FUNCTION public.prime_media_validate_historical_image_candidate_relevance();

-- Low-score pending rows created by earlier discovery versions must not block
-- a fresh search forever. They remain preserved for audit/review; only pending
-- candidates meeting the current score threshold block another scheduled run.
CREATE OR REPLACE FUNCTION public.prime_media_claim_historical_image_recovery_batch(
  p_batch_size integer DEFAULT 4,
  p_lease_minutes integer DEFAULT 20
)
RETURNS TABLE (
  attempt_id uuid,
  claim_token uuid,
  article_id uuid,
  title text,
  category text,
  summary text,
  excerpt text,
  tags jsonb,
  published_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_batch_size integer := greatest(1, least(coalesce(p_batch_size, 4), 8));
  v_lease_minutes integer := greatest(5, least(coalesce(p_lease_minutes, 20), 60));
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service role required for scheduled historical image recovery.'
      USING ERRCODE = '42501';
  END IF;

  UPDATE public.newsroom_historical_image_recovery_attempts
  SET status = 'expired',
      claim_token = NULL,
      lease_until = NULL,
      completed_at = now(),
      last_error = coalesce(last_error, 'Scheduled recovery lease expired before completion.')
  WHERE status = 'processing'
    AND lease_until <= now();

  RETURN QUERY
  WITH eligible AS MATERIALIZED (
    SELECT
      a.id,
      a.title,
      a.category,
      a.summary,
      a.excerpt,
      to_jsonb(a.tags) AS article_tags,
      a.published_at
    FROM public.articles a
    LEFT JOIN LATERAL (
      SELECT h.status, h.completed_at
      FROM public.newsroom_historical_image_recovery_attempts h
      WHERE h.article_id = a.id
      ORDER BY h.started_at DESC
      LIMIT 1
    ) latest ON true
    WHERE a.status = 'published'
      AND nullif(btrim(coalesce(a.hero_image, '')), '') IS NULL
      AND nullif(btrim(coalesce(a.featured_image, '')), '') IS NULL
      AND a.hero_image_media_id IS NULL
      AND NOT EXISTS (
        SELECT 1
        FROM public.newsroom_article_media_links l
        WHERE l.article_id = a.id AND l.is_active IS TRUE
      )
      AND NOT EXISTS (
        SELECT 1
        FROM public.newsroom_historical_image_candidates c
        WHERE c.article_id = a.id
          AND c.status = 'pending'
          AND c.relevance_score >= 2
      )
      AND NOT EXISTS (
        SELECT 1
        FROM public.newsroom_historical_image_recovery_attempts active_attempt
        WHERE active_attempt.article_id = a.id
          AND active_attempt.status = 'processing'
      )
      AND (
        latest.status IS NULL
        OR (latest.status IN ('failed', 'expired') AND latest.completed_at <= now() - interval '15 minutes')
        OR (latest.status = 'no_matches' AND latest.completed_at <= now() - interval '24 hours')
        OR (latest.status = 'candidates_found' AND latest.completed_at <= now() - interval '7 days')
      )
    ORDER BY a.published_at ASC NULLS FIRST, a.created_at ASC
    LIMIT v_batch_size
    FOR UPDATE OF a SKIP LOCKED
  ), claimed AS (
    INSERT INTO public.newsroom_historical_image_recovery_attempts AS new_attempt (
      article_id, trigger_source, status, claim_token, lease_until, started_at
    )
    SELECT
      e.id, 'scheduled', 'processing', gen_random_uuid(),
      now() + make_interval(mins => v_lease_minutes), now()
    FROM eligible e
    RETURNING
      new_attempt.attempt_id,
      new_attempt.article_id,
      new_attempt.claim_token
  )
  SELECT
    c.attempt_id,
    c.claim_token,
    e.id,
    e.title,
    e.category,
    e.summary,
    e.excerpt,
    e.article_tags,
    e.published_at
  FROM claimed c
  JOIN eligible e ON e.id = c.article_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.prime_media_claim_historical_image_recovery_batch(integer, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prime_media_claim_historical_image_recovery_batch(integer, integer)
  TO service_role;

COMMENT ON COLUMN public.newsroom_historical_image_candidates.licence_url IS
  'Canonical licence URL when supplied; nullable for verified Public Domain records.';

COMMENT ON FUNCTION public.prime_media_validate_historical_image_candidate_relevance() IS
  'New or rescored historical image candidates must meet the minimum article-relevance score of 2. Existing legacy rows remain reviewable.';

NOTIFY pgrst, 'reload schema';

COMMIT;
