-- Prime Media: install/update ONLY the historical-image recovery scheduler.
-- This uses the existing NEWSROOM_CRON_SECRET and the deployed recovery function.
-- It does not alter RSS, editorial-preparation, publication jobs or migration history.
-- The 60-second pg_net timeout avoids the previous 5-second DNS/handshake cutoff
-- while the Edge Function processes its bounded recovery batch.

DO $preflight$
DECLARE
  v_url text;
  v_cron_secret text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron')
     OR NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_net') THEN
    RAISE EXCEPTION 'pg_cron and pg_net must both be enabled before scheduling image recovery.';
  END IF;

  IF to_regclass('public.newsroom_scheduler_heartbeat') IS NULL THEN
    RAISE EXCEPTION 'newsroom_scheduler_heartbeat is missing.';
  END IF;

  IF to_regprocedure('public.prime_media_claim_historical_image_recovery_batch(integer,integer)') IS NULL
     OR to_regprocedure('public.prime_media_finish_historical_image_recovery_attempt(uuid,uuid,text,text,integer,text)') IS NULL THEN
    RAISE EXCEPTION 'One or more historical image recovery RPCs are missing.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM vault.decrypted_secrets
    WHERE name = 'NEWSROOM_HISTORICAL_IMAGE_FUNCTION_URL'
      AND nullif(btrim(decrypted_secret), '') IS NOT NULL
  ) THEN
    PERFORM vault.create_secret(
      'https://lmvvilcrnbjezzltgegz.supabase.co/functions/v1/newsroom-historical-image-recovery',
      'NEWSROOM_HISTORICAL_IMAGE_FUNCTION_URL',
      'Prime Media scheduled historical image discovery Edge Function URL'
    );
  END IF;

  SELECT decrypted_secret INTO v_url
  FROM vault.decrypted_secrets
  WHERE name = 'NEWSROOM_HISTORICAL_IMAGE_FUNCTION_URL'
  LIMIT 1;

  SELECT decrypted_secret INTO v_cron_secret
  FROM vault.decrypted_secrets
  WHERE name = 'NEWSROOM_CRON_SECRET'
  LIMIT 1;

  IF v_url IS DISTINCT FROM 'https://lmvvilcrnbjezzltgegz.supabase.co/functions/v1/newsroom-historical-image-recovery' THEN
    RAISE EXCEPTION 'NEWSROOM_HISTORICAL_IMAGE_FUNCTION_URL is missing or invalid.';
  END IF;

  IF nullif(btrim(v_cron_secret), '') IS NULL THEN
    RAISE EXCEPTION 'NEWSROOM_CRON_SECRET is missing from Vault. Reuse the existing secret; do not rotate it here.';
  END IF;
END;
$preflight$;

-- Replace only the dedicated historical-image job. This is safe to rerun.
DO $replace_job$
DECLARE
  v_jobid bigint;
BEGIN
  FOR v_jobid IN
    SELECT jobid
    FROM cron.job
    WHERE jobname = 'prime-media-historical-image-recovery'
  LOOP
    PERFORM cron.unschedule(v_jobid);
  END LOOP;
END;
$replace_job$;

SELECT cron.schedule(
  'prime-media-historical-image-recovery',
  '*/10 * * * *',
  $job$
    WITH request AS (
      SELECT net.http_post(
        url := (
          SELECT decrypted_secret
          FROM vault.decrypted_secrets
          WHERE name = 'NEWSROOM_HISTORICAL_IMAGE_FUNCTION_URL'
          LIMIT 1
        ),
        body := jsonb_build_object('source', 'pg_cron'),
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'x-newsroom-cron-secret', (
            SELECT decrypted_secret
            FROM vault.decrypted_secrets
            WHERE name = 'NEWSROOM_CRON_SECRET'
            LIMIT 1
          )
        ),
        timeout_milliseconds := 60000
      ) AS request_id
    )
    INSERT INTO public.newsroom_scheduler_heartbeat (
      scheduler_name, last_triggered_at, last_request_id, last_updated_at
    )
    SELECT 'historical_image_recovery', now(), request_id, now()
    FROM request
    ON CONFLICT (scheduler_name) DO UPDATE
    SET last_triggered_at = EXCLUDED.last_triggered_at,
        last_request_id = EXCLUDED.last_request_id,
        last_updated_at = EXCLUDED.last_updated_at;
  $job$
) AS scheduled_job_id;

-- Verify the dedicated job only. Existing scheduler jobs remain untouched.
SELECT jobid, jobname, schedule, active
FROM cron.job
WHERE jobname = 'prime-media-historical-image-recovery';
