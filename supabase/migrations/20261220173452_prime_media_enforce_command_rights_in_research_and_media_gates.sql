
CREATE OR REPLACE FUNCTION private.pm_verified_media_metadata_ok(p_queue_id uuid,p_media_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
 SELECT EXISTS(
  SELECT 1
  FROM public.newsroom_ingestion_queue q
  JOIN public.newsroom_editorial_work w ON w.queue_id=q.id
  JOIN public.newsroom_verified_media m ON m.id=p_media_id
  LEFT JOIN public.newsroom_news_sources s ON s.id=m.publisher_source_id
  WHERE q.id=p_queue_id AND q.selected_media_id=m.id
   AND (
    m.rights_status='verified'
    OR (
     m.rights_status='admin_granted'
     AND m.rights_management_mode='admin_command'
     AND s.id IS NOT NULL AND s.enabled IS TRUE AND s.usage_permission='approved'
     AND s.image_reuse_allowed IS TRUE AND s.rights_management_mode='admin_command'
     AND (s.rights_expires_at IS NULL OR s.rights_expires_at>now())
     AND (m.rights_expires_at IS NULL OR m.rights_expires_at>now())
     AND private.pm_trusted_host(m.source_page)=private.pm_trusted_host(s.source_homepage)
    )
   )
   AND nullif(btrim(m.object_path),'') IS NOT NULL
   AND nullif(btrim(m.original_url),'') IS NOT NULL
   AND nullif(btrim(m.credit),'') IS NOT NULL
   AND nullif(btrim(m.alt_text),'') IS NOT NULL
   AND nullif(btrim(m.caption),'') IS NOT NULL
   AND nullif(btrim(w.featured_image_url),'') IS NOT NULL
   AND position(m.object_path in w.featured_image_url)>0
   AND nullif(btrim(w.featured_image_alt),'') IS NOT NULL
   AND nullif(btrim(w.featured_image_credit),'') IS NOT NULL
 );
$function$;

CREATE OR REPLACE FUNCTION private.pm_article_row_publication_ready(p_article public.articles)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE m public.newsroom_verified_media%ROWTYPE; s public.newsroom_news_sources%ROWTYPE; word_count integer;
BEGIN
 word_count:=regexp_count(private.pm_plain_text(coalesce(p_article.body,'')),'[[:alnum:]]+');
 IF word_count<300 THEN RETURN false; END IF;
 IF lower(coalesce(p_article.body,'')) LIKE '%http://%'
  OR lower(coalesce(p_article.body,'')) LIKE '%https://%'
  OR lower(coalesce(p_article.body,'')) LIKE '%](http%' THEN RETURN false; END IF;
 IF p_article.hero_image_media_id IS NULL
  OR nullif(btrim(p_article.hero_image),'') IS NULL
  OR nullif(btrim(p_article.hero_image_alt),'') IS NULL
  OR nullif(btrim(p_article.hero_image_caption),'') IS NULL
  OR nullif(btrim(p_article.hero_image_credit),'') IS NULL
  OR nullif(btrim(p_article.hero_image_source),'') IS NULL THEN RETURN false; END IF;
 SELECT * INTO m FROM public.newsroom_verified_media WHERE id=p_article.hero_image_media_id;
 IF NOT FOUND THEN RETURN false; END IF;
 IF m.rights_status='admin_granted' THEN
  SELECT * INTO s FROM public.newsroom_news_sources WHERE id=m.publisher_source_id;
  IF NOT FOUND OR m.rights_management_mode IS DISTINCT FROM 'admin_command'
   OR s.enabled IS DISTINCT FROM true OR s.usage_permission IS DISTINCT FROM 'approved'
   OR s.image_reuse_allowed IS DISTINCT FROM true OR s.rights_management_mode IS DISTINCT FROM 'admin_command'
   OR (s.rights_expires_at IS NOT NULL AND s.rights_expires_at<=now())
   OR (m.rights_expires_at IS NOT NULL AND m.rights_expires_at<=now())
   OR private.pm_trusted_host(m.source_page) IS DISTINCT FROM private.pm_trusted_host(s.source_homepage) THEN RETURN false; END IF;
 ELSIF m.rights_status IS DISTINCT FROM 'verified' THEN RETURN false;
 END IF;
 IF nullif(btrim(m.object_path),'') IS NULL OR nullif(btrim(m.original_url),'') IS NULL
  OR nullif(btrim(m.credit),'') IS NULL OR nullif(btrim(m.alt_text),'') IS NULL
  OR nullif(btrim(m.caption),'') IS NULL
  OR position('/storage/v1/object/public/news-images/'||m.object_path in p_article.hero_image)=0 THEN RETURN false; END IF;
 IF NOT EXISTS(SELECT 1 FROM storage.objects o JOIN storage.buckets b ON b.id=o.bucket_id
  WHERE o.bucket_id='news-images' AND o.name=m.object_path AND b.public IS TRUE) THEN RETURN false; END IF;
 RETURN true;
END;
$function$;

DO $migration$
DECLARE d text; old1 text; new1 text;
BEGIN
 SELECT pg_get_functiondef('private.pm_auto_research_gate(uuid,jsonb)'::regprocedure) INTO d;
 old1 := $old$nullif(btrim(s.rights_reference),'') IS NULL$old$;
 new1 := $new$(nullif(btrim(s.rights_reference),'') IS NULL AND NOT (s.rights_management_mode='admin_command' AND (s.rights_expires_at IS NULL OR s.rights_expires_at>now())))$new$;
 IF position(old1 IN d)=0 THEN RAISE EXCEPTION 'Auto research rights-reference check not found; stopped safely.'; END IF;
 d:=replace(d,old1,new1);
 EXECUTE d;
END
$migration$;

DO $migration$
DECLARE d text; old1 text; new1 text; old2 text; new2 text; old3 text; new3 text;
BEGIN
 SELECT pg_get_functiondef('private.pm_trusted_payload(uuid)'::regprocedure) INTO d;
 old1 := $old$s.full_text_research_allowed IS DISTINCT FROM true OR nullif(btrim(s.rights_reference),'') IS NULL OR length(btrim(coalesce(q.source_full_text,'')))<600$old$;
 new1 := $new$s.full_text_research_allowed IS DISTINCT FROM true OR (nullif(btrim(s.rights_reference),'') IS NULL AND NOT (s.rights_management_mode='admin_command' AND (s.rights_expires_at IS NULL OR s.rights_expires_at>now()))) OR length(btrim(coalesce(q.source_full_text,'')))<600$new$;
 old2 := $old$n.full_text_research_allowed IS DISTINCT FROM true OR nullif(btrim(n.rights_reference),'') IS NULL$old$;
 new2 := $new$n.full_text_research_allowed IS DISTINCT FROM true OR (nullif(btrim(n.rights_reference),'') IS NULL AND NOT (n.rights_management_mode='admin_command' AND (n.rights_expires_at IS NULL OR n.rights_expires_at>now())))$new$;
 old3 := $old$IF FOUND AND m.rights_status='verified' AND private.pm_verified_media_metadata_ok(q.id,m.id)$old$;
 new3 := $new$IF FOUND AND (m.rights_status='verified' OR (m.rights_status='admin_granted' AND m.rights_management_mode='admin_command' AND (m.rights_expires_at IS NULL OR m.rights_expires_at>now()))) AND private.pm_verified_media_metadata_ok(q.id,m.id)$new$;
 IF position(old1 IN d)=0 OR position(old2 IN d)=0 OR position(old3 IN d)=0 THEN
  RAISE EXCEPTION 'Automatic publication gate did not match expected baseline; stopped safely.';
 END IF;
 d:=replace(d,old1,new1);
 d:=replace(d,old2,new2);
 d:=replace(d,old3,new3);
 d:=replace(d,
  $old$source_snapshot:=jsonb_build_array(s.id,s.name,s.enabled,s.usage_permission,s.source_type,s.source_homepage,s.feed_url,s.rights_status,s.full_text_research_allowed,s.commercial_republication_allowed,s.rights_reference);$old$,
  $new$source_snapshot:=jsonb_build_array(s.id,s.name,s.enabled,s.usage_permission,s.source_type,s.source_homepage,s.feed_url,s.rights_status,s.full_text_research_allowed,s.commercial_republication_allowed,s.content_reuse_allowed,s.image_reuse_allowed,s.rights_reference,s.rights_management_mode,s.rights_expires_at);$new$
 );
 EXECUTE d;
END
$migration$;

DO $migration$
BEGIN
 IF to_regprocedure('cron.schedule(text,text,text)') IS NOT NULL THEN
  PERFORM cron.schedule('prime-media-expire-publisher-rights','* * * * *','select public.expire_publisher_rights_permissions();');
 END IF;
END
$migration$;
