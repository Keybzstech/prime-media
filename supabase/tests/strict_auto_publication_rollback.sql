
DO $test$
DECLARE origin public.newsroom_news_sources%ROWTYPE; s1 public.newsroom_news_sources%ROWTYPE; s2 public.newsroom_news_sources%ROWTYPE; qid uuid:=gen_random_uuid(); wid uuid; aid uuid; mid uuid; ev jsonb; bad jsonb; txt1 text; txt2 text; body text; article_status text; article_public boolean; n integer; passed boolean:=false;
BEGIN
  BEGIN
    PERFORM set_config('request.jwt.claim.role','service_role',true);
    PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
    SELECT * INTO STRICT origin FROM public.newsroom_news_sources WHERE name='KBC' AND enabled AND usage_permission='approved';
    SELECT * INTO STRICT s1 FROM public.newsroom_news_sources WHERE name='Capital FM Kenya' AND enabled AND usage_permission='approved';
    SELECT * INTO STRICT s2 FROM public.newsroom_news_sources WHERE name='Citizen Digital' AND enabled AND usage_permission='approved';
    SELECT string_agg('alpha'||i,' ') INTO txt1 FROM generate_series(1,160) i;
    SELECT string_agg('beta'||i,' ') INTO txt2 FROM generate_series(1,160) i;
    SELECT string_agg(para,E'\n\n' ORDER BY grp) INTO body FROM (SELECT (i-1)/80 AS grp,string_agg('fixtureword'||i,' ' ORDER BY i) AS para FROM generate_series(1,320) i GROUP BY 1) p;
    ev:=jsonb_build_object('research_summary',jsonb_build_object('gate','ready'),'sources',jsonb_build_array(
      jsonb_build_object('source_id',s1.id,'publisher',s1.name,'url',rtrim(s1.source_homepage,'/')||'/prime-rollback-test-'||qid,'evidence_type','approved_rss_excerpt','text',txt1,'published_at',now()-interval '1 hour'),
      jsonb_build_object('source_id',s2.id,'publisher',s2.name,'url',rtrim(s2.source_homepage,'/')||'/prime-rollback-test-'||qid,'evidence_type','approved_rss_excerpt','text',txt2,'published_at',now()-interval '1 hour')));
    UPDATE public.newsroom_automation_settings SET publishing_mode='automatic',approval_mode='automatic' WHERE id=1;
    INSERT INTO public.newsroom_ingestion_queue(id,source_id,source_name,external_id,original_url,title,source_published_at,research_status,research_evidence)
    VALUES(qid,origin.id,origin.name,'rollback-test-'||qid,rtrim(origin.source_homepage,'/')||'/prime-rollback-test-'||qid,'TEST ONLY - rollback regression',now()-interval '1 hour','candidate_ready',ev);
    IF NOT private.pm_auto_research_gate(qid,ev) THEN RAISE EXCEPTION 'Valid evidence did not pass strict gate'; END IF;
    bad:=jsonb_set(ev,'{sources}',jsonb_build_array(ev->'sources'->0));
    UPDATE public.newsroom_ingestion_queue SET research_evidence=bad WHERE id=qid;
    IF private.pm_auto_research_gate(qid,bad) THEN RAISE EXCEPTION 'Single publisher bypass'; END IF;
    bad:=jsonb_set(ev,'{sources,0,text}',to_jsonb(''::text||repeat('a ',139)));
    UPDATE public.newsroom_ingestion_queue SET research_evidence=bad WHERE id=qid;
    IF private.pm_auto_research_gate(qid,bad) THEN RAISE EXCEPTION '299 words bypass'; END IF;
    bad:=jsonb_set(ev,'{sources,1,text}',to_jsonb(txt1));
    UPDATE public.newsroom_ingestion_queue SET research_evidence=bad WHERE id=qid;
    IF private.pm_auto_research_gate(qid,bad) THEN RAISE EXCEPTION 'Duplicated evidence bypass'; END IF;
    bad:=jsonb_set(ev,'{sources,1,source_id}',to_jsonb(s1.id));
    UPDATE public.newsroom_ingestion_queue SET research_evidence=bad WHERE id=qid;
    IF private.pm_auto_research_gate(qid,bad) THEN RAISE EXCEPTION 'Duplicated source bypass'; END IF;
    UPDATE public.newsroom_ingestion_queue SET research_evidence=ev WHERE id=qid;
    IF NOT public.prime_media_validate_auto_research(qid) THEN RAISE EXCEPTION 'Pre-AI research validation failed'; END IF;
    IF private.pm_auto_publisher_domain('rfi.fr') IS DISTINCT FROM private.pm_auto_publisher_domain('france24.com') THEN RAISE EXCEPTION 'Media ownership grouping failed'; END IF;
    IF NOT private.pm_auto_research_draft_valid('TEST ONLY - rollback regression',body,ev) THEN RAISE EXCEPTION 'Complete original draft rejected'; END IF;
    IF private.pm_auto_research_draft_valid('TEST ONLY - rollback regression',body||' 987654321',ev) THEN RAISE EXCEPTION 'Unsupported numeral passed'; END IF;
    IF private.pm_auto_research_draft_valid('TEST ONLY - rollback regression',txt1||E'\n\n'||body,ev) THEN RAISE EXCEPTION 'Copied source passed'; END IF;
    IF private.pm_auto_research_draft_valid('TEST ONLY - rollback regression',split_part(body,E'\n\n',1)||E'\n\n'||body,ev) THEN RAISE EXCEPTION 'Repeated paragraph passed'; END IF;
    wid:=public.newsroom_save_researched_editorial_candidate(qid,ev,'TEST ONLY - rollback regression',body,'Rollback-only synthetic regression');
    IF NOT EXISTS(SELECT 1 FROM public.newsroom_ingestion_queue WHERE id=qid AND research_editorial_done AND editorial_auto_status='drafted' AND rewritten_draft IS NOT NULL) THEN RAISE EXCEPTION 'Research draft failed to hand off'; END IF;
    IF private.pm_trusted_payload(qid) IS NOT NULL THEN RAISE EXCEPTION 'Missing image bypass'; END IF;
    SELECT m.id INTO mid FROM public.newsroom_verified_media m JOIN storage.objects o ON o.name=m.object_path AND o.bucket_id='news-images' JOIN storage.buckets b ON b.id=o.bucket_id AND b.public WHERE m.rights_status='verified' LIMIT 1;
    IF mid IS NULL THEN RAISE EXCEPTION 'No verified test image is available'; END IF;
    UPDATE public.newsroom_ingestion_queue SET selected_media_id=mid WHERE id=qid;
    IF (public.prime_media_process_trusted_publications(1)->>'scheduled')::integer<>1 THEN RAISE EXCEPTION 'Scheduled batch failed despite eligible draft and verified image'; END IF;
    SELECT published_article_id INTO aid FROM public.newsroom_ingestion_queue WHERE id=qid;
    IF aid IS NULL OR NOT EXISTS(SELECT 1 FROM public.article_editorial_workflow WHERE article_id=aid::text AND status='scheduled') THEN RAISE EXCEPTION 'Scheduling failed'; END IF;
    EXECUTE 'SET LOCAL ROLE anon';
    IF EXISTS(SELECT 1 FROM public.articles WHERE id=aid) THEN RAISE EXCEPTION 'Private scheduled draft visible to anonymous readers'; END IF;
    EXECUTE 'RESET ROLE';
    -- Invalidate evidence after approval; publication must refuse the approved article.
    UPDATE public.newsroom_ingestion_queue SET research_evidence=bad WHERE id=qid;
    PERFORM public.newsroom_publish_due_editorial();
    SELECT status INTO article_status FROM public.articles WHERE id=aid;
    IF article_status IS DISTINCT FROM 'draft' THEN RAISE EXCEPTION 'Changed evidence was published'; END IF;
    UPDATE public.newsroom_ingestion_queue SET research_evidence=ev WHERE id=qid;
    n:=public.newsroom_publish_due_editorial();
    SELECT status,is_public INTO article_status,article_public FROM public.articles WHERE id=aid;
    IF article_status IS DISTINCT FROM 'published' OR article_public IS DISTINCT FROM true THEN RAISE EXCEPTION 'Due publish failed: %, %, count %',article_status,article_public,n; END IF;
    IF NOT EXISTS(SELECT 1 FROM public.article_editorial_workflow WHERE article_id=aid::text AND status='published') THEN RAISE EXCEPTION 'Published article workflow not updated'; END IF;
    EXECUTE 'SET LOCAL ROLE anon';
    IF NOT EXISTS(SELECT 1 FROM public.articles WHERE id=aid AND status='published') THEN RAISE EXCEPTION 'Published article not visible to anonymous readers'; END IF;
    EXECUTE 'RESET ROLE';
    RAISE EXCEPTION SQLSTATE 'PZ001' USING MESSAGE='Expected rollback of successful test';
  EXCEPTION WHEN SQLSTATE 'PZ001' THEN passed:=true;
  END;
  IF NOT passed OR EXISTS(SELECT 1 FROM public.newsroom_ingestion_queue WHERE id=qid) OR EXISTS(SELECT 1 FROM public.articles WHERE id=aid) THEN RAISE EXCEPTION 'Rollback failed'; END IF;
END
$test$;
SELECT 'PASS: research gate; group ownership; originality, numbers and repetition; draft handoff; verified image; scheduled batch; anonymous visibility; changed evidence blocked; rollback verified' AS regression;
