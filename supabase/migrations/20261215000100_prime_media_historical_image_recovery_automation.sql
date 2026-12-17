-- Prime Media: scheduled historical image discovery with durable attempt history.
-- Search candidates remain private and unverified. This migration never attaches
-- an image, updates a published article, or changes publication approvals.

BEGIN;

DO $preflight$
BEGIN
  IF to_regclass('public.articles') IS NULL
     OR to_regclass('public.newsroom_historical_image_candidates') IS NULL
     OR to_regclass('public.newsroom_historical_image_recovery_runs') IS NULL
     OR to_regclass('public.newsroom_article_media_links') IS NULL
     OR to_regclass('public.newsroom_scheduler_heartbeat') IS NULL THEN
    RAISE EXCEPTION 'Historical image automation preflight failed: required Prime Media recovery tables are missing.';
  END IF;

  IF to_regprocedure('public.prime_media_can_manage_images()') IS NULL THEN
    RAISE EXCEPTION 'Historical image automation requires prime_media_can_manage_images().';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'news-images') THEN
    RAISE EXCEPTION 'The existing news-images bucket is missing. No storage configuration will be changed.';
  END IF;
END;
$preflight$;

-- Commons may correctly report Public domain without a LicenseUrl. The secure
-- importer independently re-fetches provider metadata and verifies the exact
-- licence before an image can enter newsroom_verified_media.
ALTER TABLE public.newsroom_historical_image_candidates
  ALTER COLUMN licence_url DROP NOT NULL;

ALTER TABLE public.newsroom_historical_image_candidates
  DROP CONSTRAINT IF EXISTS newsroom_historical_image_candidates_licence_url_check;

ALTER TABLE public.newsroom_historical_image_candidates
  ADD CONSTRAINT newsroom_historical_image_candidates_licence_url_check
  CHECK (
    licence_url IS NULL
    OR licence_url ~ '^https://creativecommons\.org/'
  );

-- Keep the existing per-article summary table for current dashboard state.
-- This append-only table records every individual manual and scheduled attempt.
CREATE TABLE IF NOT EXISTS public.newsroom_historical_image_recovery_attempts (
  attempt_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  article_id uuid NOT NULL REFERENCES public.articles(id) ON DELETE CASCADE,
  trigger_source text NOT NULL DEFAULT 'manual'
    CHECK (trigger_source IN ('manual', 'scheduled')),
  status text NOT NULL
    CHECK (status IN ('processing', 'candidates_found', 'no_matches', 'failed', 'expired', 'attached')),
  query_text text,
  candidate_count integer NOT NULL DEFAULT 0 CHECK (candidate_count >= 0),
  last_error text,
  attempted_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  claim_token uuid,
  lease_until timestamptz,
  started_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  CONSTRAINT newsroom_historical_image_attempt_lease_check CHECK (
    (status = 'processing' AND claim_token IS NOT NULL AND lease_until IS NOT NULL AND completed_at IS NULL)
    OR
    (status <> 'processing' AND claim_token IS NULL AND lease_until IS NULL AND completed_at IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS newsroom_historical_image_attempts_article_started_idx
  ON public.newsroom_historical_image_recovery_attempts(article_id, started_at DESC);

CREATE INDEX IF NOT EXISTS newsroom_historical_image_attempts_status_lease_idx
  ON public.newsroom_historical_image_recovery_attempts(status, lease_until)
  WHERE status = 'processing';

CREATE UNIQUE INDEX IF NOT EXISTS newsroom_historical_image_attempts_one_active_article_idx
  ON public.newsroom_historical_image_recovery_attempts(article_id)
  WHERE status = 'processing';

ALTER TABLE public.newsroom_historical_image_recovery_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.newsroom_historical_image_recovery_attempts FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.newsroom_historical_image_recovery_attempts TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.newsroom_historical_image_recovery_attempts TO service_role;

DROP POLICY IF EXISTS prime_historical_attempts_select
  ON public.newsroom_historical_image_recovery_attempts;
DROP POLICY IF EXISTS prime_historical_attempts_insert
  ON public.newsroom_historical_image_recovery_attempts;

CREATE POLICY prime_historical_attempts_select
  ON public.newsroom_historical_image_recovery_attempts
  FOR SELECT TO authenticated
  USING (public.prime_media_can_manage_images());

-- Browser users may append completed manual outcomes only. They cannot create
-- scheduled/processing claims, alter prior attempts, or delete audit history.
CREATE POLICY prime_historical_attempts_insert
  ON public.newsroom_historical_image_recovery_attempts
  FOR INSERT TO authenticated
  WITH CHECK (
    public.prime_media_can_manage_images()
    AND attempted_by = auth.uid()
    AND trigger_source = 'manual'
    AND status IN ('candidates_found', 'no_matches', 'failed', 'attached')
    AND claim_token IS NULL
    AND lease_until IS NULL
    AND completed_at IS NOT NULL
  );

GRANT SELECT, INSERT, UPDATE ON public.newsroom_historical_image_candidates TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.newsroom_historical_image_recovery_runs TO service_role;

-- The existing heartbeat table originally allowed only RSS and editorial jobs.
-- Extend it for this independent scheduler without changing either existing row.
ALTER TABLE public.newsroom_scheduler_heartbeat
  DROP CONSTRAINT IF EXISTS newsroom_scheduler_heartbeat_scheduler_name_check;

ALTER TABLE public.newsroom_scheduler_heartbeat
  ADD CONSTRAINT newsroom_scheduler_heartbeat_scheduler_name_check
  CHECK (scheduler_name IN ('rss_fetch', 'editorial_preparation', 'historical_image_recovery'));

DROP POLICY IF EXISTS "image managers read historical recovery heartbeat"
  ON public.newsroom_scheduler_heartbeat;

CREATE POLICY "image managers read historical recovery heartbeat"
  ON public.newsroom_scheduler_heartbeat
  FOR SELECT TO authenticated
  USING (public.prime_media_can_manage_images());

-- Backfill the latest one-row-per-article summary into the new attempt ledger.
-- This is idempotent and does not alter the original recovery summary.
INSERT INTO public.newsroom_historical_image_recovery_attempts (
  article_id,
  trigger_source,
  status,
  query_text,
  candidate_count,
  last_error,
  attempted_by,
  started_at,
  completed_at
)
SELECT
  r.article_id,
  'manual',
  CASE
    WHEN r.status = 'pending' THEN 'failed'
    -- Earlier recovery runs could incorrectly record provider outages as
    -- no_matches. Any legacy no_matches row with an error is operationally
    -- incomplete and must be retryable, not held for the 24-hour no-match delay.
    WHEN r.status = 'no_matches'
      AND nullif(btrim(coalesce(r.last_error, '')), '') IS NOT NULL THEN 'failed'
    WHEN r.status = 'attached' AND EXISTS (
      SELECT 1
      FROM public.newsroom_article_media_links l
      WHERE l.article_id = r.article_id AND l.is_active IS TRUE
    ) THEN 'attached'
    WHEN r.status = 'attached' THEN 'failed'
    ELSE r.status
  END,
  r.query_text,
  r.candidate_count,
  CASE
    WHEN r.status = 'pending' THEN coalesce(r.last_error, 'Recovered an unfinished legacy attempt during history migration.')
    WHEN r.status = 'attached' AND NOT EXISTS (
      SELECT 1
      FROM public.newsroom_article_media_links l
      WHERE l.article_id = r.article_id AND l.is_active IS TRUE
    ) THEN coalesce(r.last_error, 'Legacy summary said attached but no active media link exists; eligible for retry.')
    ELSE r.last_error
  END,
  r.attempted_by,
  r.attempted_at,
  r.attempted_at
FROM public.newsroom_historical_image_recovery_runs r
WHERE NOT EXISTS (
  SELECT 1
  FROM public.newsroom_historical_image_recovery_attempts existing_attempt
  WHERE existing_attempt.article_id = r.article_id
    AND existing_attempt.trigger_source = 'manual'
    AND existing_attempt.started_at = r.attempted_at
);

-- Claim a small, bounded batch. Expired leases are first made retryable.
-- Articles with pending candidates are intentionally left for human review.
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
        WHERE c.article_id = a.id AND c.status = 'pending'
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

-- Complete only the currently claimed attempt. A stale worker cannot overwrite
-- a newer attempt because both the attempt ID and claim token must match.
CREATE OR REPLACE FUNCTION public.prime_media_finish_historical_image_recovery_attempt(
  p_attempt_id uuid,
  p_claim_token uuid,
  p_status text,
  p_query_text text,
  p_candidate_count integer,
  p_error text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_article_id uuid;
  v_attempt public.newsroom_historical_image_recovery_attempts%ROWTYPE;
  v_count integer := greatest(0, least(coalesce(p_candidate_count, 0), 100));
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service role required to finish scheduled historical image recovery.'
      USING ERRCODE = '42501';
  END IF;

  IF p_status IS NULL OR p_status NOT IN ('candidates_found', 'no_matches', 'failed') THEN
    RAISE EXCEPTION 'Invalid terminal historical recovery status.';
  END IF;

  UPDATE public.newsroom_historical_image_recovery_attempts h
  SET status = p_status,
      query_text = left(coalesce(p_query_text, ''), 500),
      candidate_count = v_count,
      last_error = left(nullif(btrim(coalesce(p_error, '')), ''), 1000),
      claim_token = NULL,
      lease_until = NULL,
      completed_at = now()
  WHERE h.attempt_id = p_attempt_id
    AND h.claim_token = p_claim_token
    AND h.status = 'processing'
    AND h.lease_until > now()
  RETURNING h.article_id INTO v_article_id;

  IF v_article_id IS NULL THEN
    RAISE EXCEPTION 'Historical recovery claim is missing, expired or already completed.';
  END IF;

  SELECT * INTO v_attempt
  FROM public.newsroom_historical_image_recovery_attempts
  WHERE attempt_id = p_attempt_id;

  INSERT INTO public.newsroom_historical_image_recovery_runs (
    article_id, query_text, status, candidate_count, last_error, attempted_by, attempted_at
  ) VALUES (
    v_article_id,
    v_attempt.query_text,
    p_status,
    v_count,
    v_attempt.last_error,
    NULL,
    v_attempt.started_at
  )
  ON CONFLICT (article_id) DO UPDATE
    SET query_text = EXCLUDED.query_text,
        status = EXCLUDED.status,
        candidate_count = EXCLUDED.candidate_count,
        last_error = EXCLUDED.last_error,
        attempted_by = NULL,
        attempted_at = EXCLUDED.attempted_at;

  RETURN jsonb_build_object(
    'ok', true,
    'attempt_id', p_attempt_id,
    'article_id', v_article_id,
    'status', p_status,
    'candidate_count', v_count,
    'completed_at', v_attempt.completed_at
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.prime_media_finish_historical_image_recovery_attempt(uuid, uuid, text, text, integer, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prime_media_finish_historical_image_recovery_attempt(uuid, uuid, text, text, integer, text)
  TO service_role;

COMMENT ON TABLE public.newsroom_historical_image_recovery_attempts IS
  'Append-only history of manual and scheduled historical image discovery attempts. Candidate discovery is not rights verification or image attachment.';
COMMENT ON FUNCTION public.prime_media_claim_historical_image_recovery_batch(integer, integer) IS
  'Service-role-only bounded claim function for scheduled discovery. Never attaches images or updates published article content.';
COMMENT ON FUNCTION public.prime_media_finish_historical_image_recovery_attempt(uuid, uuid, text, text, integer, text) IS
  'Service-role-only completion function that records a durable attempt and updates the per-article latest-status summary.';

NOTIFY pgrst, 'reload schema';

COMMIT;
