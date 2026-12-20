DO $$
DECLARE q public.newsroom_ingestion_queue%ROWTYPE; s public.newsroom_news_sources%ROWTYPE; w public.newsroom_editorial_work%ROWTYPE; e jsonb;
BEGIN
  SELECT * INTO q FROM public.newsroom_ingestion_queue WHERE id='5cb6d74c-22d7-4dad-ae79-2473c67d1e3f' FOR UPDATE;
  IF NOT FOUND OR q.review_status<>'pending' OR q.published_article_id IS NOT NULL OR q.full_text_permission IS DISTINCT FROM 'approved' OR length(coalesce(q.source_full_text,''))<500 THEN
    RAISE EXCEPTION 'Existing full-text candidate is not eligible for refresh';
  END IF;
  SELECT * INTO s FROM public.newsroom_news_sources WHERE id=q.source_id FOR SHARE;
  IF NOT FOUND OR s.enabled IS DISTINCT FROM true OR s.usage_permission IS DISTINCT FROM 'approved' OR s.full_text_research_allowed IS DISTINCT FROM true OR s.rights_status NOT IN ('approved','partial') OR nullif(btrim(s.rights_reference),'') IS NULL THEN
    RAISE EXCEPTION 'Registered publisher does not permit full-text research';
  END IF;
  SELECT * INTO w FROM public.newsroom_editorial_work WHERE queue_id=q.id FOR UPDATE;
  IF NOT FOUND OR w.editorial_source_mode IS DISTINCT FROM 'full_text' OR w.editorial_status IS DISTINCT FROM 'editing' OR w.revision<>1 THEN
    RAISE EXCEPTION 'Existing Qwen full-text draft is not the expected untouched work item';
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
    VALUES(q.id,q.source_id,q.research_status,q.research_evidence,'Rebuilt evidence from the already-approved full article for the full-article automatic blog workflow.');
  END IF;
  UPDATE public.newsroom_ingestion_queue
    SET research_evidence=e,research_status='candidate_ready',research_editorial_done=true,
        research_editorial_due_at=null,research_editorial_error=null,research_next_attempt_at=null,
        editorial_auto_status='drafted',editorial_auto_last_error=null,
        photo_discovery=null,photo_discovery_attempted_at=null,updated_at=now()
    WHERE id=q.id;
  IF NOT private.pm_auto_research_gate(q.id,e) THEN RAISE EXCEPTION 'Rebuilt full article evidence failed the production gate'; END IF;
  IF NOT private.pm_auto_research_draft_valid(w.headline,w.body,e) THEN RAISE EXCEPTION 'Existing original Qwen article does not pass the complete article validator'; END IF;
END $$;