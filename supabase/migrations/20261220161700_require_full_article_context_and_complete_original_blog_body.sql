DO $$
DECLARE v text; old text; new text;
BEGIN
  v := pg_get_functiondef('private.pm_auto_research_gate(uuid,jsonb)'::regprocedure);
  old := 'RETURN cardinality(domains)>=1 AND total>0;';
  new := 'RETURN cardinality(domains)>=1 AND total>=95 AND EXISTS (SELECT 1 FROM jsonb_array_elements(p_evidence->''sources'') x WHERE x->>''evidence_type'' IN (''authorized_article_text'',''authorized_primary_article_text'') AND regexp_count(private.pm_plain_text(x->>''text''), ''[[:alnum:]]+'')>=95);';
  IF position(old in v)=0 THEN RAISE EXCEPTION 'Research evidence gate patch point missing'; END IF;
  EXECUTE replace(v,old,new);

  v := pg_get_functiondef('private.pm_auto_research_draft_valid(text,text,jsonb)'::regprocedure);
  old := 'IF n=0 OR body ~*';
  new := 'IF n<250 OR body ~*';
  IF position(old in v)=0 THEN RAISE EXCEPTION 'Draft word-count patch point missing'; END IF;
  EXECUTE replace(v,old,new);

  v := pg_get_functiondef('public.prime_media_prepare_blog_candidates(integer)'::regprocedure);
  old := 'AND length(private.pm_plain_text(item.source_excerpt))>=45';
  new := 'AND item.full_text_permission=''approved'' AND s.full_text_research_allowed IS TRUE AND nullif(btrim(s.rights_reference),'''') IS NOT NULL AND length(private.pm_plain_text(coalesce(item.source_full_text,'''')))>=500';
  IF position(old in v)=0 THEN RAISE EXCEPTION 'Blog candidate excerpt eligibility patch point missing'; END IF;
  v := replace(v,old,new);
  old := 's.full_text_research_allowed AND s.commercial_republication_allowed AND nullif(btrim(s.rights_reference),'''') IS NOT NULL';
  new := 's.full_text_research_allowed AND nullif(btrim(s.rights_reference),'''') IS NOT NULL';
  IF position(old in v)=0 THEN RAISE EXCEPTION 'Blog candidate rights ranking patch point missing'; END IF;
  v := replace(v,old,new);
  old := 'regexp_count(private.pm_plain_text(q.source_excerpt)';
  new := 'regexp_count(private.pm_plain_text(q.source_full_text)';
  IF position(old in v)=0 THEN RAISE EXCEPTION 'Blog candidate evidence count patch point missing'; END IF;
  v := replace(v,old,new);
  old := '''text'',q.source_excerpt,''evidence_type'',''approved_rss_excerpt''';
  new := '''text'',q.source_full_text,''evidence_type'',''authorized_primary_article_text''';
  IF position(old in v)=0 THEN RAISE EXCEPTION 'Blog candidate evidence payload patch point missing'; END IF;
  v := replace(v,old,new);
  old := 'Original short attributed reporting from facts in the approved RSS excerpt; no copying, no claim of independent verification.';
  new := 'Original attributed blog reporting based on the approved full article text; do not copy source wording or claim independent verification.';
  IF position(old in v)=0 THEN RAISE EXCEPTION 'Blog candidate rights note patch point missing'; END IF;
  EXECUTE v;

  v := pg_get_functiondef('public.prime_media_enrich_blog_candidate(uuid)'::regprocedure);
  old := ' OR s.commercial_republication_allowed IS DISTINCT FROM true';
  IF position(old in v)=0 THEN RAISE EXCEPTION 'Enrichment commercial-republication restriction patch point missing'; END IF;
  EXECUTE replace(v,old,'');

  v := pg_get_functiondef('private.pm_trusted_payload(uuid)'::regprocedure);
  old := ' OR s.commercial_republication_allowed IS DISTINCT FROM true';
  IF position(old in v)=0 THEN RAISE EXCEPTION 'Trusted payload commercial-republication restriction patch point missing'; END IF;
  EXECUTE replace(v,old,'');
END $$;