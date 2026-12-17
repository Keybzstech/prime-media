-- Prime Media: enforce a featured image for every publication route.
-- This supersedes the earlier configurable policy. Image alt text, editing,
-- credit and licence metadata remain optional; the image URL itself is mandatory.
-- Trusted-source automatic conversion is held until a real image is attached.
BEGIN;

DO $preflight$
BEGIN
  IF to_regclass('public.articles') IS NULL THEN
    RAISE EXCEPTION 'Required public.articles table is missing.';
  END IF;
  IF to_regclass('public.newsroom_automation_settings') IS NULL THEN
    RAISE EXCEPTION 'Required newsroom_automation_settings table is missing.';
  END IF;
  IF to_regprocedure('private.pm_trusted_convert(uuid)') IS NULL THEN
    RAISE EXCEPTION 'Trusted-source conversion function is missing; inspect migration history before applying.';
  END IF;
END;
$preflight$;

ALTER TABLE public.newsroom_automation_settings
  ADD COLUMN IF NOT EXISTS require_featured_image boolean NOT NULL DEFAULT true;

UPDATE public.newsroom_automation_settings
SET require_featured_image = true
WHERE require_featured_image IS DISTINCT FROM true;

CREATE OR REPLACE FUNCTION public.newsroom_require_featured_image_before_publish()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF NEW.status = 'published'
     AND (NEW.hero_image IS NULL OR length(btrim(NEW.hero_image)) = 0
          OR NEW.hero_image NOT LIKE 'https://%') THEN
    RAISE EXCEPTION 'A valid HTTPS featured image is required before publication.'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.newsroom_require_featured_image_before_publish()
  FROM PUBLIC, anon, authenticated;

COMMENT ON COLUMN public.newsroom_automation_settings.require_featured_image IS
  'Mandatory publication invariant. Kept true; image editing and optional image metadata do not block publication.';

-- Do not create/schedule trusted-source article records without an image.
-- The existing verified-media selection and source-rights checks are preserved.
DO $patch$
DECLARE
  v_def text;
  v_anchor text := 'IF p IS NULL THEN RETURN false; END IF;';
  v_replacement text := $replacement$
 IF p IS NULL
    OR nullif(btrim(p->>'image'), '') IS NULL
    OR p->>'image' NOT LIKE 'https://%'
 THEN RETURN false; END IF;
$replacement$;
BEGIN
  SELECT pg_get_functiondef('private.pm_trusted_convert(uuid)'::regprocedure)
    INTO v_def;
  IF v_def IS NULL OR position(v_anchor IN v_def) = 0 THEN
    RAISE EXCEPTION 'Expected trusted-source conversion guard not found; refusing partial patch.';
  END IF;
  v_def := replace(v_def, v_anchor, v_replacement);
  EXECUTE v_def;
END;
$patch$;

NOTIFY pgrst, 'reload schema';
COMMIT;
