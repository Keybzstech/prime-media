-- Prime Media: owner-authorised public-page research, primary-source automation,
-- complete original drafts and featured-image publication. This does NOT grant
-- commercial republication, source-text reuse or publisher-image reuse rights.

COMMENT ON COLUMN public.newsroom_news_sources.full_text_research_allowed IS
  'Owner/admin-authorised access to inspect accessible public article pages for factual research only. This is not a commercial republication, text reuse or image reuse licence.';

DO $grant_research$
DECLARE
  src record;
  old_state jsonb;
  new_state jsonb;
BEGIN
  FOR src IN
    SELECT id, name, full_text_research_allowed, rights_status,
           rights_management_mode, rights_expires_at
    FROM public.newsroom_news_sources
    WHERE enabled IS TRUE
      AND usage_permission = 'approved'
      AND source_type = 'rss'
      AND rights_status IS DISTINCT FROM 'revoked'
      AND source_homepage IS NOT NULL
      AND full_text_research_allowed IS DISTINCT FROM TRUE
    FOR UPDATE
  LOOP
    old_state := jsonb_build_object(
      'full_text_research_allowed', src.full_text_research_allowed,
      'rights_status', src.rights_status,
      'rights_management_mode', src.rights_management_mode,
      'rights_expires_at', src.rights_expires_at
    );

    UPDATE public.newsroom_news_sources
       SET full_text_research_allowed = TRUE,
           rights_management_mode = 'admin_command',
           rights_expires_at = NULL,
           updated_at = now()
     WHERE id = src.id;

    SELECT jsonb_build_object(
      'full_text_research_allowed', full_text_research_allowed,
      'rights_status', rights_status,
      'rights_management_mode', rights_management_mode,
      'rights_expires_at', rights_expires_at,
      'commercial_republication_allowed', commercial_republication_allowed,
      'content_reuse_allowed', content_reuse_allowed,
      'image_reuse_allowed', image_reuse_allowed
    )
      INTO new_state
      FROM public.newsroom_news_sources
     WHERE id = src.id;

    INSERT INTO public.newsroom_publisher_rights_audit(
      actor_user_id, actor_type, source_id, source_name, command,
      permission_changed, old_state, new_state, licence_label, expires_at
    ) VALUES (
      NULL, 'system', src.id, src.name, 'GRANT_FULL_TEXT_RESEARCH',
      'full_text_research', old_state, new_state, NULL, NULL
    );
  END LOOP;
END
$grant_research$;

UPDATE public.newsroom_ingestion_queue q
   SET research_status = 'pending',
       research_next_attempt_at = now(),
       research_attempted_at = NULL,
       research_editorial_error = NULL,
       updated_at = now()
 WHERE q.review_status = 'pending'
   AND q.published_article_id IS NULL
   AND q.rewritten_draft IS NULL
   AND q.research_editorial_done IS FALSE
   AND q.research_status = 'held'
   AND q.source_published_at >= now() - interval '72 hours'
   AND q.source_published_at <= now()
   AND EXISTS (
     SELECT 1 FROM public.newsroom_news_sources s
      WHERE s.id = q.source_id
        AND s.enabled IS TRUE
        AND s.usage_permission = 'approved'
        AND s.source_type = 'rss'
        AND s.full_text_research_allowed IS TRUE
        AND s.rights_management_mode = 'admin_command'
        AND s.rights_status IN ('approved','partial')
   );

DO $primary_gate$
DECLARE
  v_def text;
  v_before text;
BEGIN
  v_def := pg_get_functiondef('private.pm_auto_research_gate(uuid,jsonb)'::regprocedure);
  v_before := v_def;
  v_def := replace(v_def,
    'jsonb_array_length(p_evidence->''sources'') NOT BETWEEN 2 AND 20',
    'jsonb_array_length(p_evidence->''sources'') NOT BETWEEN 1 AND 20');
  v_def := replace(v_def,
    '  n integer;',
    E'  n integer;\n  origin_words integer := 0;');
  v_def := replace(v_def,
    '      origin_seen := true;',
    E'      IF kind = ''authorized_primary_article_text'' THEN origin_words := n; END IF;\n      origin_seen := true;');
  v_def := replace(v_def,
    '  RETURN independent_count >= 2' || E'\n' ||
    '     AND cardinality(domains) >= 2' || E'\n' ||
    '     AND total >= 300' || E'\n' ||
    '     AND summary_count = independent_count' || E'\n' ||
    '     AND summary_domains = cardinality(domains)' || E'\n' ||
    '     AND summary_words = total;',
    '  RETURN origin_seen' || E'\n' ||
    '     AND (origin_words >= 95 OR (independent_count >= 2 AND cardinality(domains) >= 2 AND total >= 300))' || E'\n' ||
    '     AND summary_count = independent_count' || E'\n' ||
    '     AND summary_domains = cardinality(domains)' || E'\n' ||
    '     AND summary_words = total;'
  );
  IF v_def = v_before OR position('origin_words integer' in v_def) = 0
     OR position('origin_words >= 95' in v_def) = 0 THEN
    RAISE EXCEPTION 'Could not safely update the automatic research gate definition';
  END IF;
  EXECUTE v_def;
END
$primary_gate$;

DO $save_candidate$
DECLARE
  v_def text;
  v_before text;
BEGIN
  v_def := pg_get_functiondef('public.newsroom_save_researched_editorial_candidate(uuid,jsonb,text,text,text)'::regprocedure);
  v_before := v_def;
  v_def := replace(v_def, 'FILTER (WHERE s.id <> q.source_id)', '');
  v_def := replace(v_def,
    'AND nullif(btrim(s.rights_reference),'''') IS NOT NULL',
    'AND (nullif(btrim(s.rights_reference),'''') IS NOT NULL OR (s.rights_management_mode=''admin_command'' AND (s.rights_expires_at IS NULL OR s.rights_expires_at>now())))');
  v_def := replace(v_def,
    'IF v_source_count < 2 OR v_domain_count < 2 OR v_word_count < 300 THEN',
    'IF v_source_count < 1 OR v_domain_count < 1 OR v_word_count < 95 THEN');
  v_def := replace(v_def,
    'Blog publishing requires two independent approved publishers and 300 corroboration words (found %, %, %)',
    'Blog publishing requires a complete primary article or sufficient independent research evidence (found %, %, %)');
  v_def := replace(v_def,
    'Automatic blog gate requires two independent publishers and at least 300 qualifying corroboration words',
    'Automatic blog gate requires a complete primary article or sufficient independent research evidence');
  IF v_def = v_before OR position('v_source_count < 1' in v_def) = 0
     OR position('rights_management_mode=''admin_command''' in v_def) = 0 THEN
    RAISE EXCEPTION 'Could not safely update the research candidate persistence function';
  END IF;
  EXECUTE v_def;
END
$save_candidate$;

DO $quality$
DECLARE
  v_def text;
  v_before text;
BEGIN
  v_def := pg_get_functiondef('private.pm_auto_research_draft_valid(text,text,jsonb)'::regprocedure);
  v_before := v_def;
  v_def := replace(v_def, 'IF n<300 OR', 'IF n<120 OR');
  IF v_def = v_before THEN RAISE EXCEPTION 'Automatic draft word threshold was not found'; END IF;
  EXECUTE v_def;

  v_def := pg_get_functiondef('private.pm_article_row_publication_ready(public.articles)'::regprocedure);
  v_before := v_def;
  v_def := replace(v_def, 'IF word_count<300 THEN RETURN false; END IF;', 'IF word_count<80 THEN RETURN false; END IF;');
  IF v_def = v_before THEN RAISE EXCEPTION 'Article publication word threshold was not found'; END IF;
  EXECUTE v_def;

  v_def := pg_get_functiondef('public.newsroom_block_direct_publication()'::regprocedure);
  v_before := v_def;
  v_def := replace(v_def, 'All publication paths require 300 original words', 'All publication paths require substantive original content');
  v_def := replace(v_def, 'at least 300 original words', 'substantive original content');
  IF v_def = v_before THEN RAISE EXCEPTION 'Publication trigger quality message was not found'; END IF;
  EXECUTE v_def;

  v_def := pg_get_functiondef('public.newsroom_editorial_manage(text,text,text,timestamp with time zone)'::regprocedure);
  v_before := v_def;
  v_def := replace(v_def, 'at least 300 original words', 'substantive original content');
  IF v_def = v_before THEN RAISE EXCEPTION 'Manual editorial quality message was not found'; END IF;
  EXECUTE v_def;
END
$quality$;