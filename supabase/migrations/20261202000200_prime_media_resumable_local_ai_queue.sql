-- Preserve existing devices, jobs, article permissions and publication safeguards.
BEGIN;
ALTER TABLE private.local_ai_jobs ADD COLUMN IF NOT EXISTS request_key text,
  ADD COLUMN IF NOT EXISTS failure_observed_at timestamptz;
CREATE INDEX IF NOT EXISTS local_ai_jobs_request_key_idx ON private.local_ai_jobs(request_key, created_at DESC) WHERE request_key IS NOT NULL;
CREATE OR REPLACE FUNCTION public.prime_media_enqueue_or_reuse_local_ai_job(p_request_key text, p_model text, p_request_payload jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $function$
DECLARE v_job private.local_ai_jobs%ROWTYPE;
  v_id uuid;
BEGIN
  IF p_request_key IS NULL OR length(p_request_key) NOT BETWEEN 10 AND 200 THEN RAISE EXCEPTION 'Invalid request key'; END IF;
  IF p_model IS NULL OR length(trim(p_model)) NOT BETWEEN 1 AND 160 THEN RAISE EXCEPTION 'Invalid model'; END IF;
  IF p_request_payload IS NULL OR pg_catalog.jsonb_typeof(p_request_payload) <> 'object' THEN RAISE EXCEPTION 'Invalid request payload'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_request_key, 0));
  SELECT q.* INTO v_job FROM private.local_ai_jobs q WHERE q.request_key = p_request_key AND q.model = trim(p_model) AND q.request_payload = p_request_payload ORDER BY q.created_at DESC, q.job_id DESC LIMIT 1;
  IF FOUND THEN
    IF v_job.status IN ('queued', 'processing') THEN RETURN v_job.job_id; END IF;
    IF v_job.status = 'completed' AND v_job.completed_at > pg_catalog.now() - interval '24 hours' THEN RETURN v_job.job_id; END IF;
    IF v_job.status = 'failed' AND v_job.failure_observed_at IS NULL THEN
      UPDATE private.local_ai_jobs SET failure_observed_at = pg_catalog.now() WHERE job_id = v_job.job_id;
      RETURN v_job.job_id;
    ELSIF v_job.status = 'failed' AND v_job.failure_observed_at > pg_catalog.now() - interval '2 minutes' THEN RETURN v_job.job_id;
    END IF;
  END IF;
  INSERT INTO private.local_ai_jobs(job_id,status,model,request_payload,created_at,attempts,request_key)
  VALUES(pg_catalog.gen_random_uuid(),'queued',trim(p_model),p_request_payload,pg_catalog.now(),0,p_request_key) RETURNING job_id INTO v_id;
  RETURN v_id;
END;
$function$;
CREATE OR REPLACE FUNCTION public.prime_media_local_ai_fleet_status() RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $function$
  SELECT pg_catalog.jsonb_build_object('queued', count(*) FILTER (WHERE q.status='queued'), 'processing',count(*) FILTER (WHERE q.status='processing'), 'completed',count(*) FILTER (WHERE q.status='completed'), 'failed',count(*) FILTER (WHERE q.status='failed'), 'expired_leases',count(*) FILTER (WHERE q.status='processing' AND q.lease_until < pg_catalog.now()),'latest_job_at',max(q.created_at)) FROM private.local_ai_jobs q;
$function$;
REVOKE ALL ON FUNCTION public.prime_media_enqueue_or_reuse_local_ai_job(text,text,jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.prime_media_local_ai_fleet_status() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prime_media_enqueue_or_reuse_local_ai_job(text,text,jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.prime_media_local_ai_fleet_status() TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
