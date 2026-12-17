-- PRIME MEDIA DISTRIBUTED LOCAL QWEN INSTALLATION
-- Run once in Supabase SQL Editor. Applies the worker queue migration first,
-- then the Admin/Subadmin login eligibility and device management migration.
-- Review both component migrations before applying to production.

-- Prime Media distributed local AI workers (idempotent extension).
-- Adds per-device credentials, worker-aware leases and a synchronous job-result RPC.
-- Existing legacy claim/complete RPCs and job rows are preserved.

ALTER TABLE private.local_ai_jobs
  ADD COLUMN IF NOT EXISTS worker_id uuid,
  ADD COLUMN IF NOT EXISTS heartbeat_at timestamptz;

CREATE TABLE IF NOT EXISTS private.local_ai_workers (
  worker_id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  worker_name text NOT NULL,
  token_hash text NOT NULL UNIQUE,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  last_seen_at timestamptz,
  revoked_at timestamptz
);

ALTER TABLE private.local_ai_workers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.local_ai_workers FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE private.local_ai_jobs FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE private.local_ai_workers TO service_role;
GRANT SELECT, INSERT, UPDATE ON TABLE private.local_ai_jobs TO service_role;

CREATE OR REPLACE FUNCTION public.prime_media_register_local_ai_worker(
  p_worker_name text,
  p_token_hash text
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE v_worker_id uuid;
BEGIN
  IF length(trim(coalesce(p_worker_name, ''))) < 2 OR length(p_worker_name) > 120 THEN
    RAISE EXCEPTION 'Invalid worker name';
  END IF;
  IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'Invalid worker token hash';
  END IF;
  INSERT INTO private.local_ai_workers(worker_name, token_hash)
  VALUES (trim(p_worker_name), p_token_hash)
  RETURNING worker_id INTO v_worker_id;
  RETURN v_worker_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.prime_media_authenticate_local_ai_worker(
  p_token_hash text
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE v_worker_id uuid;
BEGIN
  UPDATE private.local_ai_workers
     SET last_seen_at = pg_catalog.now()
   WHERE token_hash = p_token_hash
     AND active = true
     AND revoked_at IS NULL
  RETURNING worker_id INTO v_worker_id;
  RETURN v_worker_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.prime_media_claim_local_ai_job(
  p_worker_id uuid,
  p_lease_seconds integer DEFAULT 600
) RETURNS TABLE(job_id uuid, claim_token uuid, model text, request_payload jsonb, attempts integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM private.local_ai_workers w
    WHERE w.worker_id = p_worker_id AND w.active = true AND w.revoked_at IS NULL
  ) THEN
    RAISE EXCEPTION 'Worker is not active';
  END IF;

  UPDATE private.local_ai_jobs q
     SET status = 'failed',
         error_message = coalesce(q.error_message, 'Worker lease expired after maximum attempts'),
         completed_at = pg_catalog.now(),
         lease_until = NULL,
         claim_token = NULL,
         worker_id = NULL
   WHERE q.status = 'processing'
     AND q.lease_until < pg_catalog.now()
     AND q.attempts >= 5;

  RETURN QUERY
  WITH candidate AS (
    SELECT q.job_id
      FROM private.local_ai_jobs q
     WHERE q.attempts < 5
       AND (q.status = 'queued' OR (q.status = 'processing' AND q.lease_until < pg_catalog.now()))
     ORDER BY q.created_at
     LIMIT 1
     FOR UPDATE SKIP LOCKED
  )
  UPDATE private.local_ai_jobs q
     SET status = 'processing',
         claim_token = pg_catalog.gen_random_uuid(),
         claimed_at = pg_catalog.now(),
         lease_until = pg_catalog.now() + pg_catalog.make_interval(secs => greatest(60, least(p_lease_seconds, 600))),
         heartbeat_at = pg_catalog.now(),
         worker_id = p_worker_id,
         attempts = q.attempts + 1
    FROM candidate c
   WHERE q.job_id = c.job_id
  RETURNING q.job_id, q.claim_token, q.model, q.request_payload, q.attempts;
END;
$function$;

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
DECLARE v_count integer;
BEGIN
  UPDATE private.local_ai_jobs
     SET lease_until = pg_catalog.now() + pg_catalog.make_interval(secs => greatest(60, least(p_lease_seconds, 600))),
         heartbeat_at = pg_catalog.now()
   WHERE job_id = p_job_id
     AND claim_token = p_claim_token
     AND worker_id = p_worker_id
     AND status = 'processing';
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count = 1;
END;
$function$;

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
DECLARE v_count integer;
BEGIN
  IF p_status NOT IN ('completed', 'failed') THEN
    RAISE EXCEPTION 'Invalid completion status';
  END IF;
  IF p_status = 'completed' AND (p_result IS NULL OR pg_catalog.jsonb_typeof(p_result) <> 'object') THEN
    RAISE EXCEPTION 'Completed jobs require a JSON object result';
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

CREATE OR REPLACE FUNCTION public.prime_media_enqueue_local_ai_job(
  p_model text,
  p_request_payload jsonb
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE v_job_id uuid;
BEGIN
  IF length(trim(coalesce(p_model, ''))) < 1 OR length(p_model) > 160 THEN
    RAISE EXCEPTION 'Invalid model';
  END IF;
  IF p_request_payload IS NULL OR pg_catalog.jsonb_typeof(p_request_payload) <> 'object' THEN
    RAISE EXCEPTION 'Request payload must be a JSON object';
  END IF;
  INSERT INTO private.local_ai_jobs(job_id, status, model, request_payload, created_at, attempts)
  VALUES (pg_catalog.gen_random_uuid(), 'queued', trim(p_model), p_request_payload, pg_catalog.now(), 0)
  RETURNING job_id INTO v_job_id;
  RETURN v_job_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.prime_media_get_local_ai_job_result(
  p_job_id uuid
) RETURNS TABLE(status text, result_payload jsonb, error_message text)
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT q.status, q.result_payload, q.error_message
    FROM private.local_ai_jobs q
   WHERE q.job_id = p_job_id;
$function$;

-- All new worker RPCs are server-only. The bridge uses the service-role key server-side.
REVOKE ALL ON FUNCTION public.prime_media_register_local_ai_worker(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.prime_media_authenticate_local_ai_worker(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.prime_media_claim_local_ai_job(uuid, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.prime_media_heartbeat_local_ai_job(uuid, uuid, uuid, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.prime_media_complete_local_ai_job(uuid, uuid, uuid, text, jsonb, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.prime_media_enqueue_local_ai_job(text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.prime_media_get_local_ai_job_result(uuid) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.prime_media_register_local_ai_worker(text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.prime_media_authenticate_local_ai_worker(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.prime_media_claim_local_ai_job(uuid, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.prime_media_heartbeat_local_ai_job(uuid, uuid, uuid, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.prime_media_complete_local_ai_job(uuid, uuid, uuid, text, jsonb, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.prime_media_enqueue_local_ai_job(text, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.prime_media_get_local_ai_job_result(uuid) TO service_role;


-- ===== ADMIN / SUBADMIN AUTHENTICATED DEVICE REGISTRATION =====

-- Prime Media: Admin/Subadmin authenticated local AI device management.
-- Additive and idempotent. Existing queue jobs and worker tokens are preserved.

ALTER TABLE private.local_ai_workers
  ADD COLUMN IF NOT EXISTS created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL;

-- Replace bootstrap-only registration with a creator-bound RPC. The Edge Function
-- verifies the user's Supabase JWT and profile role before calling this RPC.
DROP FUNCTION IF EXISTS public.prime_media_register_local_ai_worker(text, text);

CREATE OR REPLACE FUNCTION public.prime_media_register_local_ai_worker(
  p_worker_name text,
  p_token_hash text,
  p_created_by uuid
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE v_worker_id uuid;
BEGIN
  IF p_created_by IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.profiles p
     WHERE p.id = p_created_by
       AND lower(p.role::text) IN ('admin', 'subadmin')
  ) THEN
    RAISE EXCEPTION 'Admin or Subadmin account required' USING ERRCODE = '42501';
  END IF;
  IF length(trim(coalesce(p_worker_name, ''))) < 2 OR length(p_worker_name) > 120 THEN
    RAISE EXCEPTION 'Invalid worker name';
  END IF;
  IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'Invalid worker token hash';
  END IF;
  INSERT INTO private.local_ai_workers(worker_name, token_hash, created_by)
  VALUES (trim(p_worker_name), p_token_hash, p_created_by)
  RETURNING worker_id INTO v_worker_id;
  RETURN v_worker_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.prime_media_list_local_ai_workers()
RETURNS TABLE(
  worker_id uuid, worker_name text, active boolean, created_at timestamptz,
  last_seen_at timestamptz, revoked_at timestamptz, created_by uuid
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT w.worker_id, w.worker_name, w.active, w.created_at,
         w.last_seen_at, w.revoked_at, w.created_by
    FROM private.local_ai_workers w
   ORDER BY w.created_at DESC;
$function$;

CREATE OR REPLACE FUNCTION public.prime_media_revoke_local_ai_worker(p_worker_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE v_count integer;
BEGIN
  UPDATE private.local_ai_workers
     SET active = false, revoked_at = pg_catalog.now()
   WHERE worker_id = p_worker_id AND active = true;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count = 1;
END;
$function$;

REVOKE ALL ON FUNCTION public.prime_media_register_local_ai_worker(text, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.prime_media_list_local_ai_workers() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.prime_media_revoke_local_ai_worker(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prime_media_register_local_ai_worker(text, text, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.prime_media_list_local_ai_workers() TO service_role;
GRANT EXECUTE ON FUNCTION public.prime_media_revoke_local_ai_worker(uuid) TO service_role;
