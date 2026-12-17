-- Prime Media: make image assessment conditional on the configured image policy.
-- This migration is aligned with the function definitions produced by
-- 20261204000100_prime_media_policy_aware_featured_image_authorization.sql.
--
-- No-image publication is permitted only when require_featured_image is false.
-- If an image is supplied, it must be HTTPS, assessed, and have alternative text.
-- Image editing and manual credit/licence fields are not universal blockers.
-- Source rights, factual checks, attribution, evidence, content hashes and
-- system authorization remain mandatory.
--
-- Fail-closed: abort if the expected predecessor function definitions differ.

BEGIN;

DO $repair$
DECLARE
  v_trigger_def text;
  v_trigger_new text;
  v_authorizer_def text;
  v_authorizer_new text;
  v_old text;
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'newsroom_automation_settings'
      AND column_name = 'require_featured_image'
  ) THEN
    RAISE EXCEPTION 'Featured-image policy column is missing; apply the configurable featured-image policy migration first.';
  END IF;

  -- System-approval trigger: assess an image only when one is supplied.
  SELECT pg_get_functiondef(
    'public.newsroom_validate_system_publication_approval_rights()'::regprocedure
  ) INTO v_trigger_def;

  v_old := $old$OR w.image_checked IS DISTINCT FROM TRUE$old$;
  IF position(v_old IN v_trigger_def) = 0 THEN
    RAISE EXCEPTION 'Expected system-approval image assessment condition was not found; inspect the deployed function.';
  END IF;

  v_trigger_new := replace(
    v_trigger_def,
    v_old,
    $new$OR (
       nullif(btrim(w.featured_image_url), '') IS NOT NULL
       AND w.image_checked IS DISTINCT FROM TRUE
     )$new$
  );

  -- The predecessor policy-aware migration produces this exact HTTPS guard.
  -- Add an accessibility check only when an image is actually supplied.
  v_old := $old$OR (
       nullif(btrim(w.featured_image_url), '') IS NOT NULL
       AND w.featured_image_url NOT LIKE 'https://%'
     ) THEN$old$;

  IF position(v_old IN v_trigger_new) = 0 THEN
    RAISE EXCEPTION 'Expected system-approval HTTPS image guard was not found; inspect the deployed function.';
  END IF;

  v_trigger_new := replace(
    v_trigger_new,
    v_old,
    $new$OR (
       nullif(btrim(w.featured_image_url), '') IS NOT NULL
       AND w.featured_image_url NOT LIKE 'https://%'
     )
     OR (
       nullif(btrim(w.featured_image_url), '') IS NOT NULL
       AND nullif(btrim(w.featured_image_alt), '') IS NULL
     ) THEN$new$
  );

  IF v_trigger_new = v_trigger_def THEN
    RAISE EXCEPTION 'System-approval image-policy repair produced no change.';
  END IF;

  EXECUTE v_trigger_new;

  -- Automated authorizer: condition image assessment on image presence.
  SELECT pg_get_functiondef(
    'public.newsroom_authorize_automated_publication(text,uuid,text,jsonb,timestamp with time zone)'::regprocedure
  ) INTO v_authorizer_def;

  v_old := $old$or not v_work.image_checked$old$;
  IF position(v_old IN v_authorizer_def) = 0 THEN
    RAISE EXCEPTION 'Expected automated-authorizer image assessment condition was not found; inspect the deployed function.';
  END IF;

  v_authorizer_new := replace(
    v_authorizer_def,
    v_old,
    $new$or (
       nullif(btrim(v_work.featured_image_url), '') is not null
       and v_work.image_checked is distinct from true
     )$new$
  );

  -- Evidence must still contain the required source/fact/rights/attribution
  -- checks. Its image_checked flag is not a blocker when no image is supplied.
  v_old := $old$or p_evidence->>'image_checked' is distinct from 'true' then$old$;
  IF position(v_old IN v_authorizer_new) = 0 THEN
    RAISE EXCEPTION 'Expected evidence image_checked condition was not found; inspect the deployed function.';
  END IF;

  v_authorizer_new := replace(v_authorizer_new, v_old, 'then');

  v_old := $old$or (
       nullif(btrim(v_work.featured_image_url), '') is not null
       and v_work.featured_image_url not like 'https://%'
     ) then$old$;

  IF position(v_old IN v_authorizer_new) = 0 THEN
    RAISE EXCEPTION 'Expected automated-authorizer HTTPS image guard was not found; inspect the deployed function.';
  END IF;

  v_authorizer_new := replace(
    v_authorizer_new,
    v_old,
    $new$or (
       nullif(btrim(v_work.featured_image_url), '') is not null
       and v_work.featured_image_url not like 'https://%'
     )
     or (
       nullif(btrim(v_work.featured_image_url), '') is not null
       and nullif(btrim(v_work.featured_image_alt), '') is null
     ) then$new$
  );

  IF v_authorizer_new = v_authorizer_def THEN
    RAISE EXCEPTION 'Automated-authorizer image-policy repair produced no change.';
  END IF;

  EXECUTE v_authorizer_new;
END
$repair$;

COMMENT ON FUNCTION public.newsroom_validate_system_publication_approval_rights() IS
  'System approval requires image review and alternative text only when a featured image is supplied; configured featured-image policy remains authoritative.';

COMMENT ON FUNCTION public.newsroom_authorize_automated_publication(text,uuid,text,jsonb,timestamptz) IS
  'System authorization retains source, evidence, rights, attribution, workflow and content-integrity gates; image review applies only when a featured image is supplied and image presence follows configured policy.';

NOTIFY pgrst, 'reload schema';

COMMIT;
