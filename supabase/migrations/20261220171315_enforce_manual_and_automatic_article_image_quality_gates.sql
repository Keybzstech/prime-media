
CREATE OR REPLACE FUNCTION private.pm_manual_article_publication_ready(p_article_id text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  a public.articles%ROWTYPE;
  m public.newsroom_verified_media%ROWTYPE;
  word_count integer;
BEGIN
  SELECT * INTO a
  FROM public.articles
  WHERE id::text = p_article_id;

  IF NOT FOUND THEN RETURN false; END IF;

  word_count := regexp_count(private.pm_plain_text(coalesce(a.body,'')), '[[:alnum:]]+');
  IF word_count < 300 THEN RETURN false; END IF;

  IF lower(coalesce(a.body,'')) LIKE '%http://%'
     OR lower(coalesce(a.body,'')) LIKE '%https://%'
     OR lower(coalesce(a.body,'')) LIKE '%](http%' THEN
    RETURN false;
  END IF;

  IF a.hero_image_media_id IS NULL
     OR nullif(btrim(a.hero_image),'') IS NULL
     OR nullif(btrim(a.hero_image_alt),'') IS NULL
     OR nullif(btrim(a.hero_image_caption),'') IS NULL
     OR nullif(btrim(a.hero_image_credit),'') IS NULL
     OR nullif(btrim(a.hero_image_license),'') IS NULL
     OR nullif(btrim(a.hero_image_source),'') IS NULL THEN
    RETURN false;
  END IF;

  SELECT * INTO m
  FROM public.newsroom_verified_media
  WHERE id = a.hero_image_media_id;

  IF NOT FOUND
     OR m.rights_status IS DISTINCT FROM 'verified'
     OR nullif(btrim(m.object_path),'') IS NULL
     OR nullif(btrim(m.licence),'') IS NULL
     OR nullif(btrim(m.original_url),'') IS NULL
     OR nullif(btrim(m.credit),'') IS NULL
     OR nullif(btrim(m.alt_text),'') IS NULL
     OR nullif(btrim(m.caption),'') IS NULL
     OR position('/storage/v1/object/public/news-images/' || m.object_path in a.hero_image) = 0 THEN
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

CREATE OR REPLACE FUNCTION private.pm_verified_media_metadata_ok(p_queue_id uuid, p_media_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.newsroom_ingestion_queue q
    JOIN public.newsroom_editorial_work w ON w.queue_id = q.id
    JOIN public.newsroom_verified_media m ON m.id = p_media_id
    WHERE q.id = p_queue_id
      AND q.selected_media_id = m.id
      AND m.rights_status = 'verified'
      AND nullif(btrim(m.object_path),'') IS NOT NULL
      AND nullif(btrim(m.licence),'') IS NOT NULL
      AND nullif(btrim(m.original_url),'') IS NOT NULL
      AND nullif(btrim(m.credit),'') IS NOT NULL
      AND nullif(btrim(m.alt_text),'') IS NOT NULL
      AND nullif(btrim(m.caption),'') IS NOT NULL
      AND nullif(btrim(w.featured_image_url),'') IS NOT NULL
      AND position(m.object_path in w.featured_image_url) > 0
      AND nullif(btrim(w.featured_image_alt),'') IS NOT NULL
      AND nullif(btrim(w.featured_image_credit),'') IS NOT NULL
      AND nullif(btrim(w.featured_image_license),'') IS NOT NULL
  );
$function$;

REVOKE ALL ON FUNCTION private.pm_manual_article_publication_ready(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.pm_verified_media_metadata_ok(uuid,uuid) FROM PUBLIC, anon, authenticated;

DO $migration$
DECLARE
  v_definition text;
  v_start integer;
  v_finish integer;
  v_new_block text;
BEGIN
  SELECT pg_get_functiondef('public.newsroom_editorial_manage(text,text,text,timestamptz)'::regprocedure)
  INTO v_definition;

  v_start := position('-- Match the final production publication guard before approving or scheduling.' IN v_definition);
  IF v_start > 0 THEN
    v_finish := v_start - 1 + position('  IF p_action = ''submit'' THEN' IN substring(v_definition FROM v_start));
  ELSE
    v_finish := 0;
  END IF;

  IF v_start = 0 OR v_finish = 0 OR v_finish <= v_start
     OR position('SET status = ''published'', published_at = now()' IN v_definition) = 0 THEN
    RAISE EXCEPTION 'Manual editorial publication function did not match the expected baseline; migration stopped safely.';
  END IF;

  v_new_block := $block$
  -- Approval, scheduling and publication require complete original content and verified local imagery.
  IF p_action IN ('approve','schedule','publish') THEN
    IF NOT private.pm_manual_article_publication_ready(p_article_id) THEN
      RAISE EXCEPTION 'Editorial action blocked: at least 300 original words, internal-only article copy and a rights-verified locally stored hero image with complete metadata are required'
        USING ERRCODE = '23514';
    END IF;
  END IF;

$block$;

  v_definition := substring(v_definition FROM 1 FOR v_start - 1)
                  || v_new_block
                  || substring(v_definition FROM v_finish);

  v_definition := replace(
    v_definition,
    'SET status = ''published'', published_at = now()',
    'SET status = ''published'', is_public = true, published_at = now()'
  );

  IF position('private.pm_manual_article_publication_ready(p_article_id)' IN v_definition) = 0
     OR position('is_public = true' IN v_definition) = 0 THEN
    RAISE EXCEPTION 'Manual publication guard update did not apply as expected.';
  END IF;

  EXECUTE v_definition;
END
$migration$;

DO $migration$
DECLARE
  v_definition text;
BEGIN
  SELECT pg_get_functiondef('private.pm_trusted_payload(uuid)'::regprocedure)
  INTO v_definition;

  IF position('AND m.rights_status=''verified''' IN v_definition) = 0 THEN
    RAISE EXCEPTION 'Automatic publication media rights check was not found; migration stopped safely.';
  END IF;

  v_definition := replace(
    v_definition,
    'AND m.rights_status=''verified''',
    'AND m.rights_status=''verified'' AND private.pm_verified_media_metadata_ok(q.id,m.id)'
  );

  IF position('private.pm_verified_media_metadata_ok(q.id,m.id)' IN v_definition) = 0 THEN
    RAISE EXCEPTION 'Automatic media metadata guard update did not apply as expected.';
  END IF;

  EXECUTE v_definition;
END
$migration$;
