-- Forward-only staff identity, restrictions and system publication attribution.
-- Does not delete users, rewrite historical articles, or authorize unverified content.
BEGIN;

CREATE TABLE IF NOT EXISTS newsroom_security.staff_display_names (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  display_name text NOT NULL CHECK (char_length(btrim(display_name)) BETWEEN 1 AND 100),
  changed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  changed_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE newsroom_security.staff_display_names ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON newsroom_security.staff_display_names FROM PUBLIC, anon, authenticated, service_role;

CREATE TABLE IF NOT EXISTS newsroom_security.staff_display_name_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  previous_name text,
  new_name text NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE newsroom_security.staff_display_name_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON newsroom_security.staff_display_name_audit FROM PUBLIC, anon, authenticated, service_role;

-- Only the service-role Edge Function may supply the already authenticated actor ID.
CREATE OR REPLACE FUNCTION public.prime_media_assert_staff_admin(p_admin_id uuid)
RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' OR NOT EXISTS (
    SELECT 1 FROM public.profiles p JOIN auth.users u ON u.id=p.id
    LEFT JOIN newsroom_security.staff_account_controls c ON c.user_id=p.id
    WHERE p.id=p_admin_id AND p.role='admin'
      AND NOT coalesce((to_jsonb(u)->>'is_anonymous')::boolean,false)
      AND coalesce(c.status,'active')='active'
      AND (u.banned_until IS NULL OR u.banned_until <= now())
  ) THEN RAISE EXCEPTION 'Active administrator access required' USING ERRCODE='42501'; END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.prime_media_assert_staff_admin(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prime_media_assert_staff_admin(uuid) TO service_role;

-- Only the most recent *new-account* invitation governs first-time activation.
-- Revoked role-change invitations for existing accounts do not block their access.
CREATE OR REPLACE FUNCTION public.prime_media_staff_can_reactivate(p_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM auth.users u WHERE u.id=p_user_id
      AND NOT coalesce((to_jsonb(u)->>'is_anonymous')::boolean,false)
      AND nullif(btrim(u.email),'') IS NOT NULL
      AND u.email_confirmed_at IS NOT NULL
  ) AND coalesce((
    SELECT i.status='accepted' FROM newsroom_security.staff_invitations i
    WHERE i.user_id=p_user_id AND i.account_was_existing IS FALSE
    ORDER BY i.invited_at DESC, i.id DESC LIMIT 1
  ), true);
$$;
REVOKE ALL ON FUNCTION public.prime_media_staff_can_reactivate(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prime_media_staff_can_reactivate(uuid) TO service_role;

-- The directory returns Auth email only, never profile email or an identifier masquerading as email.
-- An anonymous or phone-only Auth record is not an orphan. Existing accounts remain intact.
CREATE OR REPLACE FUNCTION public.admin_get_staff_statuses(p_performed_by uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_result jsonb;
BEGIN
  PERFORM public.prime_media_assert_staff_admin(p_performed_by);
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'user_id',p.id,'status',coalesce(c.status,'active'),
    'reason',c.reason,'changed_at',c.changed_at
  ) ORDER BY p.id),'[]'::jsonb) INTO v_result
  FROM public.profiles p JOIN auth.users u ON u.id=p.id
  LEFT JOIN newsroom_security.staff_account_controls c ON c.user_id=p.id
  WHERE p.role IN ('writer','editor','subadmin');
  RETURN v_result;
END;
$$;
REVOKE ALL ON FUNCTION public.admin_get_staff_statuses(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_get_staff_statuses(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.prime_media_admin_staff_directory(p_admin_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_staff jsonb;
BEGIN
  PERFORM public.prime_media_assert_staff_admin(p_admin_id);
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id',p.id,'user_id',p.id,'role',p.role,
    'email',nullif(btrim(u.email),''),
    'display_name',coalesce(n.display_name,nullif(btrim(u.raw_user_meta_data->>'full_name'),''),
        nullif(btrim(u.raw_user_meta_data->>'name'),''),nullif(btrim(u.raw_user_meta_data->>'display_name'),'')),
    'has_auth_user',u.id IS NOT NULL,
    'email_verified',u.email_confirmed_at IS NOT NULL AND nullif(btrim(u.email),'') IS NOT NULL,
    'email_confirmed_at',u.email_confirmed_at,
    'account_kind',CASE WHEN u.id IS NULL THEN 'unlinked'
      WHEN coalesce((to_jsonb(u)->>'is_anonymous')::boolean,false) THEN 'anonymous'
      WHEN nullif(btrim(u.email),'') IS NULL AND nullif(btrim(u.phone),'') IS NOT NULL THEN 'phone_only'
      WHEN nullif(btrim(u.email),'') IS NULL THEN 'no_email' ELSE 'email' END,
    'status',CASE WHEN u.id IS NULL THEN NULL ELSE coalesce(c.status,'active') END,
    'reason',c.reason,'changed_at',c.changed_at,
    'auth_banned',coalesce(u.banned_until > now(),false),
    'can_reactivate',public.prime_media_staff_can_reactivate(p.id),
    'initial_invitation_status',i.status,
    'restriction_sync',CASE WHEN u.id IS NULL THEN false
      WHEN coalesce(c.status,'active')='active' THEN NOT coalesce(u.banned_until > now(),false)
      WHEN i.status='pending' AND c.reason='Pending staff invitation' THEN true
      ELSE coalesce(u.banned_until > now(),false) END
  ) ORDER BY coalesce(n.display_name,u.email,p.id::text)),'[]'::jsonb) INTO v_staff
  FROM public.profiles p LEFT JOIN auth.users u ON u.id=p.id
  LEFT JOIN newsroom_security.staff_display_names n ON n.user_id=p.id
  LEFT JOIN newsroom_security.staff_account_controls c ON c.user_id=p.id
  LEFT JOIN LATERAL (
    SELECT j.status FROM newsroom_security.staff_invitations j
    WHERE j.user_id=p.id AND j.account_was_existing IS FALSE
    ORDER BY j.invited_at DESC,j.id DESC LIMIT 1
  ) i ON true
  WHERE p.role IN ('admin','subadmin','editor','writer');
  RETURN jsonb_build_object('ok',true,'staff',v_staff);
END;
$$;
REVOKE ALL ON FUNCTION public.prime_media_admin_staff_directory(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prime_media_admin_staff_directory(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.prime_media_admin_set_staff_display_name(p_admin_id uuid,p_user_id uuid,p_display_name text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_name text:=nullif(btrim(p_display_name),''); v_old text;
BEGIN
  PERFORM public.prime_media_assert_staff_admin(p_admin_id);
  IF v_name IS NULL OR char_length(v_name)>100 OR v_name ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'Enter a staff display name of 1 to 100 characters' USING ERRCODE='22023';
  END IF;
  -- Names are descriptive only: no role, email, credentials or article byline is changed.
  IF NOT EXISTS (SELECT 1 FROM public.profiles p JOIN auth.users u ON u.id=p.id
     WHERE p.id=p_user_id AND p.role IN ('admin','subadmin','editor','writer')
       AND NOT coalesce((to_jsonb(u)->>'is_anonymous')::boolean,false)
       AND nullif(btrim(u.email),'') IS NOT NULL) THEN
    RAISE EXCEPTION 'A linked staff email account is required' USING ERRCODE='22023';
  END IF;
  -- Serialize name updates for the same account, including the first insert.
  PERFORM 1 FROM public.profiles p WHERE p.id=p_user_id FOR UPDATE;
  SELECT n.display_name INTO v_old FROM newsroom_security.staff_display_names n WHERE n.user_id=p_user_id;
  INSERT INTO newsroom_security.staff_display_names(user_id,display_name,changed_by)
  VALUES(p_user_id,v_name,p_admin_id)
  ON CONFLICT(user_id) DO UPDATE SET display_name=excluded.display_name,changed_by=excluded.changed_by,changed_at=now();
  INSERT INTO newsroom_security.staff_display_name_audit(user_id,actor_id,previous_name,new_name)
  VALUES(p_user_id,p_admin_id,v_old,v_name);
  RETURN jsonb_build_object('ok',true,'display_name',v_name);
END;
$$;
REVOKE ALL ON FUNCTION public.prime_media_admin_set_staff_display_name(uuid,uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prime_media_admin_set_staff_display_name(uuid,uuid,text) TO service_role;

-- Repair the exact live admin_set_staff_status contract, preserving its audit semantics.
CREATE OR REPLACE FUNCTION public.admin_set_staff_status(p_user_id uuid, p_status text, p_reason text, p_performed_by uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_actor_role text;
    v_target_role text;
    v_previous_status text;
    v_action text;
    v_reason text;
BEGIN
    PERFORM public.prime_media_assert_staff_admin(p_performed_by);

    -- Validate requested status.
    IF p_status IS NULL
       OR p_status NOT IN ('active', 'paused', 'banned') THEN
        RAISE EXCEPTION 'Invalid account status';
    END IF;

    -- Verify administrator identity.
    SELECT role INTO v_actor_role
    FROM public.profiles
    WHERE id = p_performed_by;

    IF v_actor_role IS DISTINCT FROM 'admin' THEN
        RAISE EXCEPTION 'Administrator required';
    END IF;

    -- Prevent administrators changing their own status.
    IF p_user_id = p_performed_by THEN
        RAISE EXCEPTION 'Cannot modify your own account status';
    END IF;

    -- Lock and verify the target staff profile.
    SELECT role INTO v_target_role
    FROM public.profiles
    WHERE id = p_user_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Staff profile not found';
    END IF;

    -- Protect administrator accounts.
    IF v_target_role = 'admin' THEN
        RAISE EXCEPTION 'Administrator accounts are protected';
    END IF;

    IF v_target_role IS NULL OR v_target_role NOT IN ('writer', 'editor', 'subadmin') THEN
        RAISE EXCEPTION 'Unsupported staff role';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = p_user_id) THEN
        RAISE EXCEPTION 'Staff authentication account not found';
    END IF;
    IF p_status = 'active' AND NOT public.prime_media_staff_can_reactivate(p_user_id) THEN
        RAISE EXCEPTION 'This account needs a valid email identity and completed staff invitation before reactivation' USING ERRCODE = '42501';
    END IF;

    v_reason := NULLIF(btrim(p_reason), '');

    IF length(COALESCE(v_reason, '')) > 500 THEN
        RAISE EXCEPTION 'Reason must not exceed 500 characters';
    END IF;

    IF p_status IN ('paused', 'banned')
       AND v_reason IS NULL THEN
        RAISE EXCEPTION 'A reason is required';
    END IF;

    -- Read the current account restriction.
    SELECT status INTO v_previous_status
    FROM newsroom_security.staff_account_controls
    WHERE user_id = p_user_id
    FOR UPDATE;

    v_previous_status := COALESCE(v_previous_status, 'active');

    IF v_previous_status = p_status THEN
        RETURN jsonb_build_object(
            'ok', true,
            'changed', false,
            'status', p_status
        );
    END IF;

    v_action := CASE
        WHEN p_status = 'paused' THEN 'paused'
        WHEN p_status = 'banned' THEN 'banned'
        WHEN v_previous_status = 'banned' THEN 'unbanned'
        ELSE 'reactivated'
    END;

    -- Save the account status.
    INSERT INTO newsroom_security.staff_account_controls (
        user_id,
        status,
        reason,
        changed_by,
        changed_at
    )
    VALUES (
        p_user_id,
        p_status,
        v_reason,
        p_performed_by,
        now()
    )
    ON CONFLICT (user_id)
    DO UPDATE SET
        status = EXCLUDED.status,
        reason = EXCLUDED.reason,
        changed_by = EXCLUDED.changed_by,
        changed_at = now();

    -- Record the action in the audit history.
    INSERT INTO newsroom_security.staff_account_audit (
        user_id,
        action,
        previous_status,
        new_status,
        reason,
        performed_by
    )
    VALUES (
        p_user_id,
        v_action,
        v_previous_status,
        p_status,
        v_reason,
        p_performed_by
    );

    RETURN jsonb_build_object(
        'ok', true,
        'changed', true,
        'previous_status', v_previous_status,
        'status', p_status,
        'action', v_action
    );
END;
$function$;
REVOKE ALL ON FUNCTION public.admin_set_staff_status(uuid,text,text,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_set_staff_status(uuid,text,text,uuid) TO service_role;

-- A revoked/expired initial invitation may be reissued without creating another Auth account.
-- An independently imposed pause or ban, and previously accepted staff, cannot use this route.
CREATE OR REPLACE FUNCTION public.prime_media_staff_reinvite_eligible(p_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM auth.users u
    JOIN newsroom_security.staff_account_controls c ON c.user_id=u.id
    LEFT JOIN public.profiles p ON p.id=u.id
    WHERE u.id=p_user_id AND coalesce(p.role,'') <> 'admin'
      AND NOT coalesce((to_jsonb(u)->>'is_anonymous')::boolean,false)
      AND nullif(btrim(u.email),'') IS NOT NULL
      AND c.status='paused' AND (c.reason='Pending staff invitation' OR c.reason LIKE 'Invitation revoked: %')
  ) AND NOT EXISTS (
    SELECT 1 FROM newsroom_security.staff_invitations i
    WHERE i.user_id=p_user_id AND i.status='accepted'
  ) AND coalesce((
    SELECT i.status IN ('revoked','expired') FROM newsroom_security.staff_invitations i
    WHERE i.user_id=p_user_id AND i.account_was_existing IS FALSE
    ORDER BY i.invited_at DESC,i.id DESC LIMIT 1
  ),false);
$$;
REVOKE ALL ON FUNCTION public.prime_media_staff_reinvite_eligible(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prime_media_staff_reinvite_eligible(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.prime_media_prepare_staff_reinvitation(p_admin_id uuid,p_user_id uuid,p_email text,p_role text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_result jsonb;
BEGIN
  PERFORM public.prime_media_assert_staff_admin(p_admin_id);
  PERFORM pg_advisory_xact_lock(hashtextextended(lower(btrim(p_email)),0));
  PERFORM 1 FROM newsroom_security.staff_account_controls c WHERE c.user_id=p_user_id FOR UPDATE;
  IF NOT public.prime_media_staff_reinvite_eligible(p_user_id) THEN
    RAISE EXCEPTION 'Only unaccepted, previously expired or revoked first-time staff invitations can be reissued' USING ERRCODE='42501';
  END IF;
  v_result:=public.admin_record_staff_invitation_v2(p_user_id,p_email,p_role,p_admin_id,false);
  IF v_result->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Could not reserve a new invitation'; END IF;
  UPDATE newsroom_security.staff_account_controls SET reason='Pending staff invitation',changed_by=p_admin_id,changed_at=now()
  WHERE user_id=p_user_id AND status='paused';
  RETURN v_result;
END;
$$;
REVOKE ALL ON FUNCTION public.prime_media_prepare_staff_reinvitation(uuid,uuid,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prime_media_prepare_staff_reinvitation(uuid,uuid,text,text) TO service_role;

-- Authenticated recipients receive only the kind of their own valid, email-verified invitation.
CREATE OR REPLACE FUNCTION public.staff_pending_invitation_kind()
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE WHEN i.account_was_existing THEN 'existing' ELSE 'new' END
  FROM newsroom_security.staff_invitations i JOIN auth.users u ON u.id=auth.uid()
  LEFT JOIN public.profiles p ON p.id=u.id
  WHERE (i.user_id=u.id OR i.user_id IS NULL) AND lower(btrim(i.email))=lower(btrim(u.email))
    AND u.email_confirmed_at IS NOT NULL AND NOT coalesce((to_jsonb(u)->>'is_anonymous')::boolean,false)
    AND i.status='pending' AND i.expires_at>now() AND i.role IN ('writer','editor','subadmin')
    AND coalesce(p.role,'')<>'admin' ORDER BY i.expires_at DESC LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.staff_pending_invitation_kind() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.staff_pending_invitation_kind() TO authenticated;
CREATE OR REPLACE FUNCTION public.staff_check_pending_invitation()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.staff_pending_invitation_kind() IS NOT NULL;
$$;
REVOKE ALL ON FUNCTION public.staff_check_pending_invitation() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.staff_check_pending_invitation() TO authenticated;

-- Retain the deployed acceptance transaction but require verified, non-anonymous identity.
DO $accept$
DECLARE v_def text; v_anchor text := 'where u.id = v_user_id;';
BEGIN
  SELECT pg_get_functiondef('public.staff_mark_invitation_accepted()'::regprocedure) INTO v_def;
  IF v_def IS NULL OR (length(v_def)-length(replace(v_def,v_anchor,'')))/length(v_anchor) <> 1 THEN
    RAISE EXCEPTION 'Unexpected invitation acceptance definition; no changes applied';
  END IF;
  v_def:=replace(v_def,v_anchor,$identity$where u.id = v_user_id
    and u.email_confirmed_at is not null
    and not coalesce((to_jsonb(u)->>'is_anonymous')::boolean,false);$identity$);
  EXECUTE v_def;
END;
$accept$;

-- Server-only account resolution by actual Auth email; do not trust a stale profile email.
CREATE OR REPLACE FUNCTION public.prime_media_find_staff_invitation_account(p_admin_id uuid,p_email text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_account jsonb; v_matches integer;
BEGIN
  PERFORM public.prime_media_assert_staff_admin(p_admin_id);
  SELECT count(*) INTO v_matches FROM auth.users u WHERE lower(btrim(u.email))=lower(btrim(p_email));
  IF v_matches>1 THEN RAISE EXCEPTION 'Ambiguous authentication email; administrator reconciliation required'; END IF;
  SELECT jsonb_build_object('id',u.id,'role',p.role,'is_anonymous',coalesce((to_jsonb(u)->>'is_anonymous')::boolean,false),
    'auth_banned',coalesce(u.banned_until>now(),false),
    'reinvite_eligible',public.prime_media_staff_reinvite_eligible(u.id),
    'initial_invitation_incomplete', NOT public.prime_media_staff_can_reactivate(u.id) AND EXISTS (
      SELECT 1 FROM newsroom_security.staff_invitations i WHERE i.user_id=u.id AND i.account_was_existing IS FALSE
      AND i.status IN ('pending','expired','revoked')
    )) INTO v_account
  FROM auth.users u LEFT JOIN public.profiles p ON p.id=u.id
  WHERE lower(btrim(u.email))=lower(btrim(p_email));
  RETURN v_account;
END;
$$;
REVOKE ALL ON FUNCTION public.prime_media_find_staff_invitation_account(uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prime_media_find_staff_invitation_account(uuid,text) TO service_role;

CREATE OR REPLACE FUNCTION public.prime_media_guard_staff_role_identity()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF new.role IS DISTINCT FROM old.role AND new.role IN ('writer','editor','subadmin','admin')
    AND NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id=new.id
      AND NOT coalesce((to_jsonb(u)->>'is_anonymous')::boolean,false)
      AND nullif(btrim(u.email),'') IS NOT NULL AND u.email_confirmed_at IS NOT NULL) THEN
    RAISE EXCEPTION 'A verified staff email account is required for a role change' USING ERRCODE='42501';
  END IF;
  RETURN new;
END;
$$;
REVOKE ALL ON FUNCTION public.prime_media_guard_staff_role_identity() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS prime_media_guard_staff_role_identity ON public.profiles;
CREATE TRIGGER prime_media_guard_staff_role_identity BEFORE UPDATE OF role ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.prime_media_guard_staff_role_identity();

-- Private publisher setting is managed by the existing protected settings workflow.
ALTER TABLE public.newsroom_automation_settings
  ADD COLUMN IF NOT EXISTS automated_publisher_name text NOT NULL DEFAULT 'Prime Media Editorial Desk';
ALTER TABLE public.newsroom_automation_settings
  ADD CONSTRAINT prime_media_automated_publisher_name_check CHECK (
    char_length(btrim(automated_publisher_name)) BETWEEN 1 AND 100
    AND automated_publisher_name !~ '[[:cntrl:]]'
  );
COMMENT ON COLUMN public.newsroom_automation_settings.automated_publisher_name IS
  'Public display byline for future system-authorized articles, not a staff identity or approval actor.';

CREATE OR REPLACE FUNCTION public.prime_media_guard_automated_publisher_name()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF new.automated_publisher_name IS DISTINCT FROM old.automated_publisher_name THEN
    IF auth.role() IS DISTINCT FROM 'service_role' AND NOT coalesce(public.prime_newsroom_is_admin(),false) THEN
      RAISE EXCEPTION 'Administrator required to change the automated publisher name' USING ERRCODE='42501';
    END IF;
    new.automated_publisher_name:=btrim(new.automated_publisher_name);
  END IF;
  RETURN new;
END;
$$;
REVOKE ALL ON FUNCTION public.prime_media_guard_automated_publisher_name() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS prime_media_guard_automated_publisher_name ON public.newsroom_automation_settings;
CREATE TRIGGER prime_media_guard_automated_publisher_name BEFORE UPDATE OF automated_publisher_name
ON public.newsroom_automation_settings FOR EACH ROW EXECUTE FUNCTION public.prime_media_guard_automated_publisher_name();

-- Preserve the latest deployed authorizer including all evidence, rights, image,
-- and content-hash safeguards. Stamp the byline *before* the approved fingerprint.
-- Abort this whole migration if the live function differs at the intended seam.
DO $patch$
DECLARE v_def text; v_anchor text := 'v_hash := public.newsroom_article_content_hash(v_article);';
BEGIN
  SELECT pg_get_functiondef('public.newsroom_authorize_automated_publication(text,uuid,text,jsonb,timestamp with time zone)'::regprocedure) INTO v_def;
  IF v_def IS NULL OR (length(v_def)-length(replace(v_def,v_anchor,'')))/length(v_anchor) <> 1 THEN
    RAISE EXCEPTION 'Unexpected live automated authorizer definition; no changes applied';
  END IF;
  EXECUTE replace(v_def,v_anchor,$byline$
  -- Only a system-authorized draft receives the configured publication byline.
  -- Human-approved articles and historical public articles are not modified.
  UPDATE public.articles SET author_name=btrim(v_settings.automated_publisher_name)
  WHERE id::text=p_article_id AND status='draft'
    AND author_name IS DISTINCT FROM btrim(v_settings.automated_publisher_name)
  RETURNING * INTO v_article;
  IF NOT FOUND THEN
    SELECT * INTO STRICT v_article FROM public.articles WHERE id::text=p_article_id AND status='draft';
  END IF;
  v_hash := public.newsroom_article_content_hash(v_article);
$byline$);
END;
$patch$;
REVOKE ALL ON FUNCTION public.newsroom_authorize_automated_publication(text,uuid,text,jsonb,timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.newsroom_authorize_automated_publication(text,uuid,text,jsonb,timestamptz) TO service_role;

-- Close the independent RSS switch dependency at the authorizer, not the readiness gates.
-- Preparation and publication may be enabled while RSS collection is disabled.
DO $rss$
DECLARE v_def text; v_old text := 'or v_settings.automation_enabled is distinct from true';
BEGIN
  SELECT pg_get_functiondef('public.newsroom_authorize_automated_publication(text,uuid,text,jsonb,timestamp with time zone)'::regprocedure) INTO v_def;
  IF strpos(v_def,v_old)>0 THEN EXECUTE replace(v_def,v_old,''); END IF;
END;
$rss$;

NOTIFY pgrst, 'reload schema';
COMMIT;
