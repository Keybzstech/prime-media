-- Targeted forward migration. Does not approve or publish any existing story.
BEGIN;
ALTER TABLE public.newsroom_ingestion_queue
  ADD COLUMN IF NOT EXISTS local_ai_recovered_at timestamptz;

-- A single bounded recovery pass per historically failed article. No reset of
-- pending, in-flight, completed, rights-held, or editorially rejected items.
CREATE OR REPLACE FUNCTION public.prime_media_prepare_editorial_queue()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE recovered integer := 0; completed_ids jsonb := '[]'::jsonb;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE='42501';
  END IF;
  IF EXISTS (
    SELECT 1 FROM private.local_ai_workers w
    WHERE w.active AND w.revoked_at IS NULL
      AND w.last_seen_at > now() - interval '2 minutes'
  ) AND EXISTS (
    SELECT 1 FROM public.newsroom_automation_settings s WHERE s.id=1
    AND s.editorial_auto_enabled AND s.ai_primary_provider='ollama'
  ) AND (SELECT count(*) FROM private.local_ai_jobs WHERE status IN ('queued','processing')) < 6 THEN
    WITH candidates AS (
      SELECT q.id FROM public.newsroom_ingestion_queue q
      JOIN public.newsroom_news_sources s ON s.id=q.source_id
      WHERE s.enabled AND s.usage_permission='approved'
        AND q.review_status='pending' AND q.published_article_id IS NULL
        AND q.rewritten_draft IS NULL AND q.local_ai_recovered_at IS NULL
        AND q.editorial_auto_status IN ('held','retry')
        AND q.editorial_auto_last_error ILIKE '%ollama%'
        AND q.editorial_auto_last_error ILIKE '%HTTP 404%'
        AND NOT EXISTS (SELECT 1 FROM private.local_ai_jobs j
          WHERE split_part(j.request_key,':',1)=q.id::text AND j.status IN ('queued','processing'))
      ORDER BY q.fetched_at DESC, q.id
      LIMIT 5 FOR UPDATE OF q SKIP LOCKED
    )
    UPDATE public.newsroom_ingestion_queue q SET
      editorial_auto_status='queued', editorial_auto_attempts=0,
      editorial_auto_next_attempt_at=now(), editorial_auto_last_error=NULL,
      local_ai_recovered_at=now(), updated_at=now()
    FROM candidates c WHERE q.id=c.id;
    GET DIAGNOSTICS recovered=ROW_COUNT;
  END IF;
  -- Return only IDs, never prompts or private AI results. Existing draft endpoint
  -- still enforces exact payload/model reuse, current source permission and schema.
  SELECT coalesce(jsonb_agg(c.id),'[]'::jsonb) INTO completed_ids FROM (
    SELECT q.id FROM public.newsroom_ingestion_queue q
    JOIN public.newsroom_news_sources s ON s.id=q.source_id
    WHERE s.enabled AND s.usage_permission='approved' AND q.review_status='pending'
      AND q.published_article_id IS NULL AND q.rewritten_draft IS NULL
      AND q.editorial_auto_status IN ('queued','retry')
      AND (q.editorial_auto_next_attempt_at IS NULL OR q.editorial_auto_next_attempt_at<=now())
      AND EXISTS (SELECT 1 FROM private.local_ai_jobs j
        WHERE j.request_key IN (q.id::text||':prime_media_news_brief_v2',q.id::text||':prime_media_unverified_article_v1')
          AND j.status='completed' AND j.completed_at>now()-interval '24 hours')
    ORDER BY q.fetched_at, q.id LIMIT 10
  ) c;
  RETURN jsonb_build_object('recovered',recovered,'completed_ids',completed_ids);
END; $$;
REVOKE ALL ON FUNCTION public.prime_media_prepare_editorial_queue() FROM public,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.prime_media_prepare_editorial_queue() TO service_role;

-- Rights metadata alone is not verification. Check the registered image, its
-- storage object, exact licence URL, and public image path before publication.
CREATE OR REPLACE FUNCTION private.prime_media_media_is_verified(p_media_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.newsroom_verified_media m
    JOIN storage.objects o ON o.bucket_id='news-images' AND o.name=m.object_path
    JOIN storage.buckets b ON b.id=o.bucket_id AND b.public=true
    WHERE m.id=p_media_id AND m.rights_status='verified'
      AND nullif(btrim(m.credit),'') IS NOT NULL
      AND nullif(btrim(m.alt_text),'') IS NOT NULL
      AND nullif(btrim(m.caption),'') IS NOT NULL
      AND m.source_page ~ '^https://[^[:space:]]+$'
      AND m.object_path ~ '^[A-Za-z0-9_/-]+\.[A-Za-z0-9]+$'
      AND ( (m.licence='Public domain' AND m.licence_url='https://creativecommons.org/publicdomain/mark/1.0/')
         OR (m.licence='CC0 1.0' AND m.licence_url='https://creativecommons.org/publicdomain/zero/1.0/')
         OR (m.licence ~ '^CC (BY|BY-SA) (1\.0|2\.0|2\.5|3\.0|4\.0)$'
             AND m.licence_url='https://creativecommons.org/licenses/'||lower(split_part(m.licence,' ',2))||'/'||split_part(m.licence,' ',3)||'/') )
  );
$$;
REVOKE ALL ON FUNCTION private.prime_media_media_is_verified(uuid) FROM public,anon,authenticated;

-- Guard imported articles at the database boundary even if the UI is bypassed.
-- Existing publications are not rewritten or retrospectively unpublished.
CREATE OR REPLACE FUNCTION private.prime_media_guard_imported_photo()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE media_id uuid; image_path text; expected_url text;
BEGIN
  IF NEW.status IS DISTINCT FROM 'published' THEN RETURN NEW; END IF;
  IF TG_OP='UPDATE' THEN
    IF OLD.status='published' AND OLD.hero_image_media_id IS NOT DISTINCT FROM NEW.hero_image_media_id
       AND OLD.hero_image IS NOT DISTINCT FROM NEW.hero_image AND OLD.featured_image IS NOT DISTINCT FROM NEW.featured_image THEN
      RETURN NEW;
    END IF;
  END IF;
  SELECT q.selected_media_id INTO media_id FROM public.newsroom_ingestion_queue q
    WHERE q.published_article_id=NEW.id LIMIT 1;
  IF NOT FOUND THEN RETURN NEW; END IF;
  IF media_id IS NULL OR NOT private.prime_media_media_is_verified(media_id)
      OR NEW.hero_image_media_id IS DISTINCT FROM media_id THEN
    RAISE EXCEPTION 'Imported article requires its selected rights-verified photograph';
  END IF;
  SELECT object_path INTO image_path FROM public.newsroom_verified_media WHERE id=media_id;
  expected_url := 'https://lmvvilcrnbjezzltgegz.supabase.co/storage/v1/object/public/news-images/'||image_path;
  IF coalesce(nullif(NEW.hero_image,''),NEW.featured_image) IS DISTINCT FROM expected_url
     OR (nullif(NEW.featured_image,'') IS NOT NULL AND NEW.featured_image<>expected_url)
     OR nullif(btrim(NEW.hero_image_alt),'') IS NULL
     OR nullif(btrim(NEW.hero_image_caption),'') IS NULL
     OR nullif(btrim(NEW.hero_image_credit),'') IS NULL
     OR nullif(btrim(NEW.hero_image_license),'') IS NULL THEN
    RAISE EXCEPTION 'Imported article photograph or attribution does not match the verified media record';
  END IF;
  RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION private.prime_media_guard_imported_photo() FROM public,anon,authenticated;
DROP TRIGGER IF EXISTS prime_media_guard_imported_photo ON public.articles;
CREATE TRIGGER prime_media_guard_imported_photo BEFORE INSERT OR UPDATE ON public.articles
FOR EACH ROW EXECUTE FUNCTION private.prime_media_guard_imported_photo();

-- Restrict public read paths without granting anonymous access to profiles.
DO $$
DECLARE n text;
BEGIN
  FOREACH n IN ARRAY ARRAY['Admins all access','Admins can do anything with articles','Writers insert own','Writers read own','Writers update own drafts'] LOOP
    IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='articles' AND policyname=n) THEN
      EXECUTE format('ALTER POLICY %I ON public.articles TO authenticated',n);
    END IF;
  END LOOP;
END $$;
DROP POLICY IF EXISTS "Public can read published" ON public.articles;
DROP POLICY IF EXISTS "Public can read published articles" ON public.articles;
DROP POLICY IF EXISTS "Public read published articles" ON public.articles;
CREATE POLICY "Public read published articles" ON public.articles FOR SELECT TO anon,authenticated
USING (status='published' AND published_at IS NOT NULL AND published_at<=now());
GRANT SELECT ON public.articles TO anon;
NOTIFY pgrst,'reload schema';
COMMIT;
