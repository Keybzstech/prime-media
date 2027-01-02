BEGIN;

-- These legacy policies checked only membership in admin_users and did not
-- check the current active-account/image-management gate. The newer
-- prime_media_authorized_storage_* policies provide the same admin access
-- through prime_media_can_manage_images(), including the active-account check.
DROP POLICY IF EXISTS "Admins can upload news images" ON storage.objects;
DROP POLICY IF EXISTS "Admins can update news images" ON storage.objects;
DROP POLICY IF EXISTS "Admins can delete news images" ON storage.objects;

COMMIT;
