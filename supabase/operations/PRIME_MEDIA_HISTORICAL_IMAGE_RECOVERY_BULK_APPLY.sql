-- LEGACY CONSOLIDATED INSTALL SCRIPT — DO NOT RE-RUN AGAINST CURRENT PRODUCTION.
-- The live diagnostics already show its principal objects (image-management
-- permission function, candidate/run tables, media links and attachment RPC).
-- This file is retained for audit/history only. Re-running it can replace RLS
-- policies and reapply bundled media-table changes without reconciling the
-- Supabase migration ledger. Use the read-only
-- PRIME_MEDIA_HISTORICAL_IMAGE_RECOVERY_AUTOMATION_PREFLIGHT.sql and reconcile
-- the actual production schema before applying any forward migration.
-- New scheduled discovery is delivered by migration 20261215000100 plus the
-- dedicated Edge Function and scheduler setup operation.

-- PRIME MEDIA: consolidated historical image recovery and media-access repair.
-- Apply this single migration in Supabase SQL Editor after reviewing the comments.
-- It preserves article rows, publication state, article hashes and approval records.
-- Search results are persisted for editorial review; no candidate is attached automatically.

BEGIN;

DO $preflight$
BEGIN
  IF to_regclass('public.articles') IS NULL
     OR to_regclass('public.newsroom_verified_media') IS NULL
     OR to_regclass('storage.objects') IS NULL
     OR to_regclass('storage.buckets') IS NULL THEN
    RAISE EXCEPTION 'Prime Media preflight failed: articles, verified media or Supabase Storage is missing.';
  END IF;

  IF to_regprocedure('public.newsroom_account_is_active()') IS NULL
     OR to_regprocedure('public.newsroom_has_permission(text)') IS NULL
     OR to_regprocedure('public.prime_newsroom_has_delegation(text)') IS NULL THEN
    RAISE EXCEPTION 'Prime Media staff permission dependencies are missing. Apply the newsroom staff/delegation migrations first.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM storage.buckets WHERE id = 'news-images'
  ) THEN
    RAISE EXCEPTION 'The existing news-images storage bucket is missing. No bucket was created or changed.';
  END IF;
END;
$preflight$;

-- 1. One server-side permission check for Admin, authorised Editor and
-- delegated Subadmin. Writers remain excluded.
CREATE OR REPLACE FUNCTION public.prime_media_can_manage_images()
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_role text;
BEGIN
  IF auth.uid() IS NULL
     OR NOT coalesce(public.newsroom_account_is_active(), false) THEN
    RETURN false;
  END IF;

  SELECT p.role::text
    INTO v_role
  FROM public.profiles p
  WHERE p.id = auth.uid();

  IF v_role = 'admin' THEN
    RETURN true;
  ELSIF v_role = 'editor' THEN
    RETURN public.newsroom_has_permission('edit_articles')
      OR public.newsroom_has_permission('review_articles');
  ELSIF v_role = 'subadmin' THEN
    RETURN public.prime_newsroom_has_delegation('can_manage_staff_permissions')
      AND public.prime_newsroom_has_delegation('can_grant_edit_articles');
  END IF;

  RETURN false;
END;
$function$;

REVOKE ALL ON FUNCTION public.prime_media_can_manage_images() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.prime_media_can_manage_images() TO authenticated, service_role;

-- 2. Keep optional descriptive fields optional, matching the media-library UI.
ALTER TABLE public.newsroom_verified_media
  ALTER COLUMN original_url DROP NOT NULL,
  ALTER COLUMN source_page DROP NOT NULL,
  ALTER COLUMN credit DROP NOT NULL,
  ALTER COLUMN licence DROP NOT NULL,
  ALTER COLUMN licence_url DROP NOT NULL,
  ALTER COLUMN alt_text DROP NOT NULL,
  ALTER COLUMN caption DROP NOT NULL;

-- RLS policies are permissive and combine with existing Admin-only policies.
ALTER TABLE public.newsroom_verified_media ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS prime_media_authorized_select ON public.newsroom_verified_media;
DROP POLICY IF EXISTS prime_media_authorized_insert ON public.newsroom_verified_media;
DROP POLICY IF EXISTS prime_media_authorized_update ON public.newsroom_verified_media;

CREATE POLICY prime_media_authorized_select
  ON public.newsroom_verified_media FOR SELECT TO authenticated
  USING (public.prime_media_can_manage_images());

CREATE POLICY prime_media_authorized_insert
  ON public.newsroom_verified_media FOR INSERT TO authenticated
  WITH CHECK (
    public.prime_media_can_manage_images()
    AND created_by = auth.uid()
  );

CREATE POLICY prime_media_authorized_update
  ON public.newsroom_verified_media FOR UPDATE TO authenticated
  USING (public.prime_media_can_manage_images())
  WITH CHECK (public.prime_media_can_manage_images());

-- Critical: RLS policies do not grant SQL table privileges. The earlier
-- production inspection showed that authenticated users lacked SELECT/INSERT.
GRANT SELECT, INSERT, UPDATE ON public.newsroom_verified_media TO authenticated;

-- The news-images bucket is not made public by this migration. Existing
-- bucket visibility is preserved; public delivery is checked at attachment.
DROP POLICY IF EXISTS prime_media_authorized_storage_select ON storage.objects;
DROP POLICY IF EXISTS prime_media_authorized_storage_insert ON storage.objects;
DROP POLICY IF EXISTS prime_media_authorized_storage_update ON storage.objects;
DROP POLICY IF EXISTS prime_media_authorized_storage_delete ON storage.objects;

CREATE POLICY prime_media_authorized_storage_select
  ON storage.objects FOR SELECT TO authenticated
  USING (
    bucket_id = 'news-images'
    AND public.prime_media_can_manage_images()
  );

CREATE POLICY prime_media_authorized_storage_insert
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'news-images'
    AND public.prime_media_can_manage_images()
  );

CREATE POLICY prime_media_authorized_storage_update
  ON storage.objects FOR UPDATE TO authenticated
  USING (
    bucket_id = 'news-images'
    AND public.prime_media_can_manage_images()
  )
  WITH CHECK (
    bucket_id = 'news-images'
    AND public.prime_media_can_manage_images()
  );

CREATE POLICY prime_media_authorized_storage_delete
  ON storage.objects FOR DELETE TO authenticated
  USING (
    bucket_id = 'news-images'
    AND public.prime_media_can_manage_images()
  );

-- 3. Separate historical links from articles. This deliberately avoids
-- changing article rows and never touches publication approvals or hashes.
CREATE TABLE IF NOT EXISTS public.newsroom_article_media_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  article_id uuid NOT NULL REFERENCES public.articles(id) ON DELETE CASCADE,
  media_id uuid NOT NULL REFERENCES public.newsroom_verified_media(id) ON DELETE RESTRICT,
  is_active boolean NOT NULL DEFAULT true,
  attached_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  attached_at timestamptz NOT NULL DEFAULT now(),
  attachment_note text NOT NULL DEFAULT 'Historical published-article image recovery'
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

-- 4. Persist batch-discovered candidates and per-article discovery outcomes.
-- Candidate records are private to authorised newsroom staff and are not
-- public media, not rights approvals and not publication approvals.
CREATE TABLE IF NOT EXISTS public.newsroom_historical_image_candidates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  article_id uuid NOT NULL REFERENCES public.articles(id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider IN ('Wikimedia Commons', 'Openverse')),
  provider_id text NOT NULL,
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 500),
  description text,
  image_url text NOT NULL CHECK (image_url ~ '^https://'),
  thumbnail_url text CHECK (thumbnail_url IS NULL OR thumbnail_url ~ '^https://'),
  source_page text NOT NULL CHECK (source_page ~ '^https://'),
  creator text,
  licence text NOT NULL,
  licence_url text NOT NULL CHECK (licence_url ~ '^https://creativecommons\.org/'),
  width integer CHECK (width IS NULL OR width BETWEEN 1 AND 100000),
  height integer CHECK (height IS NULL OR height BETWEEN 1 AND 100000),
  relevance_score integer NOT NULL DEFAULT 0,
  query_text text,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'imported', 'rejected')),
  discovered_at timestamptz NOT NULL DEFAULT now(),
  reviewed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  UNIQUE (article_id, provider, provider_id)
);

CREATE INDEX IF NOT EXISTS newsroom_historical_image_candidates_article_idx
  ON public.newsroom_historical_image_candidates(article_id, status, relevance_score DESC);

ALTER TABLE public.newsroom_historical_image_candidates ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.newsroom_historical_image_candidates FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE ON public.newsroom_historical_image_candidates TO authenticated;

DROP POLICY IF EXISTS prime_historical_candidates_select
  ON public.newsroom_historical_image_candidates;
DROP POLICY IF EXISTS prime_historical_candidates_insert
  ON public.newsroom_historical_image_candidates;
DROP POLICY IF EXISTS prime_historical_candidates_update
  ON public.newsroom_historical_image_candidates;

CREATE POLICY prime_historical_candidates_select
  ON public.newsroom_historical_image_candidates
  FOR SELECT TO authenticated
  USING (public.prime_media_can_manage_images());

CREATE POLICY prime_historical_candidates_insert
  ON public.newsroom_historical_image_candidates
  FOR INSERT TO authenticated
  WITH CHECK (public.prime_media_can_manage_images());

CREATE POLICY prime_historical_candidates_update
  ON public.newsroom_historical_image_candidates
  FOR UPDATE TO authenticated
  USING (public.prime_media_can_manage_images())
  WITH CHECK (public.prime_media_can_manage_images());

CREATE TABLE IF NOT EXISTS public.newsroom_historical_image_recovery_runs (
  article_id uuid PRIMARY KEY REFERENCES public.articles(id) ON DELETE CASCADE,
  query_text text,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'candidates_found', 'no_matches', 'failed', 'attached')),
  candidate_count integer NOT NULL DEFAULT 0 CHECK (candidate_count >= 0),
  last_error text,
  attempted_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  attempted_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.newsroom_historical_image_recovery_runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.newsroom_historical_image_recovery_runs FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE ON public.newsroom_historical_image_recovery_runs TO authenticated;

DROP POLICY IF EXISTS prime_historical_runs_select
  ON public.newsroom_historical_image_recovery_runs;
DROP POLICY IF EXISTS prime_historical_runs_insert
  ON public.newsroom_historical_image_recovery_runs;
DROP POLICY IF EXISTS prime_historical_runs_update
  ON public.newsroom_historical_image_recovery_runs;

CREATE POLICY prime_historical_runs_select
  ON public.newsroom_historical_image_recovery_runs
  FOR SELECT TO authenticated
  USING (public.prime_media_can_manage_images());

CREATE POLICY prime_historical_runs_insert
  ON public.newsroom_historical_image_recovery_runs
  FOR INSERT TO authenticated
  WITH CHECK (
    public.prime_media_can_manage_images()
    AND attempted_by = auth.uid()
  );

CREATE POLICY prime_historical_runs_update
  ON public.newsroom_historical_image_recovery_runs
  FOR UPDATE TO authenticated
  USING (public.prime_media_can_manage_images())
  WITH CHECK (public.prime_media_can_manage_images());

-- 5. Attach only media that has been revalidated by the secure image importer,
-- exists in storage and has a public delivery bucket. Do not modify articles.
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
BEGIN
  IF auth.uid() IS NULL
     OR NOT coalesce(public.prime_media_can_manage_images(), false) THEN
    RAISE EXCEPTION 'Authorised newsroom image-management access is required.'
      USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_article
  FROM public.articles
  WHERE id = p_article_id
  FOR UPDATE;

  IF NOT FOUND OR v_article.status IS DISTINCT FROM 'published' THEN
    RAISE EXCEPTION 'Only an existing published article can receive a historical image.';
  END IF;

  IF nullif(btrim(coalesce(v_article.hero_image, '')), '') IS NOT NULL
     OR nullif(btrim(coalesce(v_article.featured_image, '')), '') IS NOT NULL
     OR v_article.hero_image_media_id IS NOT NULL THEN
    RAISE EXCEPTION 'The article already has an image reference. Refresh the recovery list.';
  END IF;

  SELECT * INTO v_media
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

  UPDATE public.newsroom_article_media_links
  SET is_active = false
  WHERE article_id = p_article_id
    AND is_active IS TRUE;

  INSERT INTO public.newsroom_article_media_links (
    article_id, media_id, is_active, attached_by, attachment_note
  )
  VALUES (
    p_article_id,
    p_media_id,
    true,
    auth.uid(),
    'Historical published-article image recovery; article content and approval records unchanged'
  );

  RETURN jsonb_build_object(
    'article_id', p_article_id,
    'media_id', v_media.id,
    'object_path', v_media.object_path,
    'rights_status', v_media.rights_status
  );
END;
$function$;

REVOKE ALL ON FUNCTION
  public.prime_media_attach_historical_article_image(uuid, uuid)
  FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION
  public.prime_media_attach_historical_article_image(uuid, uuid)
  TO authenticated;

-- 6. Public fallback exposes only an active, verified image for a published
-- article. The public website reads this view only when legacy image fields are empty.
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

GRANT SELECT ON public.v_newsroom_articles_missing_featured_image TO authenticated;

COMMENT ON TABLE public.newsroom_article_media_links IS
  'Separate historical image attachments. Article text, status, content hashes and publication approvals are not changed.';
COMMENT ON TABLE public.newsroom_historical_image_candidates IS
  'Private batch-discovered Wikimedia Commons and Openverse candidates. Candidate metadata is not a media-rights verification or publication approval.';
COMMENT ON TABLE public.newsroom_historical_image_recovery_runs IS
  'Per-article history of batch image discovery attempts, including no-match and retry outcomes.';
COMMENT ON VIEW public.v_newsroom_public_article_featured_media IS
  'Public fallback image metadata for published articles, limited to active verified images in public news-images storage.';
COMMENT ON VIEW public.v_newsroom_articles_missing_featured_image IS
  'Authorised recovery workspace list of published articles with no legacy image reference or active historical image link.';

NOTIFY pgrst, 'reload schema';

COMMIT;
