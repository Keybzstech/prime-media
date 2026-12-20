-- SUPERSEDED DRAFT — DO NOT APPLY TO PRODUCTION.
-- The command-based publisher rights implementation was applied directly to the
-- connected production Supabase project under migrations:
--   20261220173432_prime_media_command_managed_publisher_rights_production
--   20261220173452_prime_media_enforce_command_rights_in_research_and_media_gates
-- See supabase/operations/PRIME_MEDIA_PRODUCTION_SQL_APPLIED_20261220.md.
-- This retained draft is kept only because the bundled regression tests reference
-- its historical filename. Do not use it as the schema source of truth.

-- Prime Media: command-only publisher permission management.
-- No document, contract, licence URL, or proof upload is required.
-- An admin command is an internal operational permission record, NOT independent
-- legal verification. Existing permission flags are preserved until a command runs.
BEGIN;

ALTER TABLE public.newsroom_news_sources
  ADD COLUMN IF NOT EXISTS content_reuse_allowed boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS rights_management_mode text NOT NULL DEFAULT 'legacy',
  ADD COLUMN IF NOT EXISTS rights_license_label text;

ALTER TABLE public.newsroom_news_sources
  DROP CONSTRAINT IF EXISTS newsroom_news_sources_rights_reference_check,
  DROP CONSTRAINT IF EXISTS newsroom_news_sources_rights_management_mode_check,
  DROP CONSTRAINT IF EXISTS newsroom_news_sources_rights_license_label_check;

ALTER TABLE public.newsroom_news_sources
  ADD CONSTRAINT newsroom_news_sources_rights_reference_check
    CHECK (rights_reference IS NULL OR rights_reference !~* '^[a-z][a-z0-9+.-]*://' OR rights_reference ~* '^https://[^[:space:]]+$'),
  ADD CONSTRAINT newsroom_news_sources_rights_management_mode_check
    CHECK (rights_management_mode IN ('legacy','admin_command','independently_verified')),
  ADD CONSTRAINT newsroom_news_sources_rights_license_label_check
    CHECK (rights_license_label IS NULL OR rights_license_label IN ('none','publisher_permission','public_domain','cc_by','cc_by_sa','custom'));

COMMENT ON COLUMN public.newsroom_news_sources.rights_management_mode IS
  'legacy/independently_verified/admin_command. admin_command records an internal operational permission only and does not assert legal verification.';
COMMENT ON COLUMN public.newsroom_news_sources.rights_license_label IS
  'Optional licence label selected by an administrator. It is descriptive metadata and is never treated as proof of authorization.';
COMMENT ON COLUMN public.newsroom_news_sources.content_reuse_allowed IS
  'Separate administrator-controlled operational permission for using publisher material as a reference in original reporting; not permission to republish verbatim source articles.';

CREATE TABLE IF NOT EXISTS public.newsroom_publisher_rights_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id uuid NOT NULL REFERENCES auth.users(id),
  source_id uuid NOT NULL,
  source_name text NOT NULL,
  command text NOT NULL,
  permission_changed text NOT NULL,
  old_state jsonb NOT NULL,
  new_state jsonb NOT NULL,
  licence_label text,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.newsroom_publisher_rights_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.newsroom_publisher_rights_audit FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.newsroom_publisher_rights_audit TO service_role;
DROP POLICY IF EXISTS newsroom_publisher_rights_audit_admin_read ON public.newsroom_publisher_rights_audit;
CREATE POLICY newsroom_publisher_rights_audit_admin_read
  ON public.newsroom_publisher_rights_audit FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role::text = 'admin'));
GRANT SELECT ON public.newsroom_publisher_rights_audit TO authenticated;

-- Preserve the existing rights-status behavior while ensuring an admin command
-- never writes the legal-verification timestamp or actor columns.
CREATE OR REPLACE FUNCTION public.newsroom_stamp_publisher_rights()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_changed boolean := false;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_changed := NEW.full_text_research_allowed
      OR NEW.commercial_republication_allowed
      OR NEW.image_reuse_allowed
      OR NEW.content_reuse_allowed
      OR nullif(btrim(NEW.rights_reference), '') IS NOT NULL;
  ELSE
    v_changed := OLD.full_text_research_allowed IS DISTINCT FROM NEW.full_text_research_allowed
      OR OLD.commercial_republication_allowed IS DISTINCT FROM NEW.commercial_republication_allowed
      OR OLD.image_reuse_allowed IS DISTINCT FROM NEW.image_reuse_allowed
      OR OLD.content_reuse_allowed IS DISTINCT FROM NEW.content_reuse_allowed
      OR OLD.rights_reference IS DISTINCT FROM NEW.rights_reference;
  END IF;

  IF NEW.usage_permission IS DISTINCT FROM 'approved' THEN
    NEW.full_text_research_allowed := false;
    NEW.commercial_republication_allowed := false;
    NEW.image_reuse_allowed := false;
    NEW.content_reuse_allowed := false;
    NEW.rights_status := CASE WHEN NEW.usage_permission = 'denied' THEN 'revoked' ELSE 'not_reviewed' END;
  ELSE
    NEW.rights_status := CASE
      WHEN NEW.full_text_research_allowed AND NEW.commercial_republication_allowed THEN 'approved'
      WHEN NEW.full_text_research_allowed OR NEW.commercial_republication_allowed OR NEW.image_reuse_allowed OR NEW.content_reuse_allowed THEN 'partial'
      ELSE 'not_reviewed'
    END;
  END IF;

  IF NEW.rights_management_mode IS DISTINCT FROM 'admin_command' AND v_changed THEN
    NEW.rights_verified_at := now();
    NEW.rights_verified_by := auth.uid();
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS newsroom_stamp_publisher_rights ON public.newsroom_news_sources;
CREATE TRIGGER newsroom_stamp_publisher_rights
BEFORE INSERT OR UPDATE OF usage_permission, full_text_research_allowed,
  commercial_republication_allowed, image_reuse_allowed, content_reuse_allowed,
  rights_reference, rights_management_mode
ON public.newsroom_news_sources
FOR EACH ROW EXECUTE FUNCTION public.newsroom_stamp_publisher_rights();

CREATE OR REPLACE FUNCTION public.newsroom_publisher_rights_command(
  p_source_id uuid,
  p_command text,
  p_license_label text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_actor uuid := auth.uid();
  v_role text;
  v_source public.newsroom_news_sources%ROWTYPE;
  v_old jsonb;
  v_new jsonb;
  v_audit_id uuid;
  v_permission text;
BEGIN
  IF v_actor IS NULL OR NOT coalesce(public.newsroom_account_is_active(), false) THEN
    RAISE EXCEPTION 'Active administrator sign-in required' USING ERRCODE = '42501';
  END IF;
  SELECT p.role::text INTO v_role FROM public.profiles p WHERE p.id = v_actor;
  IF v_role IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'Only a Prime Media administrator may issue publisher-rights commands' USING ERRCODE = '42501';
  END IF;
  IF p_command IS NULL OR p_command NOT IN (
    'ENABLE_FEED_INTAKE','DISABLE_FEED_INTAKE',
    'GRANT_CONTENT_REUSE','REVOKE_CONTENT_REUSE',
    'GRANT_FULL_TEXT_RESEARCH','REVOKE_FULL_TEXT_RESEARCH',
    'GRANT_IMAGE_REUSE','REVOKE_IMAGE_REUSE',
    'GRANT_COMMERCIAL_REUSE','REVOKE_COMMERCIAL_REUSE',
    'REVOKE_ALL'
  ) THEN RAISE EXCEPTION 'Unsupported publisher-rights command' USING ERRCODE = '22023'; END IF;
  IF p_license_label IS NOT NULL AND p_license_label NOT IN ('none','publisher_permission','public_domain','cc_by','cc_by_sa','custom') THEN
    RAISE EXCEPTION 'Unsupported optional licence label' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_source FROM public.newsroom_news_sources WHERE id = p_source_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Publisher not found' USING ERRCODE = 'P0002'; END IF;

  v_old := jsonb_build_object(
    'enabled',v_source.enabled,'usage_permission',v_source.usage_permission,
    'content_reuse_allowed',v_source.content_reuse_allowed,
    'full_text_research_allowed',v_source.full_text_research_allowed,
    'image_reuse_allowed',v_source.image_reuse_allowed,
    'commercial_republication_allowed',v_source.commercial_republication_allowed,
    'rights_status',v_source.rights_status,'rights_management_mode',v_source.rights_management_mode,
    'rights_license_label',v_source.rights_license_label
  );

  v_permission := CASE
    WHEN p_command IN ('ENABLE_FEED_INTAKE','DISABLE_FEED_INTAKE') THEN 'feed_intake'
    WHEN p_command IN ('GRANT_CONTENT_REUSE','REVOKE_CONTENT_REUSE') THEN 'content_reuse'
    WHEN p_command IN ('GRANT_FULL_TEXT_RESEARCH','REVOKE_FULL_TEXT_RESEARCH') THEN 'full_text_research'
    WHEN p_command IN ('GRANT_IMAGE_REUSE','REVOKE_IMAGE_REUSE') THEN 'image_reuse'
    WHEN p_command IN ('GRANT_COMMERCIAL_REUSE','REVOKE_COMMERCIAL_REUSE') THEN 'commercial_reuse'
    ELSE 'all_permissions'
  END;

  UPDATE public.newsroom_news_sources s SET
    enabled = CASE p_command WHEN 'ENABLE_FEED_INTAKE' THEN true WHEN 'DISABLE_FEED_INTAKE' THEN false WHEN 'REVOKE_ALL' THEN false ELSE s.enabled END,
    usage_permission = CASE WHEN p_command = 'ENABLE_FEED_INTAKE' OR p_command IN ('GRANT_CONTENT_REUSE','GRANT_FULL_TEXT_RESEARCH','GRANT_IMAGE_REUSE','GRANT_COMMERCIAL_REUSE') THEN 'approved' WHEN p_command = 'REVOKE_ALL' THEN 'denied' ELSE s.usage_permission END,
    content_reuse_allowed = CASE p_command WHEN 'GRANT_CONTENT_REUSE' THEN true WHEN 'REVOKE_CONTENT_REUSE' THEN false WHEN 'REVOKE_ALL' THEN false ELSE s.content_reuse_allowed END,
    full_text_research_allowed = CASE p_command WHEN 'GRANT_FULL_TEXT_RESEARCH' THEN true WHEN 'REVOKE_FULL_TEXT_RESEARCH' THEN false WHEN 'REVOKE_ALL' THEN false ELSE s.full_text_research_allowed END,
    image_reuse_allowed = CASE p_command WHEN 'GRANT_IMAGE_REUSE' THEN true WHEN 'REVOKE_IMAGE_REUSE' THEN false WHEN 'REVOKE_ALL' THEN false ELSE s.image_reuse_allowed END,
    commercial_republication_allowed = CASE p_command WHEN 'GRANT_COMMERCIAL_REUSE' THEN true WHEN 'REVOKE_COMMERCIAL_REUSE' THEN false WHEN 'REVOKE_ALL' THEN false ELSE s.commercial_republication_allowed END,
    rights_management_mode = 'admin_command',
    rights_license_label = CASE WHEN p_command = 'REVOKE_ALL' THEN NULL ELSE coalesce(p_license_label,s.rights_license_label) END,
    rights_reference = CASE WHEN p_command IN ('ENABLE_FEED_INTAKE','DISABLE_FEED_INTAKE') THEN s.rights_reference WHEN p_command IN ('REVOKE_ALL','REVOKE_CONTENT_REUSE','REVOKE_FULL_TEXT_RESEARCH','REVOKE_IMAGE_REUSE','REVOKE_COMMERCIAL_REUSE')
      AND NOT (CASE p_command WHEN 'REVOKE_CONTENT_REUSE' THEN s.full_text_research_allowed OR s.image_reuse_allowed OR s.commercial_republication_allowed
        WHEN 'REVOKE_FULL_TEXT_RESEARCH' THEN s.content_reuse_allowed OR s.image_reuse_allowed OR s.commercial_republication_allowed
        WHEN 'REVOKE_IMAGE_REUSE' THEN s.content_reuse_allowed OR s.full_text_research_allowed OR s.commercial_republication_allowed
        WHEN 'REVOKE_COMMERCIAL_REUSE' THEN s.content_reuse_allowed OR s.full_text_research_allowed OR s.image_reuse_allowed
        WHEN 'REVOKE_ALL' THEN false ELSE true END)
      THEN NULL ELSE 'admin-command ' || gen_random_uuid()::text END,
    updated_at = now()
  WHERE s.id = p_source_id;

  SELECT jsonb_build_object(
    'enabled',s.enabled,'usage_permission',s.usage_permission,
    'content_reuse_allowed',s.content_reuse_allowed,
    'full_text_research_allowed',s.full_text_research_allowed,
    'image_reuse_allowed',s.image_reuse_allowed,
    'commercial_republication_allowed',s.commercial_republication_allowed,
    'rights_status',s.rights_status,'rights_management_mode',s.rights_management_mode,
    'rights_license_label',s.rights_license_label
  ) INTO v_new FROM public.newsroom_news_sources s WHERE s.id=p_source_id;

  INSERT INTO public.newsroom_publisher_rights_audit(actor_user_id,source_id,source_name,command,permission_changed,old_state,new_state,licence_label)
  VALUES(v_actor,p_source_id,v_source.name,p_command,v_permission,v_old,v_new,p_license_label)
  RETURNING id INTO v_audit_id;

  RETURN jsonb_build_object('ok',true,'audit_id',v_audit_id,'source_id',p_source_id,'command',p_command,
    'permission_changed',v_permission,'new_state',v_new,
    'rights_notice','Admin-granted operational permission only. Legal rights have not been independently verified.');
END;
$function$;

REVOKE ALL ON FUNCTION public.newsroom_publisher_rights_command(uuid,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.newsroom_publisher_rights_command(uuid,text,text) TO authenticated;

COMMIT;
