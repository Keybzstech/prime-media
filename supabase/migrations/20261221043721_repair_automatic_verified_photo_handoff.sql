-- Validate automatic image directly from the verified media ledger, preserving manual review and final publication guards.
CREATE OR REPLACE FUNCTION private.pm_trusted_payload(p_queue_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE q public.newsroom_ingestion_queue%ROWTYPE; s public.newsroom_news_sources%ROWTYPE; w public.newsroom_editorial_work%ROWTYPE; m public.newsroom_verified_media%ROWTYPE; settings public.newsroom_automation_settings%ROWTYPE;
 h text; b text; kind text; c jsonb; citations jsonb; parts text[]; attribution text; img text; source_snapshot jsonb; work_snapshot jsonb; extra_snapshot jsonb:='[]'::jsonb;
BEGIN
 SELECT * INTO settings FROM public.newsroom_automation_settings WHERE id=1;
 IF NOT FOUND OR settings.publishing_mode IS DISTINCT FROM 'automatic' OR settings.approval_mode IS DISTINCT FROM 'automatic' OR settings.editorial_auto_enabled IS DISTINCT FROM true THEN RETURN NULL; END IF;
 SELECT * INTO q FROM public.newsroom_ingestion_queue WHERE id=p_queue_id;
 IF NOT FOUND OR q.review_status IS DISTINCT FROM 'pending' OR q.reviewed_by IS NOT NULL OR q.reviewed_at IS NOT NULL OR q.editorial_auto_status IS DISTINCT FROM 'drafted' OR nullif(btrim(q.rewritten_draft),'') IS NULL THEN RETURN NULL; END IF;
 SELECT * INTO s FROM public.newsroom_news_sources WHERE id=q.source_id;
 IF NOT FOUND OR s.enabled IS DISTINCT FROM true OR s.usage_permission IS DISTINCT FROM 'approved' OR s.source_type IS DISTINCT FROM 'rss' OR s.rights_status='revoked' OR private.pm_trusted_host(q.original_url) IS NULL OR private.pm_trusted_host(q.original_url) IS DISTINCT FROM coalesce(private.pm_trusted_host(s.source_homepage),private.pm_trusted_host(s.feed_url)) OR nullif(btrim(s.name),'') IS NULL THEN RETURN NULL; END IF;
 citations:=jsonb_build_array(jsonb_build_object('publisher',s.name,'url',q.original_url,'source_id',s.id,'evidence_type','approved_rss_excerpt'));
 SELECT * INTO w FROM public.newsroom_editorial_work WHERE queue_id=q.id;
 IF NOT FOUND OR w.editorial_source_mode NOT IN ('research','full_text') OR NOT private.pm_auto_research_gate(q.id,q.research_evidence) THEN RETURN NULL; END IF;
 IF FOUND THEN
   -- Only untouched AI work. Staff-edited or returned work stays in its workflow.
   IF w.editorial_status IS DISTINCT FROM 'editing' OR w.revision IS DISTINCT FROM 1 THEN RETURN NULL; END IF;
   h:=w.headline; b:=w.body; work_snapshot:=to_jsonb(w);
   IF w.editorial_source_mode='full_text' THEN
     IF strpos(coalesce(w.verification_notes,''),'AI-assisted article draft — NOT fact-checked.')=0 THEN RETURN NULL; END IF;
     IF q.full_text_permission IS DISTINCT FROM 'approved' OR s.full_text_research_allowed IS DISTINCT FROM true OR (nullif(btrim(s.rights_reference),'') IS NULL AND NOT (s.rights_management_mode='admin_command' AND (s.rights_expires_at IS NULL OR s.rights_expires_at>now()))) OR length(btrim(coalesce(q.source_full_text,'')))<600 THEN RETURN NULL; END IF;
     kind:='permitted_full_text'; citations:=jsonb_build_array(jsonb_build_object('publisher',s.name,'url',q.original_url,'source_id',s.id,'evidence_type','approved_primary_source'));
   ELSIF w.editorial_source_mode='research' THEN
     IF strpos(coalesce(w.verification_notes,''),'Unverified research-based draft.')=0 OR q.research_editorial_done IS DISTINCT FROM true OR q.research_status IS DISTINCT FROM 'candidate_ready' OR jsonb_typeof(w.source_citations) IS DISTINCT FROM 'array' THEN RETURN NULL; END IF;
     IF jsonb_array_length(w.source_citations)=0 OR jsonb_array_length(w.source_citations)>20 THEN RETURN NULL; END IF;
     IF EXISTS (SELECT 1 FROM jsonb_array_elements(w.source_citations) x LEFT JOIN public.newsroom_news_sources n ON n.id::text=x->>'source_id' WHERE n.id IS NULL OR n.enabled IS DISTINCT FROM true OR n.usage_permission IS DISTINCT FROM 'approved' OR n.source_type IS DISTINCT FROM 'rss' OR n.rights_status='revoked' OR private.pm_trusted_host(x->>'url') IS NULL OR private.pm_trusted_host(x->>'url') IS DISTINCT FROM coalesce(private.pm_trusted_host(n.source_homepage),private.pm_trusted_host(n.feed_url)) OR coalesce(x->>'evidence_type','') NOT IN ('approved_rss_excerpt','authorized_article_text','authorized_primary_article_text') OR (x->>'evidence_type' IN ('authorized_article_text','authorized_primary_article_text') AND (n.full_text_research_allowed IS DISTINCT FROM true OR (nullif(btrim(n.rights_reference),'') IS NULL AND NOT (n.rights_management_mode='admin_command' AND (n.rights_expires_at IS NULL OR n.rights_expires_at>now())))))) THEN RETURN NULL; END IF;
     kind:='permitted_research'; citations:=w.source_citations;
     SELECT coalesce(jsonb_agg(jsonb_build_array(n.id,n.name,n.enabled,n.usage_permission,n.source_type,n.source_homepage,n.feed_url,n.rights_status,n.full_text_research_allowed,n.rights_reference) ORDER BY n.id),'[]'::jsonb) INTO extra_snapshot FROM public.newsroom_news_sources n WHERE n.id::text IN (SELECT x->>'source_id' FROM jsonb_array_elements(citations) x);
   ELSE RETURN NULL; END IF;
 ELSE
   -- Existing Qwen briefs have exactly headline, body, and server-added attribution.
   -- Do not publish arbitrary manually composed queue notes or malformed legacy drafts.
   IF strpos(coalesce(q.review_notes,''),'AI-assisted briefing — NOT fact-checked. Based only on the source headline and RSS excerpt.')=0 OR length(btrim(coalesce(q.source_excerpt,'')))<45 THEN RETURN NULL; END IF;
   attribution:=nullif(left(btrim(regexp_replace(regexp_replace(coalesce(q.attribution_text,''),'<[^>]*>',' ','g'),'[ \t]+',' ','g')),800),'');
   IF attribution IS NULL THEN attribution:='Source: '||left(btrim(regexp_replace(coalesce(q.source_name,''),'[ \t]+',' ','g')),160)||' — '||q.original_url; END IF;
   parts:=string_to_array(replace(q.rewritten_draft,E'\r\n',E'\n'),E'\n\n');
   IF cardinality(parts)<3 OR btrim(parts[cardinality(parts)]) IS DISTINCT FROM attribution THEN RETURN NULL; END IF;
   h:=parts[1]; b:=array_to_string(parts[2:cardinality(parts)-1],E'\n\n'); kind:='rss_brief';
 END IF;
 IF kind='rss_brief' OR NOT private.pm_auto_research_draft_valid(h,b,q.research_evidence) THEN RETURN NULL; END IF;
  IF length(btrim(coalesce(h,''))) NOT BETWEEN 1 AND 180 OR length(btrim(coalesce(b,''))) NOT BETWEEN 40 AND 12000 THEN RETURN NULL; END IF;
 -- No raw model HTML, and no unsupported independent-verification assertion.
 IF b ~* '(independently verified by prime media|prime media (has )?(confirmed|verified)|we (have )?independently verified)' THEN RETURN NULL; END IF;
 IF q.selected_media_id IS NOT NULL THEN
   SELECT * INTO m FROM public.newsroom_verified_media WHERE id=q.selected_media_id;
   IF FOUND AND (m.rights_status='verified' OR (m.rights_status='admin_granted' AND m.rights_management_mode='admin_command' AND (m.rights_expires_at IS NULL OR m.rights_expires_at>now()))) AND (private.pm_verified_media_metadata_ok(q.id,m.id)
     OR (
       -- Automatic queue photo selection has no staff image-edit revision.
       -- Use the verified media ledger directly; conversion copies these precise
       -- fields into the article. The separate manual editorial media gate is unchanged.
       w.editorial_source_mode='research' AND w.editorial_status='editing' AND w.revision=1
       AND nullif(btrim(w.featured_image_url),'') IS NULL
       AND nullif(btrim(w.featured_image_alt),'') IS NULL
       AND nullif(btrim(w.featured_image_credit),'') IS NULL
       AND m.id=q.selected_media_id AND m.created_via='automation'
       AND m.rights_status='verified'
       AND (m.rights_expires_at IS NULL OR m.rights_expires_at>now())
       AND m.width BETWEEN 800 AND 1920 AND m.height BETWEEN 400 AND 1920
       AND m.bytes>0 AND m.original_url LIKE 'https://%'
       AND m.source_page LIKE 'https://%' AND m.licence_url LIKE 'https://%'
       AND nullif(btrim(m.licence),'') IS NOT NULL
       AND nullif(btrim(m.credit),'') IS NOT NULL
       AND nullif(btrim(m.alt_text),'') IS NOT NULL
       AND nullif(btrim(m.caption),'') IS NOT NULL
     )) AND coalesce(m.object_path,'') ~ '^[A-Za-z0-9_/-]+\.[A-Za-z0-9]+$' AND EXISTS(SELECT 1 FROM storage.objects o JOIN storage.buckets bk ON bk.id=o.bucket_id WHERE o.bucket_id='news-images' AND o.name=m.object_path AND bk.public IS TRUE) THEN
     img:='https://lmvvilcrnbjezzltgegz.supabase.co/storage/v1/object/public/news-images/'||m.object_path;
   ELSE RETURN NULL;
   END IF;
 ELSE RETURN NULL; END IF;
 IF img IS NULL THEN RETURN NULL; END IF;
 IF nullif(btrim(w.featured_image_url),'') IS NOT NULL AND w.featured_image_url IS DISTINCT FROM img THEN RETURN NULL; END IF;
 source_snapshot:=jsonb_build_array(s.id,s.name,s.enabled,s.usage_permission,s.source_type,s.source_homepage,s.feed_url,s.rights_status,s.full_text_research_allowed,s.commercial_republication_allowed,s.content_reuse_allowed,s.image_reuse_allowed,s.rights_reference,s.rights_management_mode,s.rights_expires_at);
 RETURN jsonb_build_object('kind',kind,'headline',btrim(h),'text',btrim(b),'citations',citations,'byline',settings.automated_publisher_name,'image',img,'media',CASE WHEN img IS NULL THEN NULL ELSE to_jsonb(m) END,'category',CASE WHEN w.category IN ('Sports','Technology','Health','Politics','Business','News','Entertainment','World') THEN w.category ELSE 'News' END,
 'input_hash',encode(sha256(convert_to(jsonb_build_array(q.id,q.original_url,q.title,q.source_excerpt,q.rewritten_draft,q.full_text_permission,CASE WHEN kind='permitted_full_text' THEN q.source_full_text ELSE NULL END,CASE WHEN kind='permitted_research' THEN q.research_evidence ELSE NULL END,source_snapshot,extra_snapshot,work_snapshot,q.selected_media_id,CASE WHEN img IS NULL THEN NULL ELSE to_jsonb(m) END,settings.require_featured_image,settings.automated_publisher_name)::text,'UTF8')),'hex'));
END $function$
;
