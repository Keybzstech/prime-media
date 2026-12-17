-- Replaces the UNAPPLIED independent-receipt proposal at version 20261209000400.
-- No publication, rights changes or mode changes occur during installation.
BEGIN;
DO $$ BEGIN
 IF to_regclass('private.prime_media_publication_receipts') IS NOT NULL THEN RAISE EXCEPTION 'Earlier handoff already installed; use a separate forward migration'; END IF;
 IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='articles' AND column_name='author_id' AND is_nullable='NO' AND column_default IS NULL) THEN RAISE EXCEPTION 'System article author_id must be nullable or defaulted'; END IF;
END $$;
CREATE FUNCTION private.pm_trusted_host(p_url text) RETURNS text LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT CASE WHEN p_url ~ '^https://[A-Za-z0-9.-]+([/?#][^[:space:]]*)?$' THEN regexp_replace(lower(substring(p_url from '^https://([A-Za-z0-9.-]+)')),'^www\.','') ELSE NULL END;
$$;
CREATE FUNCTION private.pm_trusted_escape(t text) RETURNS text LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT replace(replace(replace(replace(replace(coalesce(t,''),'&','&amp;'),'<','&lt;'),'>','&gt;'),'"','&quot;'),'''','&#39;');
$$;
CREATE FUNCTION private.pm_trusted_article_hash(a public.articles) RETURNS text LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT encode(sha256(convert_to(jsonb_build_array(public.newsroom_article_content_hash(a),a.title,a.slug,a.body,a.summary,a.category,a.excerpt,a.seo_title,a.seo_description,a.author_name,a.hero_image,a.hero_image_media_id,a.hero_image_alt,a.hero_image_caption,a.hero_image_credit,a.hero_image_license,a.hero_image_source,a.featured,a.breaking,a.video_url,a.tags)::text,'UTF8')),'hex');
$$;
-- Produce a deterministic attributed story from a current AI draft. No human or
-- independent verification is asserted. Additional research is optional.
CREATE FUNCTION private.pm_trusted_payload(p_queue_id uuid) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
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
 IF length(btrim(coalesce(h,''))) NOT BETWEEN 8 AND 180 OR length(btrim(coalesce(b,''))) NOT BETWEEN 40 AND 12000 THEN RETURN NULL; END IF;
 -- No raw model HTML, and no unsupported independent-verification assertion.
 IF b ~* '(independently verified by prime media|prime media (has )?(confirmed|verified)|we (have )?independently verified)' THEN RETURN NULL; END IF;
 IF q.selected_media_id IS NOT NULL THEN
   SELECT * INTO m FROM public.newsroom_verified_media WHERE id=q.selected_media_id;
   IF NOT FOUND OR m.rights_status IS DISTINCT FROM 'verified' OR coalesce(m.object_path,'') !~ '^[A-Za-z0-9_/-]+\.[A-Za-z0-9]+$' OR NOT EXISTS(SELECT 1 FROM storage.objects o JOIN storage.buckets bk ON bk.id=o.bucket_id WHERE o.bucket_id='news-images' AND o.name=m.object_path AND bk.public IS TRUE) THEN RETURN NULL; END IF;
   img:='https://lmvvilcrnbjezzltgegz.supabase.co/storage/v1/object/public/news-images/'||m.object_path;
 ELSIF settings.require_featured_image IS DISTINCT FROM false THEN RETURN NULL; END IF;
 IF nullif(btrim(w.featured_image_url),'') IS NOT NULL AND w.featured_image_url IS DISTINCT FROM img THEN RETURN NULL; END IF;
 source_snapshot:=jsonb_build_array(s.id,s.name,s.enabled,s.usage_permission,s.source_type,s.source_homepage,s.feed_url,s.rights_status,s.full_text_research_allowed,s.commercial_republication_allowed,s.rights_reference);
 RETURN jsonb_build_object('kind',kind,'headline',btrim(h),'text',btrim(b),'citations',citations,'byline',settings.automated_publisher_name,'image',img,'media',CASE WHEN img IS NULL THEN NULL ELSE to_jsonb(m) END,'category',CASE WHEN w.category IN ('Sports','Technology','Health','Politics','Business','News','Entertainment','World') THEN w.category ELSE 'News' END,
 'input_hash',encode(sha256(convert_to(jsonb_build_array(q.id,q.original_url,q.title,q.source_excerpt,q.rewritten_draft,q.full_text_permission,CASE WHEN kind='permitted_full_text' THEN q.source_full_text ELSE NULL END,CASE WHEN kind='permitted_research' THEN q.research_evidence ELSE NULL END,source_snapshot,extra_snapshot,work_snapshot,q.selected_media_id,CASE WHEN img IS NULL THEN NULL ELSE to_jsonb(m) END,settings.require_featured_image,settings.automated_publisher_name)::text,'UTF8')),'hex'));
END $$;
CREATE FUNCTION private.pm_trusted_body(p jsonb) RETURNS text LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT '<p><em>'||CASE WHEN p->>'kind'='rss_brief' THEN 'AI-assisted news brief based on the cited publisher’s RSS report; not independently verified.' ELSE 'AI-assisted report based on the cited sources; not independently verified.' END||'</em></p><p>'||replace(private.pm_trusted_escape(p->>'text'),E'\n\n','</p><p>')||'</p><p>Sources:</p><ul>'||coalesce((SELECT string_agg('<li>'||private.pm_trusted_escape(c->>'publisher')||': <a href="'||private.pm_trusted_escape(c->>'url')||'">'||private.pm_trusted_escape(c->>'url')||'</a></li>','' ORDER BY ord) FROM jsonb_array_elements(p->'citations') WITH ORDINALITY x(c,ord)),'')||'</ul>';
$$;
CREATE FUNCTION private.pm_trusted_approval_current(a public.articles, e jsonb, p_queue uuid) RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE p jsonb;
BEGIN
 p:=private.pm_trusted_payload(p_queue);
 RETURN coalesce(p IS NOT NULL AND e->>'method'='trusted_source_attribution' AND e->>'input_hash'=p->>'input_hash' AND e->>'article_hash'=private.pm_trusted_article_hash(a) AND a.title=p->>'headline' AND a.body=private.pm_trusted_body(p) AND a.author_name=p->>'byline' AND a.hero_image IS NOT DISTINCT FROM p->>'image' AND EXISTS(SELECT 1 FROM public.newsroom_ingestion_queue q WHERE q.id=p_queue AND q.published_article_id::text=a.id::text),false);
END $$;
-- Extend the existing insert guard only for the explicit trusted-source policy.
-- Existing independently verified approvals retain their original strict rules.
DO $patch$
DECLARE d text; anchor text:=E'BEGIN\n  SELECT * INTO q';
BEGIN
 SELECT pg_get_functiondef('public.newsroom_validate_system_publication_approval_rights()'::regprocedure) INTO d;
 IF d IS NULL OR strpos(d,'v_source_count < 2 OR v_domain_count < 2')=0 OR (length(d)-length(replace(d,anchor,'')))/length(anchor)<>1 THEN RAISE EXCEPTION 'Unexpected approval guard definition'; END IF;
 EXECUTE replace(d,anchor,$branch$BEGIN
 IF NEW.policy_version='trusted-source-attribution-v1' THEN
   IF auth.role() IS DISTINCT FROM 'service_role' OR NOT EXISTS(SELECT 1 FROM public.articles a WHERE a.id::text=NEW.article_id AND a.status='draft' AND NEW.content_hash=public.newsroom_article_content_hash(a) AND private.pm_trusted_approval_current(a,NEW.evidence,NEW.source_queue_id)) THEN RAISE EXCEPTION 'Trusted-source authorization failed current input checks'; END IF;
   RETURN NEW;
 END IF;
  SELECT * INTO q$branch$);
END $patch$;
CREATE TABLE private.pm_trusted_publication_retry(queue_id uuid PRIMARY KEY REFERENCES public.newsroom_ingestion_queue(id) ON DELETE CASCADE, next_attempt_at timestamptz NOT NULL, reason text NOT NULL);
ALTER TABLE private.pm_trusted_publication_retry ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.pm_trusted_publication_retry FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION private.pm_trusted_convert(p_queue uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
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
 IF p IS NULL THEN RETURN false; END IF;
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
END $$;
CREATE FUNCTION public.prime_media_process_trusted_publications(p_limit integer DEFAULT 1) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE candidate record; scheduled integer:=0; held integer:=0; waiting integer:=0; reason text;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Service role required' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM public.newsroom_automation_settings WHERE id=1 AND publishing_mode='automatic' AND approval_mode='automatic' AND editorial_auto_enabled IS TRUE FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('scheduled',0,'held',0,'awaiting_readiness',0,'skipped',true); END IF;
 FOR candidate IN SELECT q.id FROM public.newsroom_ingestion_queue q LEFT JOIN private.pm_trusted_publication_retry r ON r.queue_id=q.id WHERE q.review_status='pending' AND q.published_article_id IS NULL AND q.editorial_auto_status='drafted' AND q.rewritten_draft IS NOT NULL AND (r.next_attempt_at IS NULL OR r.next_attempt_at<=now()) ORDER BY q.fetched_at,q.id LIMIT greatest(1,least(5,coalesce(p_limit,1))) FOR UPDATE OF q SKIP LOCKED LOOP
   BEGIN
     IF private.pm_trusted_convert(candidate.id) THEN scheduled:=scheduled+1; DELETE FROM private.pm_trusted_publication_retry WHERE queue_id=candidate.id;
     ELSE held:=held+1; INSERT INTO private.pm_trusted_publication_retry VALUES(candidate.id,now()+interval '30 minutes','Source, draft, staff workflow or configured media readiness not met') ON CONFLICT(queue_id) DO UPDATE SET next_attempt_at=excluded.next_attempt_at,reason=excluded.reason; END IF;
   EXCEPTION WHEN OTHERS THEN
     held:=held+1; INSERT INTO private.pm_trusted_publication_retry VALUES(candidate.id,now()+interval '30 minutes',left(SQLSTATE||': '||SQLERRM,500)) ON CONFLICT(queue_id) DO UPDATE SET next_attempt_at=excluded.next_attempt_at,reason=excluded.reason;
   END;
 END LOOP;
 SELECT count(*) INTO waiting FROM public.newsroom_ingestion_queue q WHERE q.review_status='pending' AND q.published_article_id IS NULL AND q.editorial_auto_status='drafted' AND q.rewritten_draft IS NOT NULL;
 RETURN jsonb_build_object('scheduled',scheduled,'held',held,'awaiting_readiness',waiting,'skipped',false);
END $$;
-- Keep legacy approvals and human-reviewed publication intact. Only the new
-- explicitly labelled system policy receives the new current-input predicate.
DO $patch$
DECLARE d text; anchor text:='sa.id is not null';
BEGIN
 SELECT pg_get_functiondef('public.newsroom_publish_due_editorial()'::regprocedure) INTO d;
 IF d IS NULL OR (length(d)-length(replace(d,anchor,'')))/length(anchor)<>1 OR strpos(d,'w.approved_content_hash = public.newsroom_article_content_hash(a)')=0 THEN RAISE EXCEPTION 'Unexpected scheduler definition'; END IF;
 EXECUTE replace(d,anchor,'(sa.id is not null and (sa.policy_version <> ''trusted-source-attribution-v1'' or private.pm_trusted_approval_current(a,sa.evidence,sa.source_queue_id)))');
END $patch$;
-- Lock mutable input rows during actual publication; recheck even on a direct
-- status update. Human approval of an edited article still uses existing rules.
CREATE FUNCTION private.pm_trusted_publish_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE sa public.newsroom_system_publication_approvals%ROWTYPE; q public.newsroom_ingestion_queue%ROWTYPE;
BEGIN
 IF NEW.status IS DISTINCT FROM 'published' OR OLD.status='published' THEN RETURN NEW; END IF;
 SELECT * INTO sa FROM public.newsroom_system_publication_approvals WHERE article_id=NEW.id::text AND policy_version='trusted-source-attribution-v1' ORDER BY authorised_at DESC LIMIT 1;
 IF NOT FOUND THEN RETURN NEW; END IF;
 IF EXISTS(SELECT 1 FROM public.article_editorial_workflow f WHERE f.article_id=NEW.id::text AND f.reviewed_by IS NOT NULL AND f.reviewed_at IS NOT NULL AND f.approved_content_hash=public.newsroom_article_content_hash(NEW)) THEN RETURN NEW; END IF;
 PERFORM 1 FROM public.newsroom_automation_settings WHERE id=1 FOR SHARE;
 SELECT * INTO q FROM public.newsroom_ingestion_queue WHERE id=sa.source_queue_id FOR SHARE;
 PERFORM 1 FROM public.newsroom_editorial_work WHERE queue_id=q.id FOR SHARE;
 PERFORM 1 FROM public.newsroom_news_sources n WHERE n.id=q.source_id OR n.id::text IN (SELECT x->>'source_id' FROM public.newsroom_editorial_work w CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(w.source_citations)='array' THEN w.source_citations ELSE '[]'::jsonb END) x WHERE w.queue_id=q.id) ORDER BY n.id FOR SHARE;
 PERFORM 1 FROM public.newsroom_verified_media WHERE id=q.selected_media_id FOR SHARE;
 PERFORM 1 FROM storage.objects o JOIN public.newsroom_verified_media m ON m.object_path=o.name WHERE m.id=q.selected_media_id AND o.bucket_id='news-images' FOR SHARE OF o;
 SELECT * INTO STRICT sa FROM public.newsroom_system_publication_approvals WHERE id=sa.id FOR SHARE;
 IF sa.revoked_at IS NOT NULL OR sa.content_hash IS DISTINCT FROM public.newsroom_article_content_hash(NEW) OR NOT private.pm_trusted_approval_current(NEW,sa.evidence,sa.source_queue_id) OR NOT EXISTS(SELECT 1 FROM public.article_editorial_workflow f WHERE f.article_id=NEW.id::text AND f.status='scheduled' AND f.scheduled_at<=now() AND f.approved_content_hash=sa.content_hash) THEN RAISE EXCEPTION 'Trusted-source approval is no longer current'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER pm_trusted_publish_guard BEFORE UPDATE OF status ON public.articles FOR EACH ROW EXECUTE FUNCTION private.pm_trusted_publish_guard();
REVOKE ALL ON FUNCTION private.pm_trusted_host(text),private.pm_trusted_escape(text),private.pm_trusted_article_hash(public.articles),private.pm_trusted_payload(uuid),private.pm_trusted_body(jsonb),private.pm_trusted_approval_current(public.articles,jsonb,uuid),private.pm_trusted_convert(uuid),private.pm_trusted_publish_guard() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.prime_media_process_trusted_publications(integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.prime_media_process_trusted_publications(integer) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
