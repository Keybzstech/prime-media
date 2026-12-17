-- Prime Media local AI finalization repair.
-- Revoked workers cannot claim, heartbeat, or complete jobs.
-- In-flight work is returned to the shared queue without charging a retry.
-- Existing administrator AI-provider selections are preserved.
-- Additive forward migration; does not delete data or change publication approvals.

BEGIN;

-- Serialize claims with revocation by locking the worker row for the duration
-- of the claim transaction.
CREATE OR REPLACE FUNCTION public.prime_media_claim_local_ai_job(
  p_worker_id uuid,
  p_lease_seconds integer DEFAULT 600
) RETURNS TABLE(job_id uuid, claim_token uuid, model text, request_payload jsonb, attempts integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  PERFORM 1
    FROM private.local_ai_workers w
   WHERE w.worker_id = p_worker_id
     AND w.active = true
     AND w.revoked_at IS NULL
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Worker is not active';
  END IF;

  UPDATE private.local_ai_jobs q
     SET status = 'failed',
         error_message = coalesce(q.error_message, 'Worker lease expired after maximum attempts'),
         completed_at = pg_catalog.now(),
         lease_until = NULL,
         claim_token = NULL,
         worker_id = NULL,
         heartbeat_at = NULL
   WHERE q.status = 'processing'
     AND q.lease_until < pg_catalog.now()
     AND q.attempts >= 5;

  RETURN QUERY
  WITH candidate AS (
    SELECT q.job_id
      FROM private.local_ai_jobs q
     WHERE q.attempts < 5
       AND (
         q.status = 'queued'
         OR (q.status = 'processing' AND q.lease_until < pg_catalog.now())
       )
     ORDER BY q.created_at
     LIMIT 1
     FOR UPDATE SKIP LOCKED
  )
  UPDATE private.local_ai_jobs q
     SET status = 'processing',
         claim_token = pg_catalog.gen_random_uuid(),
         claimed_at = pg_catalog.now(),
         lease_until = pg_catalog.now() + pg_catalog.make_interval(
           secs => greatest(60, least(p_lease_seconds, 600))
         ),
         heartbeat_at = pg_catalog.now(),
         worker_id = p_worker_id,
         attempts = q.attempts + 1
    FROM candidate c
   WHERE q.job_id = c.job_id
  RETURNING q.job_id, q.claim_token, q.model, q.request_payload, q.attempts;
END;
$function$;

-- Heartbeats are serialized against revocation. Once revocation commits,
-- an old worker token cannot extend a lease.
CREATE OR REPLACE FUNCTION public.prime_media_heartbeat_local_ai_job(
  p_job_id uuid,
  p_claim_token uuid,
  p_worker_id uuid,
  p_lease_seconds integer DEFAULT 600
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_count integer;
BEGIN
  PERFORM 1
    FROM private.local_ai_workers w
   WHERE w.worker_id = p_worker_id
     AND w.active = true
     AND w.revoked_at IS NULL
   FOR UPDATE;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  UPDATE private.local_ai_jobs
     SET lease_until = pg_catalog.now() + pg_catalog.make_interval(
           secs => greatest(60, least(p_lease_seconds, 600))
         ),
         heartbeat_at = pg_catalog.now()
   WHERE job_id = p_job_id
     AND claim_token = p_claim_token
     AND worker_id = p_worker_id
     AND status = 'processing';

  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count = 1;
END;
$function$;

-- A revoked worker cannot submit either successful or failed results.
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

  PERFORM 1
    FROM private.local_ai_workers w
   WHERE w.worker_id = p_worker_id
     AND w.active = true
     AND w.revoked_at IS NULL
   FOR UPDATE;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  UPDATE private.local_ai_jobs
     SET status = p_status,
         result_payload = CASE WHEN p_status = 'completed' THEN p_result ELSE NULL END,
         error_message = CASE WHEN p_status = 'failed' THEN left(p_error, 2000) ELSE NULL END,
         completed_at = pg_catalog.now(),
         lease_until = NULL,
         claim_token = NULL,
         heartbeat_at = pg_catalog.now()
   WHERE job_id = p_job_id
     AND claim_token = p_claim_token
     AND worker_id = p_worker_id
     AND status = 'processing';

  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count = 1;
END;
$function$;

-- Revocation and queue release occur atomically. The claim attempt is refunded
-- because the interruption was administrative, not a model failure.
CREATE OR REPLACE FUNCTION public.prime_media_revoke_local_ai_worker(p_worker_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_count integer;
BEGIN
  PERFORM 1
    FROM private.local_ai_workers w
   WHERE w.worker_id = p_worker_id
     AND w.active = true
   FOR UPDATE;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  UPDATE private.local_ai_workers
     SET active = false,
         revoked_at = pg_catalog.now()
   WHERE worker_id = p_worker_id
     AND active = true;

  GET DIAGNOSTICS v_count = ROW_COUNT;

  IF v_count <> 1 THEN
    RETURN false;
  END IF;

  UPDATE private.local_ai_jobs q
     SET status = 'queued',
         claim_token = NULL,
         lease_until = NULL,
         worker_id = NULL,
         heartbeat_at = NULL,
         completed_at = NULL,
         attempts = greatest(0, q.attempts - 1),
         error_message = 'Worker revoked; unfinished job returned to shared queue'
   WHERE q.worker_id = p_worker_id
     AND q.status = 'processing';

  RETURN true;
END;
$function$;

-- Ensure only the server-side bridge can execute these privileged RPCs.
REVOKE ALL ON FUNCTION public.prime_media_claim_local_ai_job(uuid, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.prime_media_heartbeat_local_ai_job(uuid, uuid, uuid, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.prime_media_complete_local_ai_job(uuid, uuid, uuid, text, jsonb, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.prime_media_revoke_local_ai_worker(uuid) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.prime_media_claim_local_ai_job(uuid, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.prime_media_heartbeat_local_ai_job(uuid, uuid, uuid, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.prime_media_complete_local_ai_job(uuid, uuid, uuid, text, jsonb, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.prime_media_revoke_local_ai_worker(uuid) TO service_role;

-- Fill only genuinely unset values. Explicit administrator choices are retained.
UPDATE public.newsroom_automation_settings
   SET ai_primary_provider = 'ollama'
 WHERE ai_primary_provider IS NULL
    OR pg_catalog.btrim(ai_primary_provider) = '';

UPDATE public.newsroom_automation_settings
   SET ai_primary_model = 'qwen2.5:3b'
 WHERE ai_primary_model IS NULL
    OR pg_catalog.btrim(ai_primary_model) = '';

UPDATE public.newsroom_automation_settings
   SET ai_fallback_enabled = true
 WHERE ai_fallback_enabled IS NULL;

UPDATE public.newsroom_automation_settings
   SET ai_fallback_order = '["openai","gemini"]'::jsonb
 WHERE ai_fallback_order IS NULL;

COMMIT;
