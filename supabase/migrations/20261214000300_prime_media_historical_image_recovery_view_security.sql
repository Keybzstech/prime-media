-- Prime Media: harden historical-image recovery view access and preserve the deployed public-view shape.
-- The public media view keeps image_url in position 2 and appends object_path.
-- The recovery queue view is restricted server-side to authorised image managers.

BEGIN;

DO $preflight$
BEGIN
  IF to_regprocedure('public.prime_media_can_manage_images()') IS NULL THEN
    RAISE EXCEPTION 'Historical image recovery permission function is missing.';
  END IF;
  IF to_regclass('public.newsroom_article_media_links') IS NULL
     OR to_regclass('public.newsroom_verified_media') IS NULL
     OR to_regclass('storage.objects') IS NULL
     OR to_regclass('storage.buckets') IS NULL THEN
    RAISE EXCEPTION 'Historical image recovery dependencies are missing.';
  END IF;
END;
$preflight$;

-- Keep the exact existing output names and order:
-- article_id, image_url, alt_text, caption, credit, licence, object_path.
CREATE OR REPLACE VIEW public.v_newsroom_public_article_featured_media
WITH (security_barrier = true)
AS
SELECT
  a.id AS article_id,
  m.original_url AS image_url,
  coalesce(m.alt_text, m.title) AS alt_text,
  m.caption,
  m.credit,
  m.licence,
  m.object_path AS object_path
FROM public.newsroom_article_media_links l
JOIN public.articles a ON a.id = l.article_id
JOIN public.newsroom_verified_media m ON m.id = l.media_id
JOIN storage.objects o
  ON o.bucket_id = 'news-images'
 AND o.name = m.object_path
JOIN storage.buckets b ON b.id = o.bucket_id
WHERE l.is_active IS TRUE
  AND a.status = 'published'
  AND m.rights_status = 'verified'
  AND b.public IS TRUE;

GRANT SELECT ON public.v_newsroom_public_article_featured_media TO anon, authenticated;

-- This view contains unpublished recovery metadata (headline, summary, tags).
-- Do not rely on the dashboard's client-side permission check alone.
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
  )
  AND coalesce(public.prime_media_can_manage_images(), false);

REVOKE ALL ON public.v_newsroom_articles_missing_featured_image FROM PUBLIC, anon;
GRANT SELECT ON public.v_newsroom_articles_missing_featured_image TO authenticated;

COMMENT ON VIEW public.v_newsroom_articles_missing_featured_image IS
  'Authorised historical image recovery queue. Returns rows only when the caller passes prime_media_can_manage_images().';

NOTIFY pgrst, 'reload schema';

COMMIT;
