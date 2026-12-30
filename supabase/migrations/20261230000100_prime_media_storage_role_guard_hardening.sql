BEGIN;

-- Preserve existing authenticated access to other storage buckets, but do not
-- let the broad active-staff policies bypass image-management permissions on
-- the public news-images bucket. Public reads remain governed by bucket config.
DROP POLICY IF EXISTS prime_active_media_insert ON storage.objects;
CREATE POLICY prime_active_media_insert
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id <> 'news-images'::text
    OR public.prime_media_can_manage_images()
  );

DROP POLICY IF EXISTS prime_active_media_update ON storage.objects;
CREATE POLICY prime_active_media_update
  ON storage.objects
  FOR UPDATE
  TO authenticated
  USING (
    bucket_id <> 'news-images'::text
    OR public.prime_media_can_manage_images()
  )
  WITH CHECK (
    bucket_id <> 'news-images'::text
    OR public.prime_media_can_manage_images()
  );

DROP POLICY IF EXISTS prime_active_media_delete ON storage.objects;
CREATE POLICY prime_active_media_delete
  ON storage.objects
  FOR DELETE
  TO authenticated
  USING (
    bucket_id <> 'news-images'::text
    OR public.prime_media_can_manage_images()
  );

COMMIT;
