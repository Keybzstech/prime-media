
CREATE OR REPLACE FUNCTION private.pm_sync_featured_image_from_hero()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  IF nullif(btrim(NEW.featured_image),'') IS NULL
     AND nullif(btrim(NEW.hero_image),'') IS NOT NULL
     AND NEW.hero_image_media_id IS NOT NULL THEN
    NEW.featured_image := NEW.hero_image;
  END IF;
  RETURN NEW;
END
$function$;

REVOKE ALL ON FUNCTION private.pm_sync_featured_image_from_hero() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.pm_sync_featured_image_from_hero() TO service_role;

DROP TRIGGER IF EXISTS a00_pm_sync_featured_image_from_hero ON public.articles;
CREATE TRIGGER a00_pm_sync_featured_image_from_hero
BEFORE INSERT OR UPDATE OF hero_image, hero_image_media_id, featured_image
ON public.articles
FOR EACH ROW
EXECUTE FUNCTION private.pm_sync_featured_image_from_hero();

UPDATE public.articles a
SET featured_image = a.hero_image
WHERE nullif(btrim(a.featured_image),'') IS NULL
  AND nullif(btrim(a.hero_image),'') IS NOT NULL
  AND a.hero_image_media_id IS NOT NULL
  AND EXISTS (
    SELECT 1
    FROM public.newsroom_verified_media m
    WHERE m.id = a.hero_image_media_id
      AND m.rights_status = 'verified'
      AND nullif(btrim(m.object_path),'') IS NOT NULL
  );
