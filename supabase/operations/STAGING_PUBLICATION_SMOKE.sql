-- ISOLATED STAGING ONLY. Supply an eligible staging queue UUID (approved RSS
-- source, prepared AI draft, pending/unlinked, selected verified image if required).
-- Entire test rolls back. Never run on production.
BEGIN;
-- SET LOCAL prime_media.allow_staging_test = 'yes';
-- SET LOCAL prime_media.smoke_queue_id = '<eligible staging queue UUID>';
DO $$
DECLARE qid uuid; aid text; before_count bigint; approval public.newsroom_system_publication_approvals%ROWTYPE; ok boolean; payload jsonb;
BEGIN
 IF current_setting('prime_media.allow_staging_test',true) IS DISTINCT FROM 'yes' THEN RAISE EXCEPTION 'Isolated staging opt-in required'; END IF;
 qid:=nullif(current_setting('prime_media.smoke_queue_id',true),'')::uuid;
 IF qid IS NULL THEN RAISE EXCEPTION 'Supply eligible staging queue UUID'; END IF;
 PERFORM set_config('request.jwt.claim.role','service_role',true);
 PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
 payload:=private.pm_trusted_payload(qid);
 IF payload IS NULL THEN RAISE EXCEPTION 'Staging fixture does not satisfy trusted-source readiness'; END IF;
 IF payload->>'kind' <> 'rss_brief' OR jsonb_array_length(payload->'citations')<>1 THEN RAISE EXCEPTION 'Use a single-source RSS briefing fixture to prove the simplified route'; END IF;
 SELECT count(*) INTO before_count FROM public.articles;
 ok:=private.pm_trusted_convert(qid);
 IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'Conversion failed'; END IF;
 SELECT published_article_id::text INTO STRICT aid FROM public.newsroom_ingestion_queue WHERE id=qid;
 SELECT * INTO STRICT approval FROM public.newsroom_system_publication_approvals WHERE article_id=aid AND policy_version='trusted-source-attribution-v1' AND revoked_at IS NULL;
 IF approval.evidence->>'independent_verification' IS DISTINCT FROM 'false' OR NOT EXISTS(SELECT 1 FROM public.articles a JOIN public.article_editorial_workflow w ON w.article_id=a.id::text WHERE a.id::text=aid AND a.status='draft' AND w.status='scheduled' AND w.reviewed_by IS NULL AND w.reviewed_at IS NULL AND w.approved_content_hash=public.newsroom_article_content_hash(a)) THEN RAISE EXCEPTION 'System authorization failed'; END IF;
 IF private.pm_trusted_convert(qid) IS DISTINCT FROM false OR (SELECT count(*) FROM public.articles)<>before_count+1 THEN RAISE EXCEPTION 'Duplicate protection failed'; END IF;
 BEGIN
  UPDATE public.articles SET title=title||' [staging integrity test]' WHERE id::text=aid;
  IF EXISTS(SELECT 1 FROM public.articles a WHERE a.id::text=aid AND private.pm_trusted_approval_current(a,approval.evidence,qid)) THEN RAISE EXCEPTION 'Stale content accepted'; END IF;
  RAISE EXCEPTION USING ERRCODE='P1234',MESSAGE='Rollback test edit';
 EXCEPTION WHEN SQLSTATE 'P1234' THEN NULL;
 END;
 BEGIN
  UPDATE public.newsroom_news_sources SET enabled=false WHERE id=(SELECT source_id FROM public.newsroom_ingestion_queue WHERE id=qid);
  IF EXISTS(SELECT 1 FROM public.articles a WHERE a.id::text=aid AND private.pm_trusted_approval_current(a,approval.evidence,qid)) THEN RAISE EXCEPTION 'Disabled source accepted'; END IF;
  RAISE EXCEPTION USING ERRCODE='P1234',MESSAGE='Rollback source test';
 EXCEPTION WHEN SQLSTATE 'P1234' THEN NULL;
 END;
 BEGIN
  UPDATE public.newsroom_automation_settings SET publishing_mode='manual' WHERE id=1;
  IF (public.prime_media_process_trusted_publications(1)->>'skipped') IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Manual mode called automatic publication'; END IF;
  IF EXISTS(SELECT 1 FROM public.articles a WHERE a.id::text=aid AND private.pm_trusted_approval_current(a,approval.evidence,qid)) THEN RAISE EXCEPTION 'Manual mode retained automatic approval'; END IF;
  RAISE EXCEPTION USING ERRCODE='P1234',MESSAGE='Rollback mode test';
 EXCEPTION WHEN SQLSTATE 'P1234' THEN NULL;
 END;
 PERFORM public.newsroom_publish_due_editorial();
 IF NOT EXISTS(SELECT 1 FROM public.articles a JOIN public.newsroom_system_publication_approvals s ON s.article_id=a.id::text WHERE a.id::text=aid AND a.status='published' AND s.published_at IS NOT NULL AND s.revoked_at IS NULL) THEN RAISE EXCEPTION 'Scheduled publication failed'; END IF;
 RAISE NOTICE 'Single-source conversion, system authorization, duplicate protection, stale content, disabled source, manual-mode guard and publication passed. Rolling back.';
END $$;
ROLLBACK;
