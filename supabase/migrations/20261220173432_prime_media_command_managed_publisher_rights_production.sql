
BEGIN;
ALTER TABLE public.newsroom_news_sources
 ADD COLUMN IF NOT EXISTS content_reuse_allowed boolean NOT NULL DEFAULT false,
 ADD COLUMN IF NOT EXISTS rights_management_mode text NOT NULL DEFAULT 'legacy',
 ADD COLUMN IF NOT EXISTS rights_license_label text,
 ADD COLUMN IF NOT EXISTS rights_expires_at timestamptz;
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

ALTER TABLE public.newsroom_verified_media
 ADD COLUMN IF NOT EXISTS publisher_source_id uuid REFERENCES public.newsroom_news_sources(id) ON DELETE SET NULL,
 ADD COLUMN IF NOT EXISTS rights_management_mode text NOT NULL DEFAULT 'legacy',
 ADD COLUMN IF NOT EXISTS rights_expires_at timestamptz;
ALTER TABLE public.newsroom_verified_media
 DROP CONSTRAINT IF EXISTS newsroom_verified_media_licence_check,
 DROP CONSTRAINT IF EXISTS newsroom_verified_media_licence_url_check,
 DROP CONSTRAINT IF EXISTS newsroom_verified_media_rights_consistency_check,
 DROP CONSTRAINT IF EXISTS newsroom_verified_media_rights_status_check,
 DROP CONSTRAINT IF EXISTS newsroom_verified_media_rights_management_mode_check;
ALTER TABLE public.newsroom_verified_media
 ADD CONSTRAINT newsroom_verified_media_rights_status_check CHECK (rights_status IN ('verified','unverified','admin_granted')),
 ADD CONSTRAINT newsroom_verified_media_rights_management_mode_check CHECK (rights_management_mode IN ('legacy','admin_command','independently_verified')),
 ADD CONSTRAINT newsroom_verified_media_licence_url_check CHECK (licence_url IS NULL OR licence_url ~* '^https://[^[:space:]]+$');

COMMENT ON COLUMN public.newsroom_news_sources.rights_management_mode IS 'legacy/independently_verified/admin_command. admin_command is internal operational permission only and does not assert legal verification.';
COMMENT ON COLUMN public.newsroom_news_sources.rights_license_label IS 'Optional descriptive licence label; never proof of authorization.';
COMMENT ON COLUMN public.newsroom_news_sources.content_reuse_allowed IS 'Separate command-controlled permission; does not grant full-text research, image reuse or commercial reuse.';
COMMENT ON COLUMN public.newsroom_news_sources.rights_expires_at IS 'Optional expiry for command-managed operational rights; every use gate enforces this timestamp.';
COMMENT ON COLUMN public.newsroom_verified_media.rights_management_mode IS 'admin_command records internal operational permission and is not independent legal verification.';
COMMENT ON COLUMN public.newsroom_verified_media.licence IS 'Optional licence label. NULL means no licence label was supplied; do not infer one.';
COMMENT ON COLUMN public.newsroom_verified_media.publisher_source_id IS 'Publisher source associated with this media item when image reuse is enabled by an administrator.';

CREATE TABLE IF NOT EXISTS public.newsroom_publisher_rights_audit (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 actor_user_id uuid REFERENCES auth.users(id),
 actor_type text NOT NULL DEFAULT 'admin' CHECK(actor_type IN ('admin','system')),
 source_id uuid,
 source_name text NOT NULL,
 command text NOT NULL,
 permission_changed text NOT NULL,
 old_state jsonb NOT NULL,
 new_state jsonb NOT NULL,
 licence_label text,
 expires_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.newsroom_publisher_rights_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.newsroom_publisher_rights_audit FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT ON public.newsroom_publisher_rights_audit TO service_role;
DROP POLICY IF EXISTS newsroom_publisher_rights_audit_admin_read ON public.newsroom_publisher_rights_audit;
CREATE POLICY newsroom_publisher_rights_audit_admin_read ON public.newsroom_publisher_rights_audit
 FOR SELECT TO authenticated USING (
 EXISTS(SELECT 1 FROM public.profiles p WHERE p.id=auth.uid() AND p.role::text='admin')
);
GRANT SELECT ON public.newsroom_publisher_rights_audit TO authenticated;

CREATE OR REPLACE FUNCTION public.newsroom_stamp_publisher_rights()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
BEGIN
 IF NEW.usage_permission IS DISTINCT FROM 'approved' THEN
  NEW.full_text_research_allowed:=false;
  NEW.commercial_republication_allowed:=false;
  NEW.image_reuse_allowed:=false;
  NEW.content_reuse_allowed:=false;
  NEW.rights_status:=CASE WHEN NEW.usage_permission='denied' THEN 'revoked' ELSE 'not_reviewed' END;
 ELSE
  NEW.rights_status:=CASE
   WHEN NEW.full_text_research_allowed AND NEW.commercial_republication_allowed THEN 'approved'
   WHEN NEW.full_text_research_allowed OR NEW.commercial_republication_allowed OR NEW.image_reuse_allowed OR NEW.content_reuse_allowed THEN 'partial'
   ELSE 'not_reviewed' END;
 END IF;
 IF NEW.rights_management_mode='independently_verified' AND
    (TG_OP='INSERT'
     OR OLD.full_text_research_allowed IS DISTINCT FROM NEW.full_text_research_allowed
     OR OLD.commercial_republication_allowed IS DISTINCT FROM NEW.commercial_republication_allowed
     OR OLD.image_reuse_allowed IS DISTINCT FROM NEW.image_reuse_allowed
     OR OLD.content_reuse_allowed IS DISTINCT FROM NEW.content_reuse_allowed) THEN
  NEW.rights_verified_at:=now();
  NEW.rights_verified_by:=auth.uid();
 END IF;
 RETURN NEW;
END;
$function$;
DROP TRIGGER IF EXISTS newsroom_stamp_publisher_rights ON public.newsroom_news_sources;
CREATE TRIGGER newsroom_stamp_publisher_rights
 BEFORE INSERT OR UPDATE OF usage_permission,full_text_research_allowed,commercial_republication_allowed,image_reuse_allowed,content_reuse_allowed,rights_reference,rights_management_mode,rights_expires_at
 ON public.newsroom_news_sources FOR EACH ROW EXECUTE FUNCTION public.newsroom_stamp_publisher_rights();

CREATE OR REPLACE FUNCTION public.newsroom_publisher_rights_command(
 p_source_id uuid,p_command text,p_license_label text DEFAULT NULL,p_expires_at timestamptz DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE
 v_actor uuid:=auth.uid(); v_role text; v_source public.newsroom_news_sources%ROWTYPE;
 v_old jsonb; v_new jsonb; v_audit_id uuid; v_permission text; v_media_updated integer:=0;
BEGIN
 IF v_actor IS NULL OR NOT coalesce(public.newsroom_account_is_active(),false) THEN
  RAISE EXCEPTION 'Active administrator sign-in required' USING ERRCODE='42501';
 END IF;
 SELECT p.role::text INTO v_role FROM public.profiles p WHERE p.id=v_actor;
 IF v_role IS DISTINCT FROM 'admin' THEN
  RAISE EXCEPTION 'Only a Prime Media administrator may issue publisher-rights commands' USING ERRCODE='42501';
 END IF;
 IF p_command IS NULL OR p_command NOT IN (
  'ENABLE_FEED_INTAKE','DISABLE_FEED_INTAKE','GRANT_CONTENT_REUSE','REVOKE_CONTENT_REUSE',
  'GRANT_FULL_TEXT_RESEARCH','REVOKE_FULL_TEXT_RESEARCH','GRANT_IMAGE_REUSE','REVOKE_IMAGE_REUSE',
  'GRANT_COMMERCIAL_REUSE','REVOKE_COMMERCIAL_REUSE','REVOKE_ALL'
 ) THEN RAISE EXCEPTION 'Unsupported publisher-rights command' USING ERRCODE='22023'; END IF;
 IF p_license_label IS NOT NULL AND p_license_label NOT IN ('none','publisher_permission','public_domain','cc_by','cc_by_sa','custom') THEN
  RAISE EXCEPTION 'Unsupported optional licence label' USING ERRCODE='22023';
 END IF;
 IF p_expires_at IS NOT NULL AND p_expires_at<=now() AND p_command LIKE 'GRANT_%' THEN
  RAISE EXCEPTION 'Permission expiry must be in the future' USING ERRCODE='22023';
 END IF;
 SELECT * INTO v_source FROM public.newsroom_news_sources WHERE id=p_source_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Publisher not found' USING ERRCODE='P0002'; END IF;

 v_old:=jsonb_build_object(
  'enabled',v_source.enabled,'usage_permission',v_source.usage_permission,
  'content_reuse_allowed',v_source.content_reuse_allowed,'full_text_research_allowed',v_source.full_text_research_allowed,
  'image_reuse_allowed',v_source.image_reuse_allowed,'commercial_republication_allowed',v_source.commercial_republication_allowed,
  'rights_status',v_source.rights_status,'rights_management_mode',v_source.rights_management_mode,
  'rights_license_label',v_source.rights_license_label,'rights_expires_at',v_source.rights_expires_at,
  'rights_verified_at',v_source.rights_verified_at,'rights_verified_by',v_source.rights_verified_by
 );
 v_permission:=CASE
  WHEN p_command IN('ENABLE_FEED_INTAKE','DISABLE_FEED_INTAKE') THEN 'feed_intake'
  WHEN p_command IN('GRANT_CONTENT_REUSE','REVOKE_CONTENT_REUSE') THEN 'content_reuse'
  WHEN p_command IN('GRANT_FULL_TEXT_RESEARCH','REVOKE_FULL_TEXT_RESEARCH') THEN 'full_text_research'
  WHEN p_command IN('GRANT_IMAGE_REUSE','REVOKE_IMAGE_REUSE') THEN 'image_reuse'
  WHEN p_command IN('GRANT_COMMERCIAL_REUSE','REVOKE_COMMERCIAL_REUSE') THEN 'commercial_reuse'
  ELSE 'all_permissions' END;

 UPDATE public.newsroom_news_sources s SET
  enabled=CASE p_command WHEN 'ENABLE_FEED_INTAKE' THEN true WHEN 'DISABLE_FEED_INTAKE' THEN false WHEN 'REVOKE_ALL' THEN false ELSE s.enabled END,
  usage_permission=CASE
   WHEN p_command IN('ENABLE_FEED_INTAKE','GRANT_CONTENT_REUSE','GRANT_FULL_TEXT_RESEARCH','GRANT_IMAGE_REUSE','GRANT_COMMERCIAL_REUSE') THEN 'approved'
   WHEN p_command='REVOKE_ALL' THEN 'denied' ELSE s.usage_permission END,
  content_reuse_allowed=CASE p_command WHEN 'GRANT_CONTENT_REUSE' THEN true WHEN 'REVOKE_CONTENT_REUSE' THEN false WHEN 'REVOKE_ALL' THEN false ELSE s.content_reuse_allowed END,
  full_text_research_allowed=CASE p_command WHEN 'GRANT_FULL_TEXT_RESEARCH' THEN true WHEN 'REVOKE_FULL_TEXT_RESEARCH' THEN false WHEN 'REVOKE_ALL' THEN false ELSE s.full_text_research_allowed END,
  image_reuse_allowed=CASE p_command WHEN 'GRANT_IMAGE_REUSE' THEN true WHEN 'REVOKE_IMAGE_REUSE' THEN false WHEN 'REVOKE_ALL' THEN false ELSE s.image_reuse_allowed END,
  commercial_republication_allowed=CASE p_command WHEN 'GRANT_COMMERCIAL_REUSE' THEN true WHEN 'REVOKE_COMMERCIAL_REUSE' THEN false WHEN 'REVOKE_ALL' THEN false ELSE s.commercial_republication_allowed END,
  rights_management_mode=CASE WHEN p_command IN('ENABLE_FEED_INTAKE','DISABLE_FEED_INTAKE') THEN s.rights_management_mode ELSE 'admin_command' END,
  rights_license_label=CASE WHEN p_command='REVOKE_ALL' THEN NULL WHEN p_license_label IS NOT NULL THEN p_license_label ELSE s.rights_license_label END,
  rights_expires_at=CASE
   WHEN p_command IN('GRANT_CONTENT_REUSE','GRANT_FULL_TEXT_RESEARCH','GRANT_IMAGE_REUSE','GRANT_COMMERCIAL_REUSE') THEN p_expires_at
   WHEN p_command='REVOKE_ALL' THEN NULL
   WHEN p_command IN('REVOKE_CONTENT_REUSE','REVOKE_FULL_TEXT_RESEARCH','REVOKE_IMAGE_REUSE','REVOKE_COMMERCIAL_REUSE')
    AND NOT CASE p_command
     WHEN 'REVOKE_CONTENT_REUSE' THEN s.full_text_research_allowed OR s.image_reuse_allowed OR s.commercial_republication_allowed
     WHEN 'REVOKE_FULL_TEXT_RESEARCH' THEN s.content_reuse_allowed OR s.image_reuse_allowed OR s.commercial_republication_allowed
     WHEN 'REVOKE_IMAGE_REUSE' THEN s.content_reuse_allowed OR s.full_text_research_allowed OR s.commercial_republication_allowed
     WHEN 'REVOKE_COMMERCIAL_REUSE' THEN s.content_reuse_allowed OR s.full_text_research_allowed OR s.image_reuse_allowed
     ELSE false END THEN NULL
   ELSE s.rights_expires_at END,
  updated_at=now()
 WHERE s.id=p_source_id;

 IF p_command='GRANT_IMAGE_REUSE' THEN
  UPDATE public.newsroom_verified_media SET rights_status='admin_granted',rights_management_mode='admin_command',rights_expires_at=p_expires_at
   WHERE publisher_source_id=p_source_id;
  GET DIAGNOSTICS v_media_updated=ROW_COUNT;
 ELSIF p_command IN('REVOKE_IMAGE_REUSE','REVOKE_ALL') THEN
  UPDATE public.newsroom_verified_media SET rights_status='unverified',rights_management_mode='admin_command',rights_expires_at=NULL
   WHERE publisher_source_id=p_source_id AND rights_management_mode='admin_command';
  GET DIAGNOSTICS v_media_updated=ROW_COUNT;
 END IF;

 SELECT jsonb_build_object(
  'enabled',s.enabled,'usage_permission',s.usage_permission,'content_reuse_allowed',s.content_reuse_allowed,
  'full_text_research_allowed',s.full_text_research_allowed,'image_reuse_allowed',s.image_reuse_allowed,
  'commercial_republication_allowed',s.commercial_republication_allowed,'rights_status',s.rights_status,
  'rights_management_mode',s.rights_management_mode,'rights_license_label',s.rights_license_label,
  'rights_expires_at',s.rights_expires_at,'rights_verified_at',s.rights_verified_at,
  'rights_verified_by',s.rights_verified_by,'linked_media_updated',v_media_updated
 ) INTO v_new FROM public.newsroom_news_sources s WHERE s.id=p_source_id;

 INSERT INTO public.newsroom_publisher_rights_audit(actor_user_id,actor_type,source_id,source_name,command,permission_changed,old_state,new_state,licence_label,expires_at)
 VALUES(v_actor,'admin',p_source_id,v_source.name,p_command,v_permission,v_old,v_new,p_license_label,
  CASE WHEN p_command LIKE 'GRANT_%' THEN p_expires_at ELSE NULL END)
 RETURNING id INTO v_audit_id;

 RETURN jsonb_build_object('ok',true,'audit_id',v_audit_id,'source_id',p_source_id,'command',p_command,
  'permission_changed',v_permission,'new_state',v_new,
  'rights_notice','Admin-granted operational permission only. Legal rights have not been independently verified.');
END;
$function$;
REVOKE ALL ON FUNCTION public.newsroom_publisher_rights_command(uuid,text,text,timestamptz) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.newsroom_publisher_rights_command(uuid,text,text,timestamptz) TO authenticated;

CREATE OR REPLACE FUNCTION public.expire_publisher_rights_permissions()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE r record; v_count integer:=0; v_old jsonb; v_new jsonb;
BEGIN
 FOR r IN SELECT * FROM public.newsroom_news_sources
  WHERE rights_management_mode='admin_command' AND rights_expires_at IS NOT NULL AND rights_expires_at<=now()
   AND (content_reuse_allowed OR full_text_research_allowed OR image_reuse_allowed OR commercial_republication_allowed)
  FOR UPDATE
 LOOP
  v_old:=jsonb_build_object('content_reuse_allowed',r.content_reuse_allowed,'full_text_research_allowed',r.full_text_research_allowed,
   'image_reuse_allowed',r.image_reuse_allowed,'commercial_republication_allowed',r.commercial_republication_allowed,'rights_expires_at',r.rights_expires_at);
  UPDATE public.newsroom_news_sources SET content_reuse_allowed=false,full_text_research_allowed=false,image_reuse_allowed=false,
   commercial_republication_allowed=false,rights_expires_at=NULL,updated_at=now() WHERE id=r.id;
  UPDATE public.newsroom_verified_media SET rights_status='unverified',rights_expires_at=NULL
   WHERE publisher_source_id=r.id AND rights_management_mode='admin_command';
  SELECT jsonb_build_object('content_reuse_allowed',s.content_reuse_allowed,'full_text_research_allowed',s.full_text_research_allowed,
   'image_reuse_allowed',s.image_reuse_allowed,'commercial_republication_allowed',s.commercial_republication_allowed,
   'rights_expires_at',s.rights_expires_at) INTO v_new FROM public.newsroom_news_sources s WHERE s.id=r.id;
  INSERT INTO public.newsroom_publisher_rights_audit(actor_user_id,actor_type,source_id,source_name,command,permission_changed,old_state,new_state)
   VALUES(NULL,'system',r.id,r.name,'EXPIRE_RIGHTS','all_expired_permissions',v_old,v_new);
  v_count:=v_count+1;
 END LOOP;
 RETURN v_count;
END;
$function$;
REVOKE ALL ON FUNCTION public.expire_publisher_rights_permissions() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.expire_publisher_rights_permissions() TO service_role;

COMMIT;
