
CREATE OR REPLACE FUNCTION private.pm_article_row_publication_ready(p_article public.articles)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  m public.newsroom_verified_media%ROWTYPE;
  word_count integer;
BEGIN
  word_count := regexp_count(private.pm_plain_text(coalesce(p_article.body,'')), '[[:alnum:]]+');
  IF word_count < 300 THEN RETURN false; END IF;

  -- Relative internal links are permitted; external URLs are not.
  IF lower(coalesce(p_article.body,'')) LIKE '%http://%'
     OR lower(coalesce(p_article.body,'')) LIKE '%https://%'
     OR lower(coalesce(p_article.body,'')) LIKE '%](http%' THEN
    RETURN false;
  END IF;

  IF p_article.hero_image_media_id IS NULL
     OR nullif(btrim(p_article.hero_image),'') IS NULL
     OR nullif(btrim(p_article.hero_image_alt),'') IS NULL
     OR nullif(btrim(p_article.hero_image_caption),'') IS NULL
     OR nullif(btrim(p_article.hero_image_credit),'') IS NULL
     OR nullif(btrim(p_article.hero_image_license),'') IS NULL
     OR nullif(btrim(p_article.hero_image_source),'') IS NULL THEN
    RETURN false;
  END IF;

  SELECT * INTO m
  FROM public.newsroom_verified_media
  WHERE id = p_article.hero_image_media_id;

  IF NOT FOUND
     OR m.rights_status IS DISTINCT FROM 'verified'
     OR nullif(btrim(m.object_path),'') IS NULL
     OR nullif(btrim(m.licence),'') IS NULL
     OR nullif(btrim(m.original_url),'') IS NULL
     OR nullif(btrim(m.credit),'') IS NULL
     OR nullif(btrim(m.alt_text),'') IS NULL
     OR nullif(btrim(m.caption),'') IS NULL
     OR position('/storage/v1/object/public/news-images/' || m.object_path in p_article.hero_image) = 0 THEN
    RETURN false;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM storage.objects o
    JOIN storage.buckets b ON b.id = o.bucket_id
    WHERE o.bucket_id = 'news-images'
      AND o.name = m.object_path
      AND b.public IS TRUE
  ) THEN
    RETURN false;
  END IF;

  RETURN true;
END
$function$;

CREATE OR REPLACE FUNCTION private.pm_manual_article_publication_ready(p_article_id text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  a public.articles%ROWTYPE;
BEGIN
  SELECT * INTO a
  FROM public.articles
  WHERE id::text = p_article_id;

  IF NOT FOUND THEN RETURN false; END IF;
  RETURN private.pm_article_row_publication_ready(a);
END
$function$;

GRANT EXECUTE ON FUNCTION private.pm_article_row_publication_ready(public.articles) TO service_role;
REVOKE ALL ON FUNCTION private.pm_article_row_publication_ready(public.articles) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.pm_manual_article_publication_ready(text) FROM PUBLIC, anon, authenticated;

DO $migration$
DECLARE
  v_definition text;
  v_old_block text;
  v_new_block text;
BEGIN
  SELECT pg_get_functiondef('public.newsroom_block_direct_publication()'::regprocedure)
  INTO v_definition;

  v_old_block := $old$
    -- Trusted-source briefs retain content integrity checks,
    -- including the same 300-word minimum.
    IF v_word_count < 1 THEN

            RAISE EXCEPTION
                'Publication blocked: article body is empty (currently % words)',
                v_word_count
                USING ERRCODE = '23514';
        END IF;
$old$;

  v_new_block := $new$
    -- All publication paths require 300 original words, internal-only copy,
    -- and a verified locally stored hero image with complete rights metadata.
    IF NOT private.pm_article_row_publication_ready(NEW) THEN
        RAISE EXCEPTION
            'Publication blocked: at least 300 original words, internal-only article copy and a rights-verified locally stored hero image with complete metadata are required'
            USING ERRCODE = '23514';
    END IF;
    NEW.is_public := true;
$new$;

  IF position(v_old_block IN v_definition) = 0 THEN
    RAISE EXCEPTION 'Publication trigger body check did not match the expected baseline; migration stopped safely.';
  END IF;

  v_definition := replace(v_definition, v_old_block, v_new_block);

  IF position('private.pm_article_row_publication_ready(NEW)' IN v_definition) = 0
     OR position('NEW.is_public := true' IN v_definition) = 0 THEN
    RAISE EXCEPTION 'Publication trigger readiness guard did not apply as expected.';
  END IF;

  EXECUTE v_definition;
END
$migration$;
