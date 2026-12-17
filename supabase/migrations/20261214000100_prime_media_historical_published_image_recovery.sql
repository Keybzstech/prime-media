-- Prime Media: non-destructive recovery of featured images for already-published articles.
-- Images are linked in a separate table so adding a photograph does not alter
-- article text, publication status, timestamps, content hashes or approvals.

BEGIN;

DO $preflight$
BEGIN
  IF to_regclass('public.articles') IS NULL
     OR to_regclass('public.newsroom_verified_media') IS NULL
     OR to_regclass('storage.objects') IS NULL
     OR to_regclass('storage.buckets') IS NULL THEN
    RAISE EXCEPTION 'Required article, verified-media or storage objects are missing.';
  END IF;

  IF to_regprocedure('public.prime_media_can_manage_images()') IS NULL THEN
    RAISE EXCEPTION 'Image-management permission function is missing. Apply the image-management authorization migration first.';
  END IF;
END;
$preflight$;

CREATE TABLE IF NOT EXISTS public.newsroom_article_media_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  article_id uuid NOT NULL
    REFERENCES public.articles(id) ON DELETE CASCADE,
  media_id uuid NOT NULL
    REFERENCES public.newsroom_verified_media(id) ON DELETE RESTRICT,
  is_active boolean NOT NULL DEFAULT true,
  attached_by uuid
    REFERENCES auth.users(id) ON DELETE SET NULL,
  attached_at timestamptz NOT NULL DEFAULT now(),
  attachment_note text NOT NULL DEFAULT
    'Historical published-article image recovery'
);

CREATE INDEX IF NOT EXISTS newsroom_article_media_links_article_idx
  ON public.newsroom_article_media_links(article_id, attached_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS newsroom_article_media_links_one_active_idx
  ON public.newsroom_article_media_links(article_id)
  WHERE is_active IS TRUE;

ALTER TABLE public.newsroom_article_media_links ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.newsroom_article_media_links FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.newsroom_article_media_links TO authenticated;

DROP POLICY IF EXISTS prime_historical_media_link_select
  ON public.newsroom_article_media_links;

CREATE POLICY prime_historical_media_link_select
  ON public.newsroom_article_media_links
  FOR SELECT TO authenticated
  USING (public.prime_media_can_manage_images());

-- Writes are available only through the checked SECURITY DEFINER RPC below.
REVOKE INSERT, UPDATE, DELETE ON public.newsroom_article_media_links
  FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.prime_media_attach_historical_article_image(
  p_article_id uuid,
  p_media_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_article public.articles%ROWTYPE;
  v_media public.newsroom_verified_media%ROWTYPE;
  v_result jsonb;
BEGIN
  IF auth.uid() IS NULL
     OR NOT coalesce(public.prime_media_can_manage_images(), false) THEN
    RAISE EXCEPTION 'Authorised newsroom image-management access is required.'
      USING ERRCODE = '42501';
  END IF;

  SELECT *
    INTO v_article
  FROM public.articles
  WHERE id = p_article_id
  FOR UPDATE;

  IF NOT FOUND OR v_article.status IS DISTINCT FROM 'published' THEN
    RAISE EXCEPTION 'Only an existing published article can receive a historical image.';
  END IF;

  -- Never overwrite an image already assigned through the normal article editor.
  IF nullif(btrim(coalesce(v_article.hero_image, '')), '') IS NOT NULL
     OR nullif(btrim(coalesce(v_article.featured_image, '')), '') IS NOT NULL
     OR v_article.hero_image_media_id IS NOT NULL THEN
    RAISE EXCEPTION 'The article already has an image reference. Refresh the recovery list.';
  END IF;

  SELECT *
    INTO v_media
  FROM public.newsroom_verified_media
  WHERE id = p_media_id
  FOR SHARE;

  IF NOT FOUND
     OR v_media.rights_status IS DISTINCT FROM 'verified'
     OR v_media.object_path IS DISTINCT FROM
        ('verified/' || v_media.sha256 || '.webp') THEN
    RAISE EXCEPTION 'The selected media is not a verified registered image.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM storage.objects o
    JOIN storage.buckets b ON b.id = o.bucket_id
    WHERE o.bucket_id = 'news-images'
      AND o.name = v_media.object_path
      AND b.public IS TRUE
  ) THEN
    RAISE EXCEPTION 'The verified image is not present in the public news-images storage bucket.';
  END IF;

  -- Keep previous attachment history; only the active link is replaced.
  UPDATE public.newsroom_article_media_links
  SET is_active = false
  WHERE article_id = p_article_id
    AND is_active IS TRUE;

  INSERT INTO public.newsroom_article_media_links (
    article_id,
    media_id,
    is_active,
    attached_by,
    attachment_note
  )
  VALUES (
    p_article_id,
    p_media_id,
    true,
    auth.uid(),
    'Historical published-article image recovery; article content and approval records unchanged'
  );

  SELECT jsonb_build_object(
    'article_id', p_article_id,
    'media_id', v_media.id,
    'object_path', v_media.object_path,
    'rights_status', v_media.rights_status
  )
  INTO v_result;

  RETURN v_result;
END;
$function$;

REVOKE ALL ON FUNCTION
  public.prime_media_attach_historical_article_image(uuid, uuid)
  FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION
  public.prime_media_attach_historical_article_image(uuid, uuid)
  TO authenticated;

CREATE OR REPLACE VIEW public.v_newsroom_public_article_featured_media
WITH (security_barrier = true)
AS
SELECT
  a.id AS article_id,
  m.object_path,
  coalesce(m.alt_text, m.title) AS alt_text,
  m.caption,
  m.credit,
  m.licence
FROM public.newsroom_article_media_links l
JOIN public.articles a
  ON a.id = l.article_id
JOIN public.newsroom_verified_media m
  ON m.id = l.media_id
JOIN storage.objects o
  ON o.bucket_id = 'news-images'
 AND o.name = m.object_path
JOIN storage.buckets b
  ON b.id = o.bucket_id
WHERE l.is_active IS TRUE
  AND a.status = 'published'
  AND m.rights_status = 'verified'
  AND b.public IS TRUE;

GRANT SELECT ON public.v_newsroom_public_article_featured_media
  TO anon, authenticated;

-- Admin workspace source: only published articles with no image in either
-- legacy image column, no media ID and no active historical media link.
CREATE OR REPLACE VIEW public.v_newsroom_articles_missing_featured_image
WITH (security_barrier = true)
AS
SELECT
  a.id,
  a.title,
  a.slug,
  a.category,
  a.tags,
  a.summary,
  a.excerpt,
  a.published_at,
  a.hero_image,
  a.featured_image,
  a.hero_image_media_id
FROM public.articles a
WHERE a.status = 'published'
  AND nullif(btrim(coalesce(a.hero_image, '')), '') IS NULL
  AND nullif(btrim(coalesce(a.featured_image, '')), '') IS NULL
  AND a.hero_image_media_id IS NULL
  AND NOT EXISTS (
    SELECT 1
    FROM public.newsroom_article_media_links l
    WHERE l.article_id = a.id
      AND l.is_active IS TRUE
  );

GRANT SELECT ON public.v_newsroom_articles_missing_featured_image
  TO authenticated;

COMMENT ON VIEW public.v_newsroom_articles_missing_featured_image IS
  'Admin workspace list of published articles without legacy image fields or an active verified historical media link.';

COMMENT ON TABLE public.newsroom_article_media_links IS
  'Append-only history of verified media linked to already-published articles without changing article content or publication approvals.';

COMMENT ON VIEW public.v_newsroom_public_article_featured_media IS
  'Public fallback image metadata for published articles. Exposes only active, verified media objects in the public news-images bucket.';

NOTIFY pgrst, 'reload schema';

COMMIT;
