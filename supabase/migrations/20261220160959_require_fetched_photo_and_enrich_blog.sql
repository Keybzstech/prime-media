-- Fetched/automatically published articles must include a verified registered photograph. Preserve flexible blog text and single-source eligibility.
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
 IF NOT FOUND OR w.editorial_source_mode IS DISTINCT FROM 'research' OR NOT private.pm_auto_research_gate(q.id,q.research_evidence) THEN RETURN NULL; END IF;
 IF FOUND THEN
   -- Only untouched AI work. Staff-edited or returned work stays in its workflow.
   IF w.editorial_status IS DISTINCT FROM 'editing' OR w.revision IS DISTINCT FROM 1 THEN RETURN NULL; END IF;
   h:=w.headline; b:=w.body; work_snapshot:=to_jsonb(w);
   IF w.editorial_source_mode='full_text' THEN
     IF strpos(coalesce(w.verification_notes,''),'AI-assisted article draft — NOT fact-checked.')=0 THEN RETURN NULL; END IF;
     IF q.full_text_permission IS DISTINCT FROM 'approved' OR s.full_text_research_allowed IS DISTINCT FROM true OR s.commercial_republication_allowed IS DISTINCT FROM true OR nullif(btrim(s.rights_reference),'') IS NULL OR length(btrim(coalesce(q.source_full_text,'')))<600 THEN RETURN NULL; END IF;
     kind:='permitted_full_text'; citations:=jsonb_build_array(jsonb_build_object('publisher',s.name,'url',q.original_url,'source_id',s.id,'evidence_type','approved_primary_source'));
   ELSIF w.editorial_source_mode='research' THEN
     IF strpos(coalesce(w.verification_notes,''),'Unverified research-based draft.')=0 OR q.research_editorial_done IS DISTINCT FROM true OR q.research_status IS DISTINCT FROM 'candidate_ready' OR jsonb_typeof(w.source_citations) IS DISTINCT FROM 'array' THEN RETURN NULL; END IF;
     IF jsonb_array_length(w.source_citations)=0 OR jsonb_array_length(w.source_citations)>20 THEN RETURN NULL; END IF;
     IF EXISTS (SELECT 1 FROM jsonb_array_elements(w.source_citations) x LEFT JOIN public.newsroom_news_sources n ON n.id::text=x->>'source_id' WHERE n.id IS NULL OR n.enabled IS DISTINCT FROM true OR n.usage_permission IS DISTINCT FROM 'approved' OR n.source_type IS DISTINCT FROM 'rss' OR n.rights_status='revoked' OR private.pm_trusted_host(x->>'url') IS NULL OR private.pm_trusted_host(x->>'url') IS DISTINCT FROM coalesce(private.pm_trusted_host(n.source_homepage),private.pm_trusted_host(n.feed_url)) OR coalesce(x->>'evidence_type','') NOT IN ('approved_rss_excerpt','authorized_article_text','authorized_primary_article_text') OR (x->>'evidence_type' IN ('authorized_article_text','authorized_primary_article_text') AND (n.full_text_research_allowed IS DISTINCT FROM true OR nullif(btrim(n.rights_reference),'') IS NULL))) THEN RETURN NULL; END IF;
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
   IF FOUND AND m.rights_status='verified' AND coalesce(m.object_path,'') ~ '^[A-Za-z0-9_/-]+\.[A-Za-z0-9]+$' AND EXISTS(SELECT 1 FROM storage.objects o JOIN storage.buckets bk ON bk.id=o.bucket_id WHERE o.bucket_id='news-images' AND o.name=m.object_path AND bk.public IS TRUE) THEN
     img:='https://lmvvilcrnbjezzltgegz.supabase.co/storage/v1/object/public/news-images/'||m.object_path;
   ELSE RETURN NULL;
   END IF;
 ELSE RETURN NULL; END IF;
 IF img IS NULL THEN RETURN NULL; END IF;
 IF nullif(btrim(w.featured_image_url),'') IS NOT NULL AND w.featured_image_url IS DISTINCT FROM img THEN RETURN NULL; END IF;
 source_snapshot:=jsonb_build_array(s.id,s.name,s.enabled,s.usage_permission,s.source_type,s.source_homepage,s.feed_url,s.rights_status,s.full_text_research_allowed,s.commercial_republication_allowed,s.rights_reference);
 RETURN jsonb_build_object('kind',kind,'headline',btrim(h),'text',btrim(b),'citations',citations,'byline',settings.automated_publisher_name,'image',img,'media',CASE WHEN img IS NULL THEN NULL ELSE to_jsonb(m) END,'category',CASE WHEN w.category IN ('Sports','Technology','Health','Politics','Business','News','Entertainment','World') THEN w.category ELSE 'News' END,
 'input_hash',encode(sha256(convert_to(jsonb_build_array(q.id,q.original_url,q.title,q.source_excerpt,q.rewritten_draft,q.full_text_permission,CASE WHEN kind='permitted_full_text' THEN q.source_full_text ELSE NULL END,CASE WHEN kind='permitted_research' THEN q.research_evidence ELSE NULL END,source_snapshot,extra_snapshot,work_snapshot,q.selected_media_id,CASE WHEN img IS NULL THEN NULL ELSE to_jsonb(m) END,settings.require_featured_image,settings.automated_publisher_name)::text,'UTF8')),'hex'));
END $function$;
CREATE OR REPLACE FUNCTION private.pm_trusted_convert(p_queue uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE q public.newsroom_ingestion_queue%ROWTYPE; a public.articles%ROWTYPE; p jsonb; e jsonb; h text; m public.newsroom_verified_media%ROWTYPE;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Service role required' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM public.newsroom_automation_settings WHERE id=1 FOR SHARE;
 SELECT * INTO q FROM public.newsroom_ingestion_queue WHERE id=p_queue FOR UPDATE;
 IF NOT FOUND OR q.published_article_id IS NOT NULL THEN RETURN false; END IF;
 -- Serialize duplicate exact source URLs across feeds (fragments are not identities).
 PERFORM pg_advisory_xact_lock(hashtextextended(regexp_replace(q.original_url,'#.*$',''),0));
 IF EXISTS(SELECT 1 FROM public.newsroom_ingestion_queue other WHERE other.id<>q.id AND other.published_article_id IS NOT NULL AND regexp_replace(other.original_url,'#.*$','')=regexp_replace(q.original_url,'#.*$','')) THEN RETURN false; END IF;
 PERFORM 1 FROM public.newsroom_editorial_work WHERE queue_id=q.id FOR SHARE;
 PERFORM 1 FROM public.newsroom_news_sources n WHERE n.id=q.source_id OR n.id::text IN (SELECT x->>'source_id' FROM public.newsroom_editorial_work w CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(w.source_citations)='array' THEN w.source_citations ELSE '[]'::jsonb END) x WHERE w.queue_id=q.id) ORDER BY n.id FOR SHARE;
 SELECT * INTO m FROM public.newsroom_verified_media WHERE id=q.selected_media_id FOR SHARE;
 IF m.id IS NOT NULL THEN PERFORM 1 FROM storage.objects WHERE bucket_id='news-images' AND name=m.object_path FOR SHARE; END IF;
 p:=private.pm_trusted_payload(q.id);
 
 IF p IS NULL OR nullif(btrim(p->>'image'),'') IS NULL OR p->>'image' NOT LIKE 'https://%' THEN RETURN false; END IF;

 INSERT INTO public.articles(id,title,slug,category,summary,excerpt,body,seo_title,seo_description,author_name,hero_image,hero_image_media_id,hero_image_alt,hero_image_caption,hero_image_credit,hero_image_license,hero_image_source,featured,breaking,status,published_at)
 VALUES(gen_random_uuid(),p->>'headline','story-'||q.id::text,p->>'category',left(p->>'text',500),left(p->>'text',500),private.pm_trusted_body(p),left(p->>'headline',100),left(p->>'text',200),p->>'byline',p->>'image',m.id,m.alt_text,m.caption,m.credit,m.licence,m.source_page,false,false,'draft',NULL) RETURNING * INTO a;
 UPDATE public.newsroom_ingestion_queue SET published_article_id=a.id::text::uuid,updated_at=now() WHERE id=q.id AND published_article_id IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'Concurrent conversion'; END IF;
 h:=public.newsroom_article_content_hash(a);
 e:=jsonb_build_object('method','trusted_source_attribution','independent_verification',false,'source_urls',(SELECT jsonb_agg(c->>'url') FROM jsonb_array_elements(p->'citations') c),'input_hash',p->>'input_hash','article_hash',private.pm_trusted_article_hash(a),'kind',p->>'kind');
 INSERT INTO public.newsroom_system_publication_approvals(article_id,source_queue_id,content_hash,policy_version,evidence) VALUES(a.id::text,q.id,h,'trusted-source-attribution-v1',e);
 INSERT INTO public.article_editorial_workflow(article_id,status,scheduled_at,approved_content_hash,reviewed_by,reviewed_at,review_note,updated_at) VALUES(a.id::text,'scheduled',now(),h,NULL,NULL,'System-authorized: attributed source report; not independently verified.',now())
 ON CONFLICT(article_id) DO UPDATE SET status='scheduled',scheduled_at=excluded.scheduled_at,approved_content_hash=excluded.approved_content_hash,review_note=excluded.review_note,updated_at=now() WHERE article_editorial_workflow.status='draft' AND article_editorial_workflow.reviewed_by IS NULL AND article_editorial_workflow.reviewed_at IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'Existing editorial workflow not overwritten'; END IF;
 INSERT INTO public.newsroom_editorial_audit_events(article_id,queue_id,event_type,details,content_fingerprint,actor_id,actor_kind) VALUES(a.id::text,q.id::text,'article_scheduled',jsonb_build_object('method','trusted_source_attribution','independent_verification',false,'kind',p->>'kind'),h,NULL,'system');
 RETURN true;
END $function$;
CREATE OR REPLACE FUNCTION public.prime_media_process_trusted_publications(p_limit integer DEFAULT 1)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE candidate record; scheduled integer:=0; held integer:=0; waiting integer:=0; reason text;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Service role required' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM public.newsroom_automation_settings WHERE id=1 AND publishing_mode='automatic' AND approval_mode='automatic' AND editorial_auto_enabled IS TRUE FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('scheduled',0,'held',0,'awaiting_readiness',0,'skipped',true); END IF;
 FOR candidate IN SELECT q.id FROM public.newsroom_ingestion_queue q LEFT JOIN private.pm_trusted_publication_retry r ON r.queue_id=q.id WHERE q.review_status='pending' AND q.published_article_id IS NULL AND q.editorial_auto_status='drafted' AND q.rewritten_draft IS NOT NULL AND q.research_status='candidate_ready' AND q.research_editorial_done IS TRUE AND EXISTS (SELECT 1 FROM public.newsroom_editorial_work w WHERE w.queue_id=q.id AND w.editorial_source_mode='research' AND w.editorial_status='editing' AND w.revision=1) AND q.selected_media_id IS NOT NULL AND (r.next_attempt_at IS NULL OR r.next_attempt_at<=now()) ORDER BY q.fetched_at,q.id LIMIT greatest(1,least(5,coalesce(p_limit,1))) FOR UPDATE OF q SKIP LOCKED LOOP
   BEGIN
     IF private.pm_trusted_convert(candidate.id) THEN scheduled:=scheduled+1; DELETE FROM private.pm_trusted_publication_retry WHERE queue_id=candidate.id;
     ELSE held:=held+1; INSERT INTO private.pm_trusted_publication_retry VALUES(candidate.id,now()+interval '30 minutes','Source, draft, staff workflow or configured media readiness not met') ON CONFLICT(queue_id) DO UPDATE SET next_attempt_at=excluded.next_attempt_at,reason=excluded.reason; END IF;
   EXCEPTION WHEN OTHERS THEN
     held:=held+1; INSERT INTO private.pm_trusted_publication_retry VALUES(candidate.id,now()+interval '30 minutes',left(SQLSTATE||': '||SQLERRM,500)) ON CONFLICT(queue_id) DO UPDATE SET next_attempt_at=excluded.next_attempt_at,reason=excluded.reason;
   END;
 END LOOP;
 SELECT count(*) INTO waiting FROM public.newsroom_ingestion_queue q WHERE q.review_status='pending' AND q.published_article_id IS NULL AND q.editorial_auto_status='drafted' AND q.rewritten_draft IS NOT NULL AND q.research_status='candidate_ready' AND q.research_editorial_done IS TRUE AND EXISTS (SELECT 1 FROM public.newsroom_editorial_work w WHERE w.queue_id=q.id AND w.editorial_source_mode='research' AND w.editorial_status='editing' AND w.revision=1);
 RETURN jsonb_build_object('scheduled',scheduled,'held',held,'awaiting_readiness',waiting,'skipped',false);
END $function$;
CREATE OR REPLACE FUNCTION public.prime_media_prepare_blog_candidates(p_limit integer DEFAULT 2)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $function$
DECLARE q public.newsroom_ingestion_queue%ROWTYPE; n integer:=0; ev jsonb; publisher text;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Service role required' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.newsroom_automation_settings WHERE id=1 AND publishing_mode='automatic' AND approval_mode='automatic' AND editorial_auto_enabled IS TRUE) THEN RETURN 0; END IF;
 FOR q IN SELECT item.* FROM public.newsroom_ingestion_queue item JOIN public.newsroom_news_sources s ON s.id=item.source_id
  WHERE s.enabled AND s.usage_permission='approved' AND s.source_type='rss' AND s.rights_status IS DISTINCT FROM 'revoked'
  AND private.pm_trusted_host(item.original_url)=private.pm_trusted_host(s.source_homepage)
  AND item.review_status='pending' AND item.reviewed_by IS NULL AND item.reviewed_at IS NULL AND item.published_article_id IS NULL
  AND item.rewritten_draft IS NULL AND item.research_editorial_done IS FALSE AND item.research_status IN ('pending','held')
  AND item.source_published_at BETWEEN now()-interval '3 days' AND now()
  AND length(private.pm_plain_text(item.source_excerpt))>=45
  AND NOT EXISTS(SELECT 1 FROM public.newsroom_editorial_work w WHERE w.queue_id=item.id)
  AND NOT EXISTS(SELECT 1 FROM public.newsroom_ingestion_queue other WHERE other.id<>item.id AND other.published_article_id IS NOT NULL AND regexp_replace(other.original_url,'#.*$','')=regexp_replace(item.original_url,'#.*$',''))
  AND (item.research_evidence->'research_summary'->>'policy' IS DISTINCT FROM 'attributed_blog_v1' OR item.research_next_attempt_at IS NULL OR item.research_next_attempt_at<=now())
  ORDER BY (item.full_text_permission='approved' AND s.full_text_research_allowed AND s.commercial_republication_allowed AND nullif(btrim(s.rights_reference),'') IS NOT NULL AND length(coalesce(item.source_full_text,''))>0) DESC, length(private.pm_plain_text(item.source_excerpt)) DESC,item.source_published_at DESC,item.id
  LIMIT greatest(1,least(5,coalesce(p_limit,2))) FOR UPDATE OF item SKIP LOCKED LOOP
   SELECT name INTO publisher FROM public.newsroom_news_sources WHERE id=q.source_id;
   ev:=jsonb_build_object('ok',true,'mode','approved_rss_blog','original_url',q.original_url,
      'research_summary',jsonb_build_object('gate','ready','policy','attributed_blog_v1','independent_source_count',0,'evidence_word_count',regexp_count(private.pm_plain_text(q.source_excerpt),'\S+')),
      'sources',jsonb_build_array(jsonb_build_object('source_id',q.source_id,'publisher',publisher,'url',q.original_url,'title',q.title,'text',q.source_excerpt,'evidence_type','approved_rss_excerpt','published_at',q.source_published_at)),'primary_source',NULL,
      'rights_note','Original short attributed reporting from facts in the approved RSS excerpt; no copying, no claim of independent verification.');
   IF q.research_evidence IS NOT NULL THEN
    INSERT INTO public.newsroom_research_evidence_archive(queue_id,source_id,prior_research_status,research_evidence,archive_reason)
    VALUES(q.id,q.source_id,q.research_status,q.research_evidence,'Preserved before switching to attributed blog policy.');
   END IF;
   UPDATE public.newsroom_ingestion_queue SET research_evidence=ev,research_status='candidate_ready',research_attempted_at=now(),research_next_attempt_at=NULL,research_editorial_attempts=0,research_editorial_due_at=NULL,research_editorial_error=NULL,editorial_auto_status='queued',editorial_auto_last_error=NULL,updated_at=now() WHERE id=q.id;
   IF NOT private.pm_auto_research_gate(q.id,ev) THEN RAISE EXCEPTION 'Prepared real RSS candidate failed its source integrity gate'; END IF;
   n:=n+1;
 END LOOP;
 RETURN n;
END $function$;
CREATE OR REPLACE FUNCTION public.prime_media_enrich_blog_candidate(p_queue_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $function$
DECLARE q public.newsroom_ingestion_queue%ROWTYPE; s public.newsroom_news_sources%ROWTYPE; e jsonb;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Service role required' USING ERRCODE='42501'; END IF;
 SELECT * INTO q FROM public.newsroom_ingestion_queue WHERE id=p_queue_id FOR UPDATE;
 IF NOT FOUND OR q.review_status<>'pending' OR q.published_article_id IS NOT NULL OR q.rewritten_draft IS NOT NULL OR q.research_editorial_done OR q.research_status<>'candidate_ready' OR q.research_evidence->>'mode' IS DISTINCT FROM 'approved_rss_blog' OR q.full_text_permission IS DISTINCT FROM 'approved' OR length(private.pm_plain_text(coalesce(q.source_full_text,'')))=0 THEN RETURN false; END IF;
 IF EXISTS(SELECT 1 FROM private.local_ai_jobs j WHERE starts_with(j.request_key,q.id::text||':prime_media_attributed_blog_v1_attempt_')) THEN RETURN false; END IF;
 SELECT * INTO s FROM public.newsroom_news_sources WHERE id=q.source_id FOR SHARE;
 IF NOT FOUND OR s.enabled IS DISTINCT FROM true OR s.usage_permission IS DISTINCT FROM 'approved' OR s.full_text_research_allowed IS DISTINCT FROM true OR s.commercial_republication_allowed IS DISTINCT FROM true OR s.rights_status NOT IN ('approved','partial') OR nullif(btrim(s.rights_reference),'') IS NULL THEN RETURN false; END IF;
 e:=jsonb_build_object('ok',true,'mode','authorized_blog_full_text','original_url',q.original_url,
  'research_summary',jsonb_build_object('gate','ready','policy','attributed_blog_v1','independent_source_count',0,'evidence_word_count',regexp_count(private.pm_plain_text(q.source_full_text),'\S+')),
  'sources',jsonb_build_array(jsonb_build_object('source_id',q.source_id,'publisher',s.name,'url',q.original_url,'title',q.title,'text',q.source_full_text,'evidence_type','authorized_primary_article_text','published_at',q.source_published_at)),'primary_source',NULL,'rights_note','Documented authorized source text for original attributed blog reporting. Do not copy text or claim independent verification.');
 INSERT INTO public.newsroom_research_evidence_archive(queue_id,source_id,prior_research_status,research_evidence,archive_reason) VALUES(q.id,q.source_id,q.research_status,q.research_evidence,'Replaced RSS preview with currently authorized complete source text before Qwen.');
 UPDATE public.newsroom_ingestion_queue SET research_evidence=e,updated_at=now() WHERE id=q.id;
 IF NOT private.pm_auto_research_gate(q.id,e) THEN RAISE EXCEPTION 'Full source evidence integrity failed'; END IF;
 RETURN true;
END $function$;
REVOKE ALL ON FUNCTION public.prime_media_enrich_blog_candidate(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prime_media_enrich_blog_candidate(uuid) TO service_role;
UPDATE public.newsroom_automation_settings SET require_featured_image=true,editorial_interval_minutes=2 WHERE id=1;
