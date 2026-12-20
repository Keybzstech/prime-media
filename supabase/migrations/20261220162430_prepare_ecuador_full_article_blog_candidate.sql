DO $$
DECLARE q public.newsroom_ingestion_queue%ROWTYPE; s public.newsroom_news_sources%ROWTYPE; e jsonb;
BEGIN
  SELECT * INTO q FROM public.newsroom_ingestion_queue WHERE id='a13b3a19-88d8-49e8-a3ed-9e2b23594702' FOR UPDATE;
  IF NOT FOUND OR q.review_status<>'pending' OR q.published_article_id IS NOT NULL OR q.full_text_permission IS DISTINCT FROM 'approved' OR length(coalesce(q.source_full_text,''))<500 THEN
    RAISE EXCEPTION 'Ecuador candidate is not eligible for full-text preparation';
  END IF;
  SELECT * INTO s FROM public.newsroom_news_sources WHERE id=q.source_id FOR SHARE;
  IF NOT FOUND OR s.enabled IS DISTINCT FROM true OR s.usage_permission IS DISTINCT FROM 'approved' OR s.full_text_research_allowed IS DISTINCT FROM true OR s.rights_status NOT IN ('approved','partial') OR nullif(btrim(s.rights_reference),'') IS NULL THEN
    RAISE EXCEPTION 'Registered publisher does not permit full-text research';
  END IF;
  IF EXISTS(SELECT 1 FROM public.newsroom_editorial_work WHERE queue_id=q.id) THEN
    RAISE EXCEPTION 'Ecuador candidate already has editorial work; do not overwrite';
  END IF;
  e:=jsonb_build_object(
    'ok',true,'mode','authorized_blog_full_text','original_url',q.original_url,
    'research_summary',jsonb_build_object('gate','ready','policy','attributed_blog_v1','independent_source_count',0,'evidence_word_count',regexp_count(private.pm_plain_text(q.source_full_text),'[[:alnum:]]+')),
    'sources',jsonb_build_array(jsonb_build_object('source_id',q.source_id,'publisher',s.name,'url',q.original_url,'title',q.title,'text',q.source_full_text,'evidence_type','authorized_primary_article_text','published_at',q.source_published_at)),
    'primary_source',null,
    'rights_note','Approved full source text is used only as factual research input. Prime Media publishes an original article, not copied source wording.'
  );
  IF q.research_evidence IS NOT NULL THEN
    INSERT INTO public.newsroom_research_evidence_archive(queue_id,source_id,prior_research_status,research_evidence,archive_reason)
    VALUES(q.id,q.source_id,q.research_status,q.research_evidence,'Replaced RSS teaser evidence with the registered approved full article for automatic blog drafting.');
  END IF;
  UPDATE public.newsroom_ingestion_queue
    SET research_evidence=e,research_status='candidate_ready',research_editorial_done=false,
        research_editorial_attempts=0,research_editorial_due_at=now(),research_editorial_error=null,
        research_next_attempt_at=null,editorial_auto_status='queued',editorial_auto_last_error=null,
        photo_discovery=null,photo_discovery_attempted_at=null,updated_at=now()
    WHERE id=q.id;
  IF NOT private.pm_auto_research_gate(q.id,e) THEN RAISE EXCEPTION 'Ecuador full article evidence failed the production gate'; END IF;
END $$;