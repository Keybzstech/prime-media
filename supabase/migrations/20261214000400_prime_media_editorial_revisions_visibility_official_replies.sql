BEGIN;

-- Prime Media 2.0: additive publication experience upgrade.
-- Adds controlled published-article revisions, public visibility controls,
-- and authenticated newsroom replies to reader comments. Existing article rows,
-- staff accounts, permissions, RSS configuration and media objects are retained.

DO $preflight$
DECLARE
  v_function_oid oid;
  v_security_definer boolean;
  v_configuration text[];
BEGIN
  IF to_regclass('public.articles') IS NULL THEN
    RAISE EXCEPTION 'Required table public.articles is missing.';
  END IF;
  IF to_regclass('public.article_comments') IS NULL THEN
    RAISE EXCEPTION 'Required table public.article_comments is missing; inspect the live schema before applying this migration.';
  END IF;
  IF to_regprocedure('public.newsroom_has_permission(text)') IS NULL
     OR to_regprocedure('public.newsroom_account_is_active()') IS NULL THEN
    RAISE EXCEPTION 'Required newsroom permission functions are missing. Apply/reconcile the staff permission migrations first.';
  END IF;
  SELECT p.oid, p.prosecdef, p.proconfig
    INTO v_function_oid, v_security_definer, v_configuration
  FROM pg_catalog.pg_proc p
  JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = 'newsroom_account_is_active'
    AND pg_catalog.pg_get_function_identity_arguments(p.oid) = '';
  IF v_function_oid IS NULL OR v_security_definer IS DISTINCT FROM true
     OR NOT COALESCE(v_configuration @> ARRAY['search_path=""']::text[], false) THEN
    RAISE EXCEPTION 'The public visibility policy requires newsroom_account_is_active() to be SECURITY DEFINER with an empty search_path.';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_class c
    WHERE c.oid = 'public.articles'::regclass AND c.relrowsecurity
  ) THEN
    RAISE EXCEPTION 'RLS is not enabled on public.articles. Do not apply visibility controls until the current article policies are inspected.';
  END IF;
  IF (
    SELECT count(*) FROM information_schema.columns
    WHERE table_schema='public' AND table_name='articles'
      AND column_name = ANY(ARRAY[
        'id','title','slug','category','summary','body','author_name',
        'hero_image','hero_image_media_id','hero_image_alt','hero_image_caption',
        'hero_image_credit','hero_image_license','hero_image_source','video_url',
        'featured','breaking','tags','seo_title','seo_description','updated_at'
      ])
  ) <> 21 THEN
    RAISE EXCEPTION 'The live articles table does not match the expected 21-column editorial contract.';
  END IF;
  IF (
    SELECT count(*) FROM information_schema.columns
    WHERE table_schema='public' AND table_name='article_comments'
      AND column_name = ANY(ARRAY['id','article_id','status'])
  ) <> 3 THEN
    RAISE EXCEPTION 'The live article_comments table does not match the required id/article_id/status contract.';
  END IF;
  IF (SELECT udt_name FROM information_schema.columns WHERE table_schema='public' AND table_name='articles' AND column_name='id') <> 'uuid'
     OR (SELECT udt_name FROM information_schema.columns WHERE table_schema='public' AND table_name='articles' AND column_name='hero_image_media_id') <> 'uuid'
     OR (SELECT udt_name FROM information_schema.columns WHERE table_schema='public' AND table_name='articles' AND column_name='tags') <> '_text' THEN
    RAISE EXCEPTION 'The live articles table uses unexpected ID, media-ID or tags data types. Inspect the schema before applying this migration.';
  END IF;
END;
$preflight$;

-- ---------------------------------------------------------------------------
-- 1. Public visibility. Existing articles remain visible by default.
-- ---------------------------------------------------------------------------
ALTER TABLE public.articles
  ADD COLUMN IF NOT EXISTS is_public boolean NOT NULL DEFAULT true;

-- The restrictive public-visibility policy calls this predicate for anonymous
-- reads. Grant its narrowly scoped boolean result before installing that policy,
-- so there is no interval in which public article reads fail with EXECUTE denial.
REVOKE ALL ON FUNCTION public.newsroom_account_is_active() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.newsroom_account_is_active() FROM anon;
GRANT EXECUTE ON FUNCTION public.newsroom_account_is_active() TO anon, authenticated;

COMMENT ON COLUMN public.articles.is_public IS
  'Controls public visibility independently of publication status. Hidden articles remain stored and visible to active newsroom staff.';

CREATE TABLE IF NOT EXISTS public.newsroom_article_visibility_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  article_id text NOT NULL,
  was_public boolean NOT NULL,
  is_public boolean NOT NULL,
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 3 AND 500),
  actor_id uuid REFERENCES auth.users(id) ON DELETE RESTRICT,
  occurred_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.newsroom_article_visibility_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.newsroom_article_visibility_audit FROM PUBLIC, anon, authenticated, service_role;

DROP POLICY IF EXISTS prime_media_article_public_visibility_guard ON public.articles;
CREATE POLICY prime_media_article_public_visibility_guard
ON public.articles
AS RESTRICTIVE
FOR SELECT
TO anon, authenticated
USING (
  COALESCE(is_public, true)
  OR (
    auth.uid() IS NOT NULL
    AND COALESCE(public.newsroom_account_is_active(), false)
  )
);

CREATE OR REPLACE FUNCTION public.prime_media_set_article_visibility(
  p_article_id uuid,
  p_is_public boolean,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_old boolean;
  v_status text;
BEGIN
  IF auth.uid() IS NULL OR NOT COALESCE(public.newsroom_account_is_active(), false)
     OR NOT public.newsroom_has_permission('publish_articles') THEN
    RAISE EXCEPTION 'Article visibility permission required' USING ERRCODE='42501';
  END IF;
  IF p_article_id IS NULL OR p_is_public IS NULL
     OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'Article, visibility value and a 3–500 character reason are required' USING ERRCODE='22023';
  END IF;

  SELECT a.is_public, a.status::text
    INTO v_old, v_status
  FROM public.articles a
  WHERE a.id = p_article_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Article not found'; END IF;
  IF v_status <> 'published' THEN
    RAISE EXCEPTION 'Visibility can only be changed for published articles';
  END IF;
  IF v_old IS NOT DISTINCT FROM p_is_public THEN
    RETURN jsonb_build_object('ok',true,'changed',false,'is_public',v_old);
  END IF;

  UPDATE public.articles SET is_public=p_is_public WHERE id=p_article_id;
  INSERT INTO public.newsroom_article_visibility_audit(
    article_id,was_public,is_public,reason,actor_id
  ) VALUES (p_article_id::text,v_old,p_is_public,btrim(p_reason),auth.uid());

  RETURN jsonb_build_object('ok',true,'changed',true,'is_public',p_is_public);
END;
$function$;
REVOKE ALL ON FUNCTION public.prime_media_set_article_visibility(uuid,boolean,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.prime_media_set_article_visibility(uuid,boolean,text) TO authenticated;

-- ---------------------------------------------------------------------------
-- 2. Published-article revision workflow. Public article rows are changed only
-- after a separate authorised approval and a stale-content fingerprint check.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.newsroom_article_content_revisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  article_id uuid NOT NULL REFERENCES public.articles(id) ON DELETE RESTRICT,
  base_fingerprint text NOT NULL CHECK (length(base_fingerprint)=32),
  base_content jsonb NOT NULL CHECK (jsonb_typeof(base_content)='object'),
  content jsonb NOT NULL CHECK (jsonb_typeof(content)='object'),
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft','submitted','changes_requested','approved','cancelled')),
  created_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  reviewed_by uuid REFERENCES auth.users(id) ON DELETE RESTRICT,
  review_note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  submitted_at timestamptz,
  reviewed_at timestamptz
);
CREATE INDEX IF NOT EXISTS newsroom_article_content_revisions_status_idx
  ON public.newsroom_article_content_revisions(status,submitted_at DESC);
CREATE INDEX IF NOT EXISTS newsroom_article_content_revisions_article_idx
  ON public.newsroom_article_content_revisions(article_id,created_at DESC);
ALTER TABLE public.newsroom_article_content_revisions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.newsroom_article_content_revisions FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.pm_article_editable_snapshot(p_article_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT jsonb_build_object(
    'title',a.title,
    'slug',a.slug,
    'category',a.category,
    'summary',a.summary,
    'body',a.body,
    'author_name',a.author_name,
    'hero_image',a.hero_image,
    'hero_image_media_id',a.hero_image_media_id,
    'hero_image_alt',a.hero_image_alt,
    'hero_image_caption',a.hero_image_caption,
    'hero_image_credit',a.hero_image_credit,
    'hero_image_license',a.hero_image_license,
    'hero_image_source',a.hero_image_source,
    'video_url',a.video_url,
    'featured',a.featured,
    'breaking',a.breaking,
    'tags',to_jsonb(a.tags),
    'seo_title',a.seo_title,
    'seo_description',a.seo_description
  )
  FROM public.articles a
  WHERE a.id=p_article_id;
$function$;
REVOKE ALL ON FUNCTION private.pm_article_editable_snapshot(uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.prime_media_create_article_revision(p_article_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_content jsonb;
  v_id uuid;
  v_status text;
BEGIN
  IF auth.uid() IS NULL OR NOT COALESCE(public.newsroom_account_is_active(),false)
     OR NOT public.newsroom_has_permission('edit_articles') THEN
    RAISE EXCEPTION 'Article editing permission required' USING ERRCODE='42501';
  END IF;
  SELECT a.status::text INTO v_status FROM public.articles a WHERE a.id=p_article_id FOR UPDATE;
  IF NOT FOUND OR v_status <> 'published' THEN
    RAISE EXCEPTION 'Only an existing published article can receive a private revision';
  END IF;
  v_content := private.pm_article_editable_snapshot(p_article_id);
  IF v_content IS NULL THEN RAISE EXCEPTION 'Could not snapshot the published article'; END IF;
  INSERT INTO public.newsroom_article_content_revisions(
    article_id,base_fingerprint,base_content,content,created_by
  ) VALUES (
    p_article_id,md5(v_content::text),v_content,v_content,auth.uid()
  ) RETURNING id INTO v_id;
  RETURN jsonb_build_object('ok',true,'revision_id',v_id,'content',v_content);
END;
$function$;

CREATE OR REPLACE FUNCTION public.prime_media_save_article_revision(
  p_revision_id uuid,
  p_content jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE v_revision public.newsroom_article_content_revisions%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR NOT COALESCE(public.newsroom_account_is_active(),false)
     OR NOT public.newsroom_has_permission('edit_articles') THEN
    RAISE EXCEPTION 'Article editing permission required' USING ERRCODE='42501';
  END IF;
  IF p_content IS NULL OR jsonb_typeof(p_content)<>'object'
     OR octet_length(p_content::text)>250000 THEN
    RAISE EXCEPTION 'Revision content must be an object no larger than 250 KB' USING ERRCODE='22023';
  END IF;
  IF length(btrim(COALESCE(p_content->>'title',''))) NOT BETWEEN 5 AND 180
     OR length(btrim(COALESCE(p_content->>'slug',''))) NOT BETWEEN 3 AND 180
     OR (p_content->>'slug') !~ '^[a-z0-9]+(-[a-z0-9]+)*$'
     OR length(btrim(COALESCE(p_content->>'summary',''))) > 1000
     OR length(COALESCE(p_content->>'body','')) < 20 THEN
    RAISE EXCEPTION 'Headline, URL slug, summary or article body failed validation' USING ERRCODE='22023';
  END IF;
  IF COALESCE(p_content->>'hero_image','')<>'' AND p_content->>'hero_image' !~ '^https://[^[:space:]]+$' THEN
    RAISE EXCEPTION 'Featured image must use a valid HTTPS URL' USING ERRCODE='22023';
  END IF;
  IF jsonb_typeof(p_content->'tags') IS NOT NULL AND jsonb_typeof(p_content->'tags') NOT IN ('array','null') THEN
    RAISE EXCEPTION 'Article tags must be an array' USING ERRCODE='22023';
  END IF;

  SELECT * INTO v_revision FROM public.newsroom_article_content_revisions
  WHERE id=p_revision_id FOR UPDATE;
  IF NOT FOUND OR v_revision.created_by<>auth.uid() AND NOT public.prime_newsroom_is_admin() THEN
    RAISE EXCEPTION 'Revision not found or not owned by this editor' USING ERRCODE='42501';
  END IF;
  IF v_revision.status NOT IN ('draft','changes_requested') THEN
    RAISE EXCEPTION 'Only a draft or returned revision can be edited';
  END IF;
  IF EXISTS (SELECT 1 FROM public.articles a WHERE a.slug=btrim(p_content->>'slug') AND a.id<>v_revision.article_id) THEN
    RAISE EXCEPTION 'This article URL slug is already in use' USING ERRCODE='23505';
  END IF;
  UPDATE public.newsroom_article_content_revisions
  SET content=p_content,status='draft',review_note=NULL,updated_at=now()
  WHERE id=p_revision_id;
  RETURN jsonb_build_object('ok',true,'revision_id',p_revision_id,'status','draft');
END;
$function$;

CREATE OR REPLACE FUNCTION public.prime_media_submit_article_revision(p_revision_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE v_revision public.newsroom_article_content_revisions%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR NOT COALESCE(public.newsroom_account_is_active(),false)
     OR NOT public.newsroom_has_permission('edit_articles') THEN
    RAISE EXCEPTION 'Article editing permission required' USING ERRCODE='42501';
  END IF;
  SELECT * INTO v_revision FROM public.newsroom_article_content_revisions WHERE id=p_revision_id FOR UPDATE;
  IF NOT FOUND OR (v_revision.created_by<>auth.uid() AND NOT public.prime_newsroom_is_admin()) THEN
    RAISE EXCEPTION 'Revision not found or not owned by this editor' USING ERRCODE='42501';
  END IF;
  IF v_revision.status NOT IN ('draft','changes_requested') THEN
    RAISE EXCEPTION 'Revision is not ready for submission';
  END IF;
  UPDATE public.newsroom_article_content_revisions
  SET status='submitted',submitted_at=now(),updated_at=now()
  WHERE id=p_revision_id;
  INSERT INTO public.newsroom_editorial_audit_events(
    article_id,event_type,details,content_fingerprint,actor_id,actor_kind
  ) VALUES (
    v_revision.article_id::text,'editorial_submitted',
    jsonb_build_object('kind','published_article_revision','revision_id',p_revision_id),
    md5(v_revision.content::text),auth.uid(),'user'
  );
  RETURN jsonb_build_object('ok',true,'revision_id',p_revision_id,'status','submitted');
END;
$function$;

CREATE OR REPLACE FUNCTION public.prime_media_list_article_revisions(p_status text DEFAULT 'submitted')
RETURNS TABLE(
  id uuid,article_id uuid,article_title text,status text,created_by uuid,
  created_at timestamptz,submitted_at timestamptz,review_note text,content jsonb
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF auth.uid() IS NULL OR NOT COALESCE(public.newsroom_account_is_active(),false)
     OR NOT public.newsroom_has_permission('review_articles') THEN
    RAISE EXCEPTION 'Editorial review permission required' USING ERRCODE='42501';
  END IF;
  RETURN QUERY
  SELECT r.id,r.article_id,a.title,r.status,r.created_by,r.created_at,
         r.submitted_at,r.review_note,r.content
  FROM public.newsroom_article_content_revisions r
  JOIN public.articles a ON a.id=r.article_id
  WHERE (p_status IS NULL OR p_status='all' OR r.status=p_status)
  ORDER BY r.submitted_at DESC NULLS LAST,r.created_at DESC
  LIMIT 200;
END;
$function$;

CREATE OR REPLACE FUNCTION public.prime_media_review_article_revision(
  p_revision_id uuid,
  p_decision text,
  p_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_revision public.newsroom_article_content_revisions%ROWTYPE;
  v_current jsonb;
  v_content jsonb;
  v_actor uuid := auth.uid();
BEGIN
  IF v_actor IS NULL OR NOT COALESCE(public.newsroom_account_is_active(),false)
     OR NOT public.newsroom_has_permission('review_articles') THEN
    RAISE EXCEPTION 'Editorial review permission required' USING ERRCODE='42501';
  END IF;
  IF p_decision IS NULL OR p_decision NOT IN ('approved','changes_requested') THEN
    RAISE EXCEPTION 'Decision must be approved or changes_requested' USING ERRCODE='22023';
  END IF;
  IF p_decision='approved' AND NOT public.newsroom_has_permission('approve_articles') THEN
    RAISE EXCEPTION 'Article approval permission required' USING ERRCODE='42501';
  END IF;
  IF p_note IS NOT NULL AND length(p_note)>1000 THEN
    RAISE EXCEPTION 'Review note cannot exceed 1,000 characters' USING ERRCODE='22023';
  END IF;

  SELECT * INTO v_revision FROM public.newsroom_article_content_revisions
  WHERE id=p_revision_id FOR UPDATE;
  IF NOT FOUND OR v_revision.status<>'submitted' THEN
    RAISE EXCEPTION 'Submitted revision not found';
  END IF;
  IF v_revision.created_by=v_actor AND NOT public.prime_newsroom_is_admin() THEN
    RAISE EXCEPTION 'The revision author cannot approve their own revision' USING ERRCODE='42501';
  END IF;
  IF p_decision='changes_requested' THEN
    IF length(btrim(COALESCE(p_note,'')))<10 THEN
      RAISE EXCEPTION 'Explain requested changes in at least 10 characters' USING ERRCODE='22023';
    END IF;
    UPDATE public.newsroom_article_content_revisions
    SET status='changes_requested',reviewed_by=v_actor,reviewed_at=now(),review_note=btrim(p_note),updated_at=now()
    WHERE id=p_revision_id;
    INSERT INTO public.newsroom_editorial_audit_events(article_id,event_type,details,actor_id,actor_kind)
    VALUES(v_revision.article_id::text,'editorial_changes_requested',jsonb_build_object('kind','published_article_revision','revision_id',p_revision_id),v_actor,'user');
    RETURN jsonb_build_object('ok',true,'status','changes_requested');
  END IF;

  PERFORM 1 FROM public.articles a WHERE a.id=v_revision.article_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'The published article no longer exists'; END IF;
  v_current := private.pm_article_editable_snapshot(v_revision.article_id);
  IF v_current IS NULL OR md5(v_current::text)<>v_revision.base_fingerprint THEN
    RAISE EXCEPTION 'The published article changed after this revision was started. Create a fresh revision to avoid overwriting newer work.';
  END IF;
  v_content := v_revision.content;
  IF EXISTS (SELECT 1 FROM public.articles a WHERE a.slug=btrim(v_content->>'slug') AND a.id<>v_revision.article_id) THEN
    RAISE EXCEPTION 'The revision URL slug is now in use by another article';
  END IF;

  -- Keep the existing publication state and publication timestamp. The
  -- featured-image column is only updated when a non-empty replacement exists,
  -- so existing image-less legacy stories are not blocked by the publish guard.
  UPDATE public.articles a SET
    title=btrim(v_content->>'title'),
    slug=btrim(v_content->>'slug'),
    category=COALESCE(NULLIF(btrim(v_content->>'category'),''),'News'),
    summary=COALESCE(v_content->>'summary',''),
    body=v_content->>'body',
    author_name=COALESCE(NULLIF(btrim(v_content->>'author_name'),''),'Prime Media Editorial Desk'),
    hero_image_media_id=NULLIF(v_content->>'hero_image_media_id','')::uuid,
    hero_image_alt=NULLIF(v_content->>'hero_image_alt',''),
    hero_image_caption=NULLIF(v_content->>'hero_image_caption',''),
    hero_image_credit=NULLIF(v_content->>'hero_image_credit',''),
    hero_image_license=NULLIF(v_content->>'hero_image_license',''),
    hero_image_source=NULLIF(v_content->>'hero_image_source',''),
    video_url=NULLIF(v_content->>'video_url',''),
    featured=COALESCE((v_content->>'featured')::boolean,false),
    breaking=COALESCE((v_content->>'breaking')::boolean,false),
    tags=CASE WHEN jsonb_typeof(v_content->'tags')='array'
      THEN ARRAY(SELECT jsonb_array_elements_text(v_content->'tags')) ELSE ARRAY[]::text[] END,
    seo_title=NULLIF(v_content->>'seo_title',''),
    seo_description=NULLIF(v_content->>'seo_description',''),
    updated_at=now()
  WHERE a.id=v_revision.article_id;

  IF NULLIF(v_content->>'hero_image','') IS NOT NULL THEN
    UPDATE public.articles SET hero_image=v_content->>'hero_image' WHERE id=v_revision.article_id;
  END IF;

  UPDATE public.newsroom_article_content_revisions
  SET status='approved',reviewed_by=v_actor,reviewed_at=now(),review_note=NULLIF(btrim(COALESCE(p_note,'')),''),updated_at=now()
  WHERE id=p_revision_id;
  INSERT INTO public.newsroom_editorial_audit_events(
    article_id,event_type,details,content_fingerprint,actor_id,actor_kind
  ) VALUES (
    v_revision.article_id::text,'editorial_approved',
    jsonb_build_object('kind','published_article_revision','revision_id',p_revision_id),
    md5(v_content::text),v_actor,'user'
  );
  RETURN jsonb_build_object('ok',true,'status','approved','article_id',v_revision.article_id);
END;
$function$;

REVOKE ALL ON FUNCTION public.prime_media_create_article_revision(uuid) FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION public.prime_media_save_article_revision(uuid,jsonb) FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION public.prime_media_submit_article_revision(uuid) FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION public.prime_media_list_article_revisions(text) FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION public.prime_media_review_article_revision(uuid,text,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.prime_media_create_article_revision(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.prime_media_save_article_revision(uuid,jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.prime_media_submit_article_revision(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.prime_media_list_article_revisions(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.prime_media_review_article_revision(uuid,text,text) TO authenticated;

-- ---------------------------------------------------------------------------
-- 3. Official newsroom replies. Staff identity stays private; public output
-- exposes only the publication label, reply text and timestamps.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.newsroom_official_comment_replies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  comment_id text NOT NULL CHECK (length(btrim(comment_id)) BETWEEN 1 AND 160),
  article_id text NOT NULL CHECK (length(btrim(article_id)) BETWEEN 1 AND 160),
  reply text NOT NULL CHECK (length(btrim(reply)) BETWEEN 3 AND 2000),
  author_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'published' CHECK (status IN ('published','retracted')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS newsroom_official_comment_replies_article_idx
  ON public.newsroom_official_comment_replies(article_id,created_at);
CREATE INDEX IF NOT EXISTS newsroom_official_comment_replies_comment_idx
  ON public.newsroom_official_comment_replies(comment_id,created_at);
ALTER TABLE public.newsroom_official_comment_replies ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.newsroom_official_comment_replies FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.prime_media_reply_to_reader_comment(
  p_comment_id text,
  p_reply text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE v_article_id text; v_reply_id uuid;
BEGIN
  IF auth.uid() IS NULL OR NOT COALESCE(public.newsroom_account_is_active(),false)
     OR NOT public.newsroom_has_permission('review_articles') THEN
    RAISE EXCEPTION 'Editorial comment-reply permission required' USING ERRCODE='42501';
  END IF;
  IF p_comment_id IS NULL OR length(btrim(p_comment_id)) NOT BETWEEN 1 AND 160
     OR p_reply IS NULL OR length(btrim(p_reply)) NOT BETWEEN 3 AND 2000 THEN
    RAISE EXCEPTION 'A valid comment and a 3–2,000 character reply are required' USING ERRCODE='22023';
  END IF;
  SELECT c.article_id::text INTO v_article_id
  FROM public.article_comments c
  WHERE c.id::text=btrim(p_comment_id) AND c.status='approved';
  IF v_article_id IS NULL THEN RAISE EXCEPTION 'Approved reader comment not found'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.articles a
    WHERE a.id::text=v_article_id AND a.status='published' AND a.is_public=true
  ) THEN RAISE EXCEPTION 'The linked article is not publicly visible'; END IF;
  INSERT INTO public.newsroom_official_comment_replies(comment_id,article_id,reply,author_id)
  VALUES(btrim(p_comment_id),v_article_id,btrim(p_reply),auth.uid())
  RETURNING id INTO v_reply_id;
  RETURN jsonb_build_object('ok',true,'reply_id',v_reply_id);
END;
$function$;

CREATE OR REPLACE FUNCTION public.prime_media_public_comment_replies(p_article_id text)
RETURNS TABLE(id uuid,comment_id text,reply text,created_at timestamptz,author_label text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF p_article_id IS NULL OR length(btrim(p_article_id)) NOT BETWEEN 1 AND 160 THEN
    RAISE EXCEPTION 'A valid article ID is required' USING ERRCODE='22023';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.articles a
    WHERE a.id::text=btrim(p_article_id) AND a.status='published' AND a.is_public=true
  ) THEN RETURN; END IF;
  RETURN QUERY
  SELECT r.id,r.comment_id,r.reply,r.created_at,'Prime Media Editorial Desk'::text
  FROM public.newsroom_official_comment_replies r
  WHERE r.article_id=btrim(p_article_id) AND r.status='published'
    AND EXISTS (
      SELECT 1 FROM public.article_comments c
      WHERE c.id::text=r.comment_id AND c.status='approved'
    )
  ORDER BY r.created_at ASC
  LIMIT 500;
END;
$function$;

REVOKE ALL ON FUNCTION public.prime_media_reply_to_reader_comment(text,text) FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION public.prime_media_public_comment_replies(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.prime_media_reply_to_reader_comment(text,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.prime_media_public_comment_replies(text) TO anon,authenticated;

COMMENT ON TABLE public.newsroom_article_content_revisions IS
  'Private draft revisions of already-published articles. Article content is changed only after an authorised reviewer approves a non-stale revision.';
COMMENT ON TABLE public.newsroom_official_comment_replies IS
  'Official newsroom responses to approved reader comments. Staff identity is private and never returned by the public RPC.';
COMMENT ON FUNCTION public.prime_media_set_article_visibility(uuid,boolean,text) IS
  'Admin/editor-authorised hide/show control for published articles. Hidden records remain available to active newsroom staff.';

NOTIFY pgrst,'reload schema';
COMMIT;
