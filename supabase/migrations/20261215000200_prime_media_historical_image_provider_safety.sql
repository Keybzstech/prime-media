-- Prime Media: provider pacing and strict rights metadata for historical image recovery.
-- Additive and non-destructive: no article, publication, approval or media records are changed.

BEGIN;

DO $preflight$
BEGIN
  IF to_regclass('public.newsroom_historical_image_candidates') IS NULL THEN
    RAISE EXCEPTION 'Historical image candidate table is missing.';
  END IF;
END;
$preflight$;

-- Public Domain sources may legitimately omit a licence URL. Every supported
-- Creative Commons licence must carry its canonical URL. NOT VALID preserves
-- legacy rows while enforcing this rule for all new inserts and updates.
ALTER TABLE public.newsroom_historical_image_candidates
  DROP CONSTRAINT IF EXISTS newsroom_historical_image_candidates_rights_metadata_check;

ALTER TABLE public.newsroom_historical_image_candidates
  ADD CONSTRAINT newsroom_historical_image_candidates_rights_metadata_check
  CHECK (
    CASE lower(btrim(licence))
      WHEN 'public domain' THEN
        licence_url IS NULL
        OR licence_url = 'https://creativecommons.org/publicdomain/mark/1.0/'
      WHEN 'cc0 1.0' THEN
        licence_url IS NOT NULL
        AND licence_url = 'https://creativecommons.org/publicdomain/zero/1.0/'
      WHEN 'cc by 1.0' THEN
        licence_url IS NOT NULL
        AND licence_url = 'https://creativecommons.org/licenses/by/1.0/'
      WHEN 'cc by 2.0' THEN
        licence_url IS NOT NULL
        AND licence_url = 'https://creativecommons.org/licenses/by/2.0/'
      WHEN 'cc by 2.5' THEN
        licence_url IS NOT NULL
        AND licence_url = 'https://creativecommons.org/licenses/by/2.5/'
      WHEN 'cc by 3.0' THEN
        licence_url IS NOT NULL
        AND licence_url = 'https://creativecommons.org/licenses/by/3.0/'
      WHEN 'cc by 4.0' THEN
        licence_url IS NOT NULL
        AND licence_url = 'https://creativecommons.org/licenses/by/4.0/'
      WHEN 'cc by-sa 1.0' THEN
        licence_url IS NOT NULL
        AND licence_url = 'https://creativecommons.org/licenses/by-sa/1.0/'
      WHEN 'cc by-sa 2.0' THEN
        licence_url IS NOT NULL
        AND licence_url = 'https://creativecommons.org/licenses/by-sa/2.0/'
      WHEN 'cc by-sa 2.5' THEN
        licence_url IS NOT NULL
        AND licence_url = 'https://creativecommons.org/licenses/by-sa/2.5/'
      WHEN 'cc by-sa 3.0' THEN
        licence_url IS NOT NULL
        AND licence_url = 'https://creativecommons.org/licenses/by-sa/3.0/'
      WHEN 'cc by-sa 4.0' THEN
        licence_url IS NOT NULL
        AND licence_url = 'https://creativecommons.org/licenses/by-sa/4.0/'
      ELSE false
    END
  ) NOT VALID;

-- A database-backed lease prevents overlapping Edge Function invocations from
-- creating parallel provider bursts. The lease expires automatically if a
-- worker crashes or loses its network connection.
CREATE TABLE IF NOT EXISTS public.newsroom_historical_image_recovery_scheduler_lock (
  lock_name text PRIMARY KEY CHECK (lock_name = 'historical_image_recovery'),
  lock_token uuid,
  lease_until timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT newsroom_historical_image_scheduler_lock_pair_check CHECK (
    (lock_token IS NULL AND lease_until IS NULL)
    OR (lock_token IS NOT NULL AND lease_until IS NOT NULL)
  )
);

INSERT INTO public.newsroom_historical_image_recovery_scheduler_lock (
  lock_name, lock_token, lease_until
)
VALUES ('historical_image_recovery', NULL, NULL)
ON CONFLICT (lock_name) DO NOTHING;

ALTER TABLE public.newsroom_historical_image_recovery_scheduler_lock ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.newsroom_historical_image_recovery_scheduler_lock FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.newsroom_historical_image_recovery_scheduler_lock TO service_role;

CREATE OR REPLACE FUNCTION public.prime_media_acquire_historical_image_recovery_lock(
  p_lease_seconds integer DEFAULT 900
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_token uuid;
  v_lease_seconds integer := greatest(60, least(coalesce(p_lease_seconds, 900), 1800));
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service role required for the historical image recovery scheduler lock.'
      USING ERRCODE = '42501';
  END IF;

  UPDATE public.newsroom_historical_image_recovery_scheduler_lock
  SET lock_token = gen_random_uuid(),
      lease_until = now() + make_interval(secs => v_lease_seconds),
      updated_at = now()
  WHERE lock_name = 'historical_image_recovery'
    AND (lease_until IS NULL OR lease_until <= now())
  RETURNING lock_token INTO v_token;

  RETURN v_token;
END;
$function$;

CREATE OR REPLACE FUNCTION public.prime_media_release_historical_image_recovery_lock(
  p_lock_token uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service role required to release the historical image recovery scheduler lock.'
      USING ERRCODE = '42501';
  END IF;

  UPDATE public.newsroom_historical_image_recovery_scheduler_lock
  SET lock_token = NULL,
      lease_until = NULL,
      updated_at = now()
  WHERE lock_name = 'historical_image_recovery'
    AND lock_token = p_lock_token;

  RETURN FOUND;
END;
$function$;

REVOKE ALL ON FUNCTION public.prime_media_acquire_historical_image_recovery_lock(integer)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.prime_media_release_historical_image_recovery_lock(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prime_media_acquire_historical_image_recovery_lock(integer)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.prime_media_release_historical_image_recovery_lock(uuid)
  TO service_role;

COMMENT ON TABLE public.newsroom_historical_image_recovery_scheduler_lock IS
  'Single active lease for scheduled historical image discovery; prevents concurrent provider request bursts.';
COMMENT ON CONSTRAINT newsroom_historical_image_candidates_rights_metadata_check
  ON public.newsroom_historical_image_candidates IS
  'New candidates require a supported canonical Creative Commons licence URL; Public Domain may legitimately have no licence URL.';

NOTIFY pgrst, 'reload schema';

COMMIT;
