-- Align public article RPCs with the complete-public-article RLS predicate.
-- This migration was applied to the connected project through the Supabase
-- integration. CREATE OR REPLACE preserves the existing EXECUTE grants.

CREATE OR REPLACE FUNCTION public.prime_media_public_article_gallery(p_article_id uuid)
RETURNS SETOF jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  a public.articles%ROWTYPE;
  item jsonb;
  mid uuid;
BEGIN
  SELECT *
  INTO a
  FROM public.articles
  WHERE id = p_article_id
    AND status = 'published'
    AND is_public IS TRUE
    AND published_at IS NOT NULL
    AND published_at <= now()
    AND length(btrim(coalesce(body, ''))) > 0;

  IF NOT FOUND OR jsonb_typeof(a.gallery) IS DISTINCT FROM 'array' THEN
    RETURN;
  END IF;

  FOR item IN
    SELECT value
    FROM jsonb_array_elements(a.gallery)
    LIMIT 3
  LOOP
    IF coalesce(item->>'id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      mid := (item->>'id')::uuid;
      IF mid IS DISTINCT FROM a.hero_image_media_id
         AND private.pm_gallery_snapshot(mid) = item THEN
        RETURN NEXT item;
      END IF;
    END IF;
  END LOOP;
END;
$function$;

CREATE OR REPLACE FUNCTION public.prime_media_public_comment_replies(p_article_id text)
RETURNS TABLE(
  id uuid,
  comment_id text,
  reply text,
  created_at timestamptz,
  author_label text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF p_article_id IS NULL OR length(btrim(p_article_id)) NOT BETWEEN 1 AND 160 THEN
    RAISE EXCEPTION 'A valid article ID is required' USING ERRCODE = '22023';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.articles a
    WHERE a.id::text = btrim(p_article_id)
      AND a.status = 'published'
      AND a.is_public IS TRUE
      AND a.published_at IS NOT NULL
      AND a.published_at <= now()
      AND length(btrim(coalesce(a.body, ''))) > 0
  ) THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT
    r.id,
    r.comment_id,
    r.reply,
    r.created_at,
    'Prime Media Editorial Desk'::text
  FROM public.newsroom_official_comment_replies r
  WHERE r.article_id = btrim(p_article_id)
    AND r.status = 'published'
    AND EXISTS (
      SELECT 1
      FROM public.article_comments c
      WHERE c.id::text = r.comment_id
        AND c.status = 'approved'
    )
  ORDER BY r.created_at ASC
  LIMIT 500;
END;
$function$;

CREATE OR REPLACE FUNCTION public.record_article_view(
  p_article_id text,
  p_visitor_id uuid,
  p_session_id uuid
)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  total_views bigint;
BEGIN
  IF p_article_id IS NULL
     OR p_visitor_id IS NULL
     OR p_session_id IS NULL THEN
    RETURN 0;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.articles
    WHERE id::text = p_article_id
      AND status = 'published'
      AND is_public IS TRUE
      AND published_at IS NOT NULL
      AND published_at <= now()
      AND length(btrim(coalesce(body, ''))) > 0
  ) THEN
    RETURN 0;
  END IF;

  INSERT INTO public.article_views (
    article_id,
    visitor_id,
    session_id
  )
  VALUES (
    p_article_id,
    p_visitor_id,
    p_session_id
  )
  ON CONFLICT (article_id, session_id)
  DO NOTHING;

  SELECT COUNT(*)
  INTO total_views
  FROM public.article_views
  WHERE article_id = p_article_id;

  RETURN total_views;
END;
$function$;

NOTIFY pgrst, 'reload schema';
