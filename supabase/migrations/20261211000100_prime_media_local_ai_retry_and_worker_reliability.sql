-- Prime Media: retry failed local AI jobs through the shared queue.
-- A worker-reported failure consumes an attempt. Jobs are re-queued until the
-- fifth attempt, after which they remain terminally failed for operator review.
-- Device revocation and claim-token ownership checks remain mandatory.
BEGIN;

CREATE OR REPLACE FUNCTION public.prime_media_complete_local_ai_job(
  p_job_id uuid,
  p_claim_token uuid,
  p_worker_id uuid,
  p_status text,
  p_result jsonb DEFAULT NULL,
  p_error text DEFAULT NULL
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_count integer;
BEGIN
  IF p_status NOT IN ('completed', 'failed') THEN
    RAISE EXCEPTION 'Invalid completion status';
  END IF;

  IF p_status = 'completed'
     AND (p_result IS NULL OR pg_catalog.jsonb_typeof(p_result) <> 'object') THEN
    RAISE EXCEPTION 'Completed jobs require a JSON object result';
  END IF;

  -- Lock and re-check the device so a revoked worker cannot complete a job.
  PERFORM 1
    FROM private.local_ai_workers w
   WHERE w.worker_id = p_worker_id
     AND w.active = true
     AND w.revoked_at IS NULL
   FOR UPDATE;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  UPDATE private.local_ai_jobs q
     SET status = CASE
           WHEN p_status = 'failed' AND q.attempts < 5 THEN 'queued'
           ELSE p_status
         END,
         result_payload = CASE WHEN p_status = 'completed' THEN p_result ELSE NULL END,
         error_message = CASE
           WHEN p_status = 'failed' THEN left(coalesce(p_error, 'Worker reported an unspecified processing failure'), 2000)
           ELSE NULL
         END,
         completed_at = CASE
           WHEN p_status = 'failed' AND q.attempts < 5 THEN NULL
           ELSE pg_catalog.now()
         END,
         lease_until = NULL,
         claim_token = NULL,
         worker_id = NULL,
         heartbeat_at = CASE
           WHEN p_status = 'failed' AND q.attempts < 5 THEN NULL
           ELSE pg_catalog.now()
         END
   WHERE q.job_id = p_job_id
     AND q.claim_token = p_claim_token
     AND q.worker_id = p_worker_id
     AND q.status = 'processing';

  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count = 1;
END;
$function$;

REVOKE ALL ON FUNCTION public.prime_media_complete_local_ai_job(uuid, uuid, uuid, text, jsonb, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prime_media_complete_local_ai_job(uuid, uuid, uuid, text, jsonb, text)
  TO service_role;

COMMENT ON FUNCTION public.prime_media_complete_local_ai_job(uuid, uuid, uuid, text, jsonb, text)
  IS 'Completes a claimed local AI job; worker failures requeue while attempts remain, with a maximum of five claims.';

COMMIT;
