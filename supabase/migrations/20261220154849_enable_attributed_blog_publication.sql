-- Blog publishing mode: no fixed source-count or content word-count gates; current rights and authorization preserved.
CREATE OR REPLACE FUNCTION private.pm_auto_research_gate(p_queue_id uuid, p_evidence jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
DECLARE q public.newsroom_ingestion_queue%ROWTYPE;
  s public.newsroom_news_sources%ROWTYPE; x jsonb; kind text; host text; domain text;
  original_domain text; published timestamptz; cleaned text; previous text;
  n integer; total integer:=0; shared integer; prior_count integer; token_count integer;
  domains text[]:=ARRAY[]::text[]; texts text[]:=ARRAY[]::text[];
BEGIN
  SELECT * INTO q FROM public.newsroom_ingestion_queue WHERE id=p_queue_id;
  IF NOT FOUND OR q.review_status IS DISTINCT FROM 'pending'
    OR q.research_status IS DISTINCT FROM 'candidate_ready'
    OR q.research_evidence IS DISTINCT FROM p_evidence
    OR q.source_published_at IS NULL OR q.source_published_at>now()
    OR p_evidence->'research_summary'->>'gate' IS DISTINCT FROM 'ready'
    OR jsonb_typeof(p_evidence->'sources') IS DISTINCT FROM 'array' THEN RETURN false; END IF;
  IF jsonb_array_length(p_evidence->'sources') NOT BETWEEN 1 AND 20 THEN RETURN false; END IF;
  SELECT * INTO s FROM public.newsroom_news_sources WHERE id=q.source_id;
  host:=private.pm_trusted_host(q.original_url);
  IF NOT FOUND OR s.enabled IS DISTINCT FROM true OR s.usage_permission IS DISTINCT FROM 'approved'
    OR s.source_type IS DISTINCT FROM 'rss' OR s.rights_status='revoked'
    OR host IS NULL OR host IS DISTINCT FROM private.pm_trusted_host(s.source_homepage) THEN RETURN false; END IF;
  original_domain:=private.pm_auto_publisher_domain(host);
  IF original_domain IS NULL THEN RETURN false; END IF;
  FOR x IN SELECT value FROM jsonb_array_elements(p_evidence->'sources') LOOP
    kind:=x->>'evidence_type';
    IF kind IS NULL OR kind NOT IN ('approved_rss_excerpt','authorized_article_text','authorized_primary_article_text') THEN RETURN false; END IF;
    SELECT * INTO s FROM public.newsroom_news_sources WHERE id::text=x->>'source_id';
    IF NOT FOUND OR s.enabled IS DISTINCT FROM true OR s.usage_permission IS DISTINCT FROM 'approved'
      OR s.source_type IS DISTINCT FROM 'rss' OR s.rights_status='revoked' THEN RETURN false; END IF;
    host:=private.pm_trusted_host(x->>'url');
    domain:=private.pm_auto_publisher_domain(host);
    IF host IS NULL OR host IS DISTINCT FROM private.pm_trusted_host(s.source_homepage)
      OR domain IS NULL OR domain=ANY(domains) THEN RETURN false; END IF;
    IF kind IN ('authorized_article_text','authorized_primary_article_text') AND (s.full_text_research_allowed IS DISTINCT FROM true
      OR coalesce(s.rights_status,'') NOT IN ('approved','partial') OR nullif(btrim(s.rights_reference),'') IS NULL) THEN RETURN false; END IF;
    IF coalesce(x->>'published_at','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}[T ]' THEN RETURN false; END IF;
    BEGIN
      published:=(x->>'published_at')::timestamptz;
    EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow OR invalid_text_representation THEN RETURN false;
    END;
    IF published>now() OR abs(extract(epoch from (published-q.source_published_at)))>259200 THEN RETURN false; END IF;
    cleaned:=private.pm_plain_text(coalesce(x->>'text',''));
    SELECT count(*) INTO n FROM regexp_matches(cleaned,'\S+','g');
    IF nullif(cleaned,'') IS NULL OR cleaned=ANY(texts) THEN RETURN false; END IF;
    IF s.id=q.source_id THEN
      IF regexp_replace(x->>'url','#.*$','') IS DISTINCT FROM regexp_replace(q.original_url,'#.*$','') THEN RETURN false; END IF;
      IF kind='approved_rss_excerpt' AND cleaned IS DISTINCT FROM private.pm_plain_text(q.source_excerpt) THEN RETURN false; END IF;
      IF kind='authorized_article_text' THEN RETURN false; END IF;
    ELSIF kind='authorized_primary_article_text' THEN RETURN false; END IF;
    SELECT count(DISTINCT token) INTO token_count FROM regexp_split_to_table(lower(cleaned),'[^[:alnum:]]+') token WHERE token<>'';
    FOREACH previous IN ARRAY texts LOOP
      SELECT count(DISTINCT token) INTO prior_count FROM regexp_split_to_table(lower(previous),'[^[:alnum:]]+') token WHERE token<>'';
      IF least(prior_count,token_count)>=8 THEN
        SELECT count(*) INTO shared FROM (SELECT token FROM regexp_split_to_table(lower(cleaned),'[^[:alnum:]]+') token WHERE token<>'' INTERSECT SELECT token FROM regexp_split_to_table(lower(previous),'[^[:alnum:]]+') token WHERE token<>'') overlap;
        IF shared::numeric/least(prior_count,token_count)>=0.82 THEN RETURN false; END IF;
      END IF;
    END LOOP;
    domains:=array_append(domains,domain);
    texts:=array_append(texts,cleaned);
    total:=total+n;
  END LOOP;
  RETURN cardinality(domains)>=1 AND total>0;
END $function$;

CREATE OR REPLACE FUNCTION private.pm_auto_research_draft_valid(p_headline text, p_body text, p_evidence jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
DECLARE body text:=btrim(coalesce(p_body,'')); headline text:=btrim(coalesce(p_headline,'')); n integer;
  paragraphs integer; unique_paragraphs integer; tokens text[]; x jsonb; source_norm text; source_numbers text:='';
  original_numbers text[]; number_text text; i integer;
BEGIN
  IF length(headline) NOT BETWEEN 1 AND 180 OR length(body) NOT BETWEEN 40 AND 12000
    OR (headline||' '||body) ~* '(<[^>]+>|https?://|independently verified by prime media|prime media (has )?(confirmed|verified)|we (have )?independently verified)'
    OR strpos(body,repeat(chr(96),3))>0
    OR body ~* '(^|\n)[[:space:]]*(sources|references|verification notes)[[:space:]]*:' THEN RETURN false; END IF;
  SELECT count(*) INTO n FROM regexp_matches(private.pm_plain_text(body),'\S+','g');
  IF n=0 OR body ~* '(lorem ipsum|\[citation needed\]|\[placeholder\])' THEN RETURN false; END IF;
  SELECT count(*),count(DISTINCT regexp_replace(lower(btrim(p)),'[[:space:]]+',' ','g')) INTO paragraphs,unique_paragraphs
  FROM regexp_split_to_table(replace(body,E'\r\n',E'\n'),E'\n[[:space:]]*\n') p WHERE length(btrim(p))>=40;
  IF paragraphs<>unique_paragraphs THEN RETURN false; END IF;
  IF jsonb_typeof(p_evidence->'sources') IS DISTINCT FROM 'array' THEN RETURN false; END IF;
  tokens:=regexp_split_to_array(btrim(regexp_replace(lower(body),'[^[:alnum:]]+',' ','g')),' +');
  FOR x IN SELECT value FROM jsonb_array_elements(p_evidence->'sources') LOOP
    source_norm:=' '||btrim(regexp_replace(lower(coalesce(x->>'text','')),'[^[:alnum:]]+',' ','g'))||' ';
    source_numbers:=source_numbers||' '||coalesce(x->>'title','')||' '||coalesce(x->>'text','')||' '||coalesce(x->>'published_at','');
    IF cardinality(tokens)>=16 THEN
      FOR i IN 1..cardinality(tokens)-15 LOOP
        IF strpos(source_norm,' '||array_to_string(tokens[i:i+15],' ')||' ')>0 THEN RETURN false; END IF;
      END LOOP;
    END IF;
  END LOOP;
  SELECT coalesce(array_agg(DISTINCT replace(m[1],',','')),ARRAY[]::text[]) INTO original_numbers
    FROM regexp_matches(source_numbers,'\m([0-9]+(?:[.,][0-9]+)*%?)','g') m;
  FOR number_text IN SELECT replace(m[1],',','') FROM regexp_matches(headline||' '||body,'\m([0-9]+(?:[.,][0-9]+)*%?)','g') m LOOP
    IF NOT number_text=ANY(original_numbers) THEN RETURN false; END IF;
  END LOOP;
  RETURN true;
END $function$;

CREATE OR REPLACE FUNCTION public.newsroom_save_researched_editorial_candidate(p_queue_id uuid, p_evidence jsonb, p_headline text, p_body text, p_notes text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  q public.newsroom_ingestion_queue%rowtype;
  v_id uuid;
  v_citations jsonb;
  v_source_count integer := 0;
  v_domain_count integer := 0;
  v_word_count integer := 0;
  v_primary jsonb;
  v_existing_mode text;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING errcode = '42501';
  END IF;

  SELECT * INTO q
  FROM public.newsroom_ingestion_queue
  WHERE id = p_queue_id
  FOR UPDATE;

  IF NOT FOUND
     OR q.review_status <> 'pending'
     OR q.published_article_id IS NOT NULL
     OR q.rewritten_draft IS NOT NULL
     OR q.research_status <> 'candidate_ready'
     OR q.research_evidence IS DISTINCT FROM p_evidence THEN
    RAISE EXCEPTION 'Research candidate changed or unavailable';
  END IF;

  IF q.source_id IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.newsroom_news_sources s
    WHERE s.id = q.source_id
      AND s.enabled IS TRUE
      AND s.usage_permission = 'approved'
  ) THEN
    RAISE EXCEPTION 'Original source is no longer approved and enabled';
  END IF;

  IF NOT private.pm_auto_research_gate(q.id,p_evidence) THEN
    RAISE EXCEPTION 'Automatic blog gate requires genuine currently authorized source evidence';
  END IF;

  IF NOT private.pm_auto_research_draft_valid(p_headline,p_body,p_evidence) THEN
    RAISE EXCEPTION 'Research draft failed originality, evidence-number or article completeness checks';
  END IF;

  -- A queue row lock serializes retries. If an earlier attempt already created
  -- the work record, return it and repair the continuation completion flag.
  SELECT id, editorial_source_mode INTO v_id, v_existing_mode
  FROM public.newsroom_editorial_work
  WHERE queue_id = q.id
  LIMIT 1;

  IF FOUND THEN
    IF v_existing_mode IS DISTINCT FROM 'research' THEN
      RAISE EXCEPTION 'A non-research editorial work item is already linked; it will not be reclassified automatically';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM public.newsroom_editorial_work w WHERE w.id=v_id AND w.editorial_status='editing' AND w.revision=1 AND w.headline=left(p_headline,180) AND w.body=p_body) THEN
      RAISE EXCEPTION 'Existing research work requires review; automatic continuation will not overwrite it';
    END IF;
    UPDATE public.newsroom_ingestion_queue
    SET research_editorial_done = true,
        rewritten_draft = left(p_headline,180) || E'\n\n' || p_body,
        editorial_auto_status = 'drafted',
        editorial_auto_prepared_at = now(),
        editorial_auto_next_attempt_at = NULL,
        editorial_auto_last_error = NULL,
        research_editorial_attempts = 0,
        research_editorial_due_at = NULL,
        research_editorial_error = NULL,
        updated_at = now()
    WHERE id = q.id;
    RETURN v_id;
  END IF;

  IF p_evidence->'research_summary'->>'gate' IS DISTINCT FROM 'ready'
     OR jsonb_typeof(p_evidence->'sources') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Invalid research evidence';
  END IF;

  -- Every source material item used as corroborating evidence must bind to a
  -- currently approved RSS publisher and match that publisher's configured host.
  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(p_evidence->'sources') x
    WHERE x->>'evidence_type' IN ('approved_rss_excerpt','authorized_article_text','authorized_primary_article_text')
      AND NOT EXISTS (
        SELECT 1
        FROM public.newsroom_news_sources s
        WHERE s.id::text = x->>'source_id'
                    AND s.enabled IS TRUE
          AND s.usage_permission = 'approved'
          AND s.source_type = 'rss'
          AND x->>'url' LIKE 'https://%'
          AND nullif(private.pm_plain_text(coalesce(x->>'text','')),'') IS NOT NULL
          AND regexp_replace(lower(split_part(s.source_homepage,'/',3)), '^www\.', '') =
              regexp_replace(lower(split_part(x->>'url','/',3)), '^www\.', '')
          AND (
            x->>'evidence_type' NOT IN ('authorized_article_text','authorized_primary_article_text')
            OR s.full_text_research_allowed IS TRUE
          )
      )
  ) THEN
    RAISE EXCEPTION 'Research evidence contains a source that is no longer authorized or whose hostname does not match';
  END IF;

  SELECT
    count(DISTINCT s.id),
    count(DISTINCT regexp_replace(lower(split_part(s.source_homepage,'/',3)), '^www\.', '')),
    coalesce(sum(cardinality(regexp_split_to_array(private.pm_plain_text(x->>'text'), '\s+'))), 0),
    jsonb_agg(jsonb_build_object(
      'publisher', s.name,
      'url', x->>'url',
      'evidence_type', x->>'evidence_type',
      'source_id', s.id::text
    ))
  INTO v_source_count, v_domain_count, v_word_count, v_citations
  FROM jsonb_array_elements(p_evidence->'sources') x
  JOIN public.newsroom_news_sources s
    ON s.id::text = x->>'source_id'
  WHERE x->>'evidence_type' IN ('approved_rss_excerpt','authorized_article_text','authorized_primary_article_text')
    AND x->>'url' LIKE 'https://%'
    AND nullif(private.pm_plain_text(coalesce(x->>'text','')),'') IS NOT NULL
        AND s.enabled IS TRUE
    AND s.usage_permission = 'approved'
    AND s.source_type = 'rss'
    AND regexp_replace(lower(split_part(s.source_homepage,'/',3)), '^www\.', '') =
        regexp_replace(lower(split_part(x->>'url','/',3)), '^www\.', '')
    AND (
      x->>'evidence_type' NOT IN ('authorized_article_text','authorized_primary_article_text')
      OR s.full_text_research_allowed IS TRUE
    )
    AND length(private.pm_plain_text(coalesce(x->>'text',''))) > 0;

  IF v_source_count < 1 OR v_domain_count < 1 OR v_word_count < 1 THEN
    RAISE EXCEPTION 'Blog publishing requires approved source evidence (found %, %, %)',
      v_source_count, v_domain_count, v_word_count;
  END IF;

  -- The original publisher article is retained as a primary reference only when
  -- its source record still grants full-text research permission. It does not
  -- count toward the two independent corroborating publishers.
  v_primary := p_evidence->'primary_source';
  IF v_primary IS NOT NULL AND v_primary <> 'null'::jsonb THEN
    IF v_primary->>'evidence_type' IS DISTINCT FROM 'authorized_primary_article_text'
       OR v_primary->>'source_id' IS DISTINCT FROM q.source_id::text
       OR v_primary->>'url' NOT LIKE 'https://%'
       OR regexp_replace(v_primary->>'url', '#.*$', '') IS DISTINCT FROM regexp_replace(q.original_url, '#.*$', '')
       OR NOT EXISTS (
         SELECT 1
         FROM public.newsroom_news_sources s
         WHERE s.id = q.source_id
           AND s.enabled IS TRUE
           AND s.usage_permission = 'approved'
           AND s.full_text_research_allowed IS TRUE
           AND s.source_homepage IS NOT NULL
           AND regexp_replace(lower(split_part(s.source_homepage,'/',3)), '^www\.', '') =
               regexp_replace(lower(split_part(q.original_url,'/',3)), '^www\.', '')
       ) THEN
      RAISE EXCEPTION 'Primary publisher research permission changed';
    END IF;

    v_citations := coalesce(v_citations, '[]'::jsonb) || jsonb_build_array(
      jsonb_build_object(
        'publisher', v_primary->>'publisher',
        'url', v_primary->>'url',
        'evidence_type', 'authorized_primary_article_text',
        'source_id', q.source_id::text
      )
    );
  END IF;

  IF nullif(btrim(coalesce(p_headline,'')),'') IS NULL OR nullif(private.pm_plain_text(p_body),'') IS NULL THEN
    RAISE EXCEPTION 'Draft incomplete';
  END IF;

  INSERT INTO public.newsroom_editorial_work(
    queue_id, headline, body, summary, category, seo_title, seo_description, slug,
    verification_notes, source_citations, editorial_source_mode,
    facts_checked, rights_checked, attribution_checked, image_checked, editorial_status
  )
  VALUES(
    q.id,
    left(p_headline,180),
    p_body,
    left(p_body,500),
    'World',
    left(p_headline,100),
    left(p_body,200),
    'story-' || q.id::text,
    'Unverified research-based draft. Check all claims and assign correct category. ' || coalesce(p_notes,''),
    coalesce(v_citations,'[]'::jsonb),
    'research',
    false, false, false, false, 'editing'
  )
  RETURNING id INTO v_id;

  UPDATE public.newsroom_ingestion_queue
  SET research_editorial_done = true,
      rewritten_draft = left(p_headline,180) || E'\n\n' || p_body,
      editorial_auto_status = 'drafted',
      editorial_auto_prepared_at = now(),
      editorial_auto_next_attempt_at = NULL,
      editorial_auto_last_error = NULL,
      research_editorial_attempts = 0,
      research_editorial_error = NULL,
      research_editorial_due_at = NULL,
      updated_at = now()
  WHERE id = q.id;

  RETURN v_id;
END;
$function$;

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
   ELSIF settings.require_featured_image IS TRUE THEN RETURN NULL;
   END IF;
 ELSIF settings.require_featured_image IS DISTINCT FROM false THEN RETURN NULL; END IF;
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
 
 IF p IS NULL THEN RETURN false; END IF;
 IF p->>'image' IS NULL THEN m:=NULL; END IF;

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
 FOR candidate IN SELECT q.id FROM public.newsroom_ingestion_queue q LEFT JOIN private.pm_trusted_publication_retry r ON r.queue_id=q.id WHERE q.review_status='pending' AND q.published_article_id IS NULL AND q.editorial_auto_status='drafted' AND q.rewritten_draft IS NOT NULL AND q.research_status='candidate_ready' AND q.research_editorial_done IS TRUE AND EXISTS (SELECT 1 FROM public.newsroom_editorial_work w WHERE w.queue_id=q.id AND w.editorial_source_mode='research' AND w.editorial_status='editing' AND w.revision=1) AND (q.selected_media_id IS NOT NULL OR NOT coalesce((SELECT require_featured_image FROM public.newsroom_automation_settings WHERE id=1),false)) AND (r.next_attempt_at IS NULL OR r.next_attempt_at<=now()) ORDER BY q.fetched_at,q.id LIMIT greatest(1,least(5,coalesce(p_limit,1))) FOR UPDATE OF q SKIP LOCKED LOOP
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

CREATE OR REPLACE FUNCTION public.newsroom_block_direct_publication()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
    v_workflow_status text;
    v_scheduled_at timestamptz;
    v_readiness jsonb;
    v_imported boolean := false;
    v_word_count integer := 0;
    v_plain_body text; v_trusted_automation boolean := false;
BEGIN

    -- =============================================
    -- 1. PRESERVE DIRECT-EDIT PROTECTION
    -- =============================================

    IF current_user = 'authenticated' THEN

        IF TG_OP = 'INSERT' THEN

            IF NEW.status IS DISTINCT FROM 'draft'
               OR NEW.published_at IS NOT NULL
            THEN
                RAISE EXCEPTION
                    'Save a draft first; use editorial approval to publish'
                    USING ERRCODE = '42501';
            END IF;

        ELSE

            IF NEW.status IS DISTINCT FROM OLD.status
               OR NEW.published_at IS DISTINCT FROM OLD.published_at
            THEN
                RAISE EXCEPTION
                    'Use the Editorial Review workflow to change publication status'
                    USING ERRCODE = '42501';
            END IF;

        END IF;

    END IF;


    -- =============================================
    -- 2. CHECK WHETHER PUBLICATION IS STARTING
    -- =============================================

    IF NEW.status = 'published'
       AND (
           TG_OP = 'INSERT'
           OR (
               TG_OP = 'UPDATE'
               AND OLD.status IS DISTINCT FROM 'published'
           )
       )
    THEN

        -- A new article must first exist as a draft.
        IF TG_OP = 'INSERT' THEN
            RAISE EXCEPTION
                'Articles must be saved and approved before publication'
                USING ERRCODE = '42501';
        END IF;

        -- =========================================
        -- 3. VERIFY APPROVED EDITORIAL WORKFLOW
        -- =========================================

        SELECT
            w.status,
            w.scheduled_at
        INTO
            v_workflow_status,
            v_scheduled_at
        FROM public.article_editorial_workflow w
        WHERE w.article_id = NEW.id::text;

        IF v_workflow_status IS NULL
           OR v_workflow_status NOT IN (
               'approved',
               'scheduled'
           )
        THEN
            RAISE EXCEPTION
                'Editorial approval is required before publication'
                USING ERRCODE = '42501';
        END IF;

        IF v_workflow_status = 'scheduled'
           AND (
               v_scheduled_at IS NULL
               OR v_scheduled_at > now()
           )
        THEN
            RAISE EXCEPTION
                'The scheduled publication time has not arrived'
                USING ERRCODE = '42501';
        END IF;


        -- =========================================
        -- 4. CHECK ARTICLE CONTENT
        -- =========================================

        IF length(
            btrim(COALESCE(NEW.title, ''))
        ) < 1
        THEN
            RAISE EXCEPTION
                'Publication blocked: article headline is incomplete'
                USING ERRCODE = '23514';
        END IF;

        IF NULLIF(
            btrim(COALESCE(NEW.category, '')),
            ''
        ) IS NULL
        THEN
            RAISE EXCEPTION
                'Publication blocked: article category is missing'
                USING ERRCODE = '23514';
        END IF;

        IF length(
            btrim(COALESCE(
                NEW.summary,
                NEW.excerpt,
                ''
            ))
        ) < 1
        THEN
            RAISE EXCEPTION
                'Publication blocked: article summary is incomplete'
                USING ERRCODE = '23514';
        END IF;

        -- Strip HTML tags before counting words.
        v_plain_body := private.pm_plain_text(COALESCE(NEW.body, ''));

        SELECT count(*)::integer
        INTO v_word_count
        FROM regexp_matches(
            v_plain_body,
            '\S+',
            'g'
        );

        

    IF v_workflow_status = 'scheduled'
       AND v_scheduled_at IS NOT NULL
       AND v_scheduled_at <= now()
    THEN

        SELECT EXISTS (
            SELECT 1
            FROM public.newsroom_system_publication_approvals sa
            JOIN public.article_editorial_workflow w
                ON w.article_id = sa.article_id
            WHERE sa.article_id = NEW.id::text
              AND sa.policy_version = 'trusted-source-attribution-v1'
              AND sa.revoked_at IS NULL
              AND w.status = 'scheduled'
              AND w.reviewed_by IS NULL
              AND w.reviewed_at IS NULL
              AND w.approved_content_hash = sa.content_hash
              AND sa.content_hash =
                  public.newsroom_article_content_hash(NEW)
              AND private.pm_trusted_approval_current(
                  NEW,
                  sa.evidence,
                  sa.source_queue_id
              )
        ) INTO v_trusted_automation;

    END IF;

    -- Trusted-source briefs retain content integrity checks,
    -- including the same 300-word minimum.
    IF v_word_count < 1 THEN

            RAISE EXCEPTION
                'Publication blocked: article body is empty (currently % words)',
                v_word_count
                USING ERRCODE = '23514';
        END IF;


        -- =========================================
        -- 5. CHECK IMPORTED ARTICLE EVIDENCE
        -- =========================================

        SELECT EXISTS (
            SELECT 1
            FROM public.newsroom_ingestion_queue q
            WHERE q.published_article_id = NEW.id
        )
        INTO v_imported;

        IF v_imported AND NOT v_trusted_automation THEN

            SELECT
                public.newsroom_assess_article_readiness(
                    NEW.id
                )
            INTO v_readiness;

            IF COALESCE(
                (v_readiness ->> 'ready')::boolean,
                false
            ) IS DISTINCT FROM true
            THEN
                RAISE EXCEPTION
                    'Publication blocked: imported article has incomplete editorial verification. %',
                    COALESCE(
                        v_readiness ->> 'reason',
                        'Review the editorial readiness report.'
                    )
                    USING ERRCODE = '23514';
            END IF;

            IF v_readiness ->> 'editorial_status'
               IS DISTINCT FROM 'ready_for_publication'
            THEN
                RAISE EXCEPTION
                    'Publication blocked: imported article is not marked ready for publication'
                    USING ERRCODE = '23514';
            END IF;

        END IF;


        -- =========================================
        -- 6. VALIDATE PUBLICATION TIMESTAMP
        -- =========================================

        IF NEW.published_at IS NULL THEN
            RAISE EXCEPTION
                'Publication requires a publication timestamp'
                USING ERRCODE = '23514';
        END IF;

    END IF;

    RETURN NEW;

END;
$function$;

CREATE OR REPLACE FUNCTION private.pm_validate_published_body_revision()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE n integer;
BEGIN
 n:=regexp_count(private.pm_plain_text(coalesce(new.body,'')), '\S+');
 IF n<1 THEN
 RAISE EXCEPTION 'Revision blocked. Body is empty (currently % words).',n USING ERRCODE='23514';
 END IF;
 IF (SELECT require_featured_image IS TRUE FROM public.newsroom_automation_settings WHERE id=1) AND coalesce(new.hero_image,'') !~ '^https://[^[:space:]]+$' THEN
 RAISE EXCEPTION 'Revision blocked. A valid HTTPS featured image is required.' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.newsroom_require_featured_image_before_publish()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF NEW.status = 'published'
     AND (coalesce((SELECT require_featured_image FROM public.newsroom_automation_settings WHERE id=1),false) OR nullif(btrim(NEW.hero_image),'') IS NOT NULL)
     AND (
       NEW.hero_image IS NULL
       OR length(btrim(NEW.hero_image)) = 0
       OR NEW.hero_image NOT LIKE 'https://%'
     ) THEN
    RAISE EXCEPTION
      'A valid HTTPS featured image is required before publication.'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.newsroom_editorial_manage(p_article_id text, p_action text, p_note text DEFAULT NULL::text, p_schedule_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_article_status text;
  v_workflow_status text;
  v_scheduled_at timestamptz;
  v_author_id uuid;
  v_body_word_count integer;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Sign in before changing editorial status' USING ERRCODE = '42501';
  END IF;
  IF p_article_id IS NULL OR btrim(p_article_id) = '' THEN
    RAISE EXCEPTION 'An article ID is required';
  END IF;
  IF length(coalesce(p_note, '')) > 3000 THEN
    RAISE EXCEPTION 'Editorial notes must be 3,000 characters or fewer';
  END IF;
  IF p_action NOT IN ('submit','approve','changes','schedule','publish','cancel')
     OR p_action IS NULL THEN
    RAISE EXCEPTION 'Unsupported editorial action: %', p_action;
  END IF;

  -- Permission is checked before any article changes.
  IF p_action = 'submit' THEN
    IF NOT (public.newsroom_has_permission('create_articles')
            OR public.newsroom_has_permission('review_articles')) THEN
      RAISE EXCEPTION 'You do not have permission to submit articles'
        USING ERRCODE = '42501';
    END IF;
  ELSIF p_action = 'approve' THEN
    IF NOT public.newsroom_has_permission('approve_articles') THEN
      RAISE EXCEPTION 'Approval permission required' USING ERRCODE = '42501';
    END IF;
  ELSIF p_action IN ('changes','cancel') THEN
    IF NOT public.newsroom_has_permission('review_articles') THEN
      RAISE EXCEPTION 'Review permission required' USING ERRCODE = '42501';
    END IF;
  ELSIF p_action = 'schedule' THEN
    IF NOT public.newsroom_has_permission('schedule_articles') THEN
      RAISE EXCEPTION 'Scheduling permission required' USING ERRCODE = '42501';
    END IF;
  ELSIF p_action = 'publish' THEN
    IF NOT public.newsroom_has_permission('publish_articles') THEN
      RAISE EXCEPTION 'Publishing permission required' USING ERRCODE = '42501';
    END IF;
  END IF;

  SELECT a.status::text, a.author_id
  INTO v_article_status, v_author_id
  FROM public.articles a
  WHERE a.id::text = p_article_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Article not found';
  END IF;

  -- Writer submission is limited to their own article; reviewers may submit any.
  IF p_action = 'submit'
     AND NOT public.newsroom_has_permission('review_articles')
     AND v_author_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'You can only submit your own draft'
      USING ERRCODE = '42501';
  END IF;

  SELECT w.status, w.scheduled_at INTO v_workflow_status, v_scheduled_at
  FROM public.article_editorial_workflow w
  WHERE w.article_id = p_article_id
  FOR UPDATE;
  v_workflow_status := coalesce(v_workflow_status,
    CASE WHEN v_article_status = 'published' THEN 'published' ELSE 'draft' END);

  -- Match the final production publication guard before approving or scheduling.
  IF p_action IN ('approve','schedule','publish') THEN
    SELECT regexp_count(private.pm_plain_text(coalesce(a.body,'')), '\S+')
      INTO v_body_word_count
      FROM public.articles a WHERE a.id::text = p_article_id;
    IF v_body_word_count < 1 THEN
      RAISE EXCEPTION 'Editorial action blocked: article body is empty (currently % words)', v_body_word_count
        USING ERRCODE = '23514';
    END IF;
  END IF;

  IF p_action = 'submit' THEN
    IF v_article_status <> 'draft'
       OR v_workflow_status NOT IN ('draft', 'changes_requested') THEN
      RAISE EXCEPTION 'Only draft articles may be submitted for review';
    END IF;
    INSERT INTO public.article_editorial_workflow
      (article_id, status, submitted_at, review_note, scheduled_at)
    VALUES (p_article_id, 'pending_review', now(), nullif(btrim(p_note), ''), NULL)
    ON CONFLICT (article_id) DO UPDATE
       SET status = excluded.status,
           submitted_at = excluded.submitted_at,
           review_note = excluded.review_note,
           scheduled_at = NULL,
           reviewed_by = NULL,
           reviewed_at = NULL,
           updated_at = now();

  ELSIF p_action = 'approve' THEN
    IF v_article_status <> 'draft' OR v_workflow_status <> 'pending_review' THEN
      RAISE EXCEPTION 'Only an article pending review can be approved';
    END IF;
    UPDATE public.article_editorial_workflow
       SET status = 'approved', reviewed_by = auth.uid(), reviewed_at = now(),
           review_note = nullif(btrim(p_note), ''), scheduled_at = NULL,
           updated_at = now()
     WHERE article_id = p_article_id;

  ELSIF p_action = 'changes' THEN
    IF v_article_status <> 'draft'
       OR v_workflow_status NOT IN ('pending_review','approved','scheduled') THEN
      RAISE EXCEPTION 'Article is not in a reviewable state';
    END IF;
    UPDATE public.article_editorial_workflow
       SET status = 'changes_requested', reviewed_by = auth.uid(),
           reviewed_at = now(), review_note = nullif(btrim(p_note), ''),
           scheduled_at = NULL, updated_at = now()
     WHERE article_id = p_article_id;

  ELSIF p_action = 'schedule' THEN
    IF v_article_status <> 'draft' OR v_workflow_status <> 'approved' THEN
      RAISE EXCEPTION 'Approve the draft before scheduling';
    END IF;
    IF p_schedule_at IS NULL OR p_schedule_at <= now() THEN
      RAISE EXCEPTION 'Choose a publication date and time in the future';
    END IF;
    UPDATE public.article_editorial_workflow
       SET status = 'scheduled', scheduled_at = p_schedule_at, updated_at = now()
     WHERE article_id = p_article_id;

  ELSIF p_action = 'publish' THEN
    IF v_article_status='draft' AND v_workflow_status IN ('draft','changes_requested','pending_review')
       AND public.newsroom_has_permission('approve_articles')
       AND NOT EXISTS(SELECT 1 FROM public.newsroom_ingestion_queue q WHERE q.published_article_id::text=p_article_id) THEN
      INSERT INTO public.article_editorial_workflow(article_id,status,reviewed_by,reviewed_at,review_note,scheduled_at,updated_at)
      VALUES(p_article_id,'approved',auth.uid(),now(),nullif(btrim(p_note),''),NULL,now())
      ON CONFLICT(article_id) DO UPDATE SET status='approved',reviewed_by=excluded.reviewed_by,reviewed_at=excluded.reviewed_at,review_note=excluded.review_note,scheduled_at=NULL,updated_at=now();
      v_workflow_status:='approved';
    END IF;
    IF v_article_status <> 'draft'
       OR v_workflow_status NOT IN ('approved','scheduled') THEN
      RAISE EXCEPTION 'Only approved or due scheduled drafts can be published';
    END IF;
    IF v_workflow_status = 'scheduled' AND v_scheduled_at > now() THEN
      RAISE EXCEPTION 'The scheduled publication time has not arrived yet';
    END IF;
    UPDATE public.articles
       SET status = 'published', published_at = now()
     WHERE id::text = p_article_id;
    UPDATE public.article_editorial_workflow
       SET status = 'published', scheduled_at = NULL, updated_at = now()
     WHERE article_id = p_article_id;

  ELSIF p_action = 'cancel' THEN
    IF v_article_status <> 'draft' OR v_workflow_status = 'published' THEN
      RAISE EXCEPTION 'Published articles cannot be returned to the review queue this way';
    END IF;
    INSERT INTO public.article_editorial_workflow
      (article_id, status, review_note, scheduled_at)
    VALUES (p_article_id, 'draft', NULL, NULL)
    ON CONFLICT (article_id) DO UPDATE
       SET status = 'draft', scheduled_at = NULL, review_note = NULL,
           submitted_at = NULL, reviewed_at = NULL, reviewed_by = NULL,
           updated_at = now();
  END IF;

  RETURN jsonb_build_object('ok', true, 'article_id', p_article_id, 'action', p_action);
END;
$function$;

CREATE OR REPLACE FUNCTION public.newsroom_check_editorial_readiness(p_work_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_work public.newsroom_editorial_work%ROWTYPE;

    v_source_url text;

    v_issues jsonb := '[]'::jsonb;

    v_word_count integer := 0;

    v_ready boolean := false;

BEGIN

    -- 1. Retrieve existing editorial work.

    SELECT *
    INTO v_work
    FROM public.newsroom_editorial_work
    WHERE id = p_work_id;

    IF NOT FOUND THEN
        RETURN jsonb_build_object(
            'ok', false,
            'ready', false,
            'work_id', p_work_id,
            'error', 'Editorial work not found'
        );
    END IF;


    -- 2. Check the source record.

    IF v_work.queue_id IS NOT NULL THEN

        SELECT q.original_url
        INTO v_source_url
        FROM public.newsroom_ingestion_queue q
        WHERE q.id = v_work.queue_id;

    END IF;

    IF v_work.queue_id IS NULL
       OR NULLIF(btrim(COALESCE(v_source_url, '')), '')
          IS NULL
    THEN

        v_issues := v_issues || jsonb_build_array(
            jsonb_build_object(
                'field', 'source',
                'severity', 'blocking',
                'message',
                'A valid linked original source is required.'
            )
        );

    END IF;


    -- 3. Headline quality.

    IF length(btrim(COALESCE(v_work.headline, ''))) < 1
       OR length(btrim(COALESCE(v_work.headline, ''))) > 180
    THEN

        v_issues := v_issues || jsonb_build_array(
            jsonb_build_object(
                'field', 'headline',
                'severity', 'blocking',
                'message',
                'Headline must contain 1 to 180 characters.'
            )
        );

    END IF;


    -- 4. Article body completeness.

    SELECT count(*)
    INTO v_word_count
    FROM regexp_matches(
        private.pm_plain_text(COALESCE(v_work.body, '')),
        '\S+',
        'g'
    );

    IF v_word_count < 1 THEN

        v_issues := v_issues || jsonb_build_array(
            jsonb_build_object(
                'field', 'body',
                'severity', 'blocking',
                'message',
                'Write nonempty original article content.',
                'current_words', v_word_count
            )
        );

    END IF;


    -- 5. Summary.

    IF length(btrim(COALESCE(v_work.summary, ''))) < 1
    THEN

        v_issues := v_issues || jsonb_build_array(
            jsonb_build_object(
                'field', 'summary',
                'severity', 'blocking',
                'message',
                'Provide a meaningful article summary.'
            )
        );

    END IF;


    -- 6. Category.

    IF NULLIF(
        btrim(COALESCE(v_work.category, '')),
        ''
    ) IS NULL
    THEN

        v_issues := v_issues || jsonb_build_array(
            jsonb_build_object(
                'field', 'category',
                'severity', 'blocking',
                'message',
                'Select an appropriate news category.'
            )
        );

    END IF;


    -- 7. SEO title.

    IF length(
        btrim(COALESCE(v_work.seo_title, ''))
    ) < 1
    THEN

        v_issues := v_issues || jsonb_build_array(
            jsonb_build_object(
                'field', 'seo_title',
                'severity', 'blocking',
                'message',
                'Provide a descriptive SEO title.'
            )
        );

    END IF;


    -- 8. SEO description.

    IF length(
        btrim(COALESCE(v_work.seo_description, ''))
    ) < 1
    THEN

        v_issues := v_issues || jsonb_build_array(
            jsonb_build_object(
                'field', 'seo_description',
                'severity', 'blocking',
                'message',
                'Provide an SEO description.'
            )
        );

    END IF;


    -- 9. URL slug.

    IF NULLIF(
        btrim(COALESCE(v_work.slug, '')),
        ''
    ) IS NULL
    THEN

        v_issues := v_issues || jsonb_build_array(
            jsonb_build_object(
                'field', 'slug',
                'severity', 'blocking',
                'message',
                'An article URL slug is required.'
            )
        );

    END IF;


    -- 10. Original source citations.

    IF v_work.source_citations IS NULL
       OR v_work.source_citations = '[]'::jsonb
       OR v_work.source_citations = '{}'::jsonb
       OR v_work.source_citations = 'null'::jsonb
    THEN

        v_issues := v_issues || jsonb_build_array(
            jsonb_build_object(
                'field', 'source_citations',
                'severity', 'blocking',
                'message',
                'At least one documented source citation is required.'
            )
        );

    END IF;


    -- 11. Editorial verification notes.

    IF NULLIF(
        btrim(COALESCE(v_work.verification_notes, '')),
        ''
    ) IS NULL
    THEN

        v_issues := v_issues || jsonb_build_array(
            jsonb_build_object(
                'field', 'verification_notes',
                'severity', 'blocking',
                'message',
                'Record how the reported facts were verified.'
            )
        );

    END IF;


    -- 12. Required verification confirmations.

    IF v_work.facts_checked IS DISTINCT FROM true
    THEN

        v_issues := v_issues || jsonb_build_array(
            jsonb_build_object(
                'field', 'facts_checked',
                'severity', 'blocking',
                'message',
                'Fact verification must be completed.'
            )
        );

    END IF;


    IF v_work.rights_checked IS DISTINCT FROM true
    THEN

        v_issues := v_issues || jsonb_build_array(
            jsonb_build_object(
                'field', 'rights_checked',
                'severity', 'blocking',
                'message',
                'Content usage rights must be checked.'
            )
        );

    END IF;


    IF v_work.attribution_checked IS DISTINCT FROM true
    THEN

        v_issues := v_issues || jsonb_build_array(
            jsonb_build_object(
                'field', 'attribution_checked',
                'severity', 'blocking',
                'message',
                'Source attribution must be verified.'
            )
        );

    END IF;


    IF nullif(btrim(v_work.featured_image_url),'') IS NOT NULL AND v_work.image_checked IS DISTINCT FROM true
    THEN

        v_issues := v_issues || jsonb_build_array(
            jsonb_build_object(
                'field', 'image_checked',
                'severity', 'blocking',
                'message',
                'Image usage must be reviewed.'
            )
        );

    END IF;


    -- 13. Featured image documentation.
    -- Text-only articles can be valid.
    -- An image requires its own rights metadata.

    IF NULLIF(
        btrim(COALESCE(v_work.featured_image_url, '')),
        ''
    ) IS NOT NULL
    THEN

        IF NULLIF(
            btrim(COALESCE(v_work.featured_image_alt, '')),
            ''
        ) IS NULL
        THEN

            v_issues := v_issues || jsonb_build_array(
                jsonb_build_object(
                    'field', 'featured_image_alt',
                    'severity', 'blocking',
                    'message',
                    'Featured image needs alternative text.'
                )
            );

        END IF;


        IF v_work.featured_image_credit_required AND NULLIF(
            btrim(COALESCE(v_work.featured_image_credit, '')),
            ''
        ) IS NULL
        THEN

            v_issues := v_issues || jsonb_build_array(
                jsonb_build_object(
                    'field', 'featured_image_credit',
                    'severity', 'blocking',
                    'message',
                    'Featured image requires source or creator credit.'
                )
            );

        END IF;


        IF NULLIF(
            btrim(COALESCE(v_work.featured_image_license, '')),
            ''
        ) IS NULL
        THEN

            v_issues := v_issues || jsonb_build_array(
                jsonb_build_object(
                    'field', 'featured_image_license',
                    'severity', 'blocking',
                    'message',
                    'Document the featured image usage license.'
                )
            );

        END IF;

    END IF;


    -- 14. Final readiness result.

    

    -- PM_REQUIRED_FEATURED_IMAGE

    IF coalesce((SELECT require_featured_image FROM public.newsroom_automation_settings WHERE id=1),false) AND COALESCE(
        btrim(v_work.featured_image_url), ''
    ) NOT LIKE 'https://%' THEN

        v_issues := v_issues || jsonb_build_array(
            jsonb_build_object(
                'field', 'featured_image_url',
                'severity', 'blocking',
                'message',
                'A verified HTTPS featured photograph is required.'
            )
        );

    END IF;

    v_ready := jsonb_array_length(v_issues) = 0;

            

    RETURN jsonb_build_object(
        'ok', true,
        'work_id', p_work_id,
        'ready', v_ready,
        'word_count', v_word_count,
        'blocking_issue_count',
        jsonb_array_length(v_issues),
        'issues', v_issues,
        'editorial_status', v_work.editorial_status,
        'checked_at', now()
    );

END;
$function$;

CREATE OR REPLACE FUNCTION public.newsroom_save_ai_editorial_draft(p_queue_id uuid, p_headline text, p_body text, p_summary text, p_category text, p_seo_title text, p_seo_description text, p_slug text, p_verification_notes text, p_source_citations jsonb, p_draft_text text, p_review_notes text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_queue public.newsroom_ingestion_queue%rowtype;
  v_source public.newsroom_news_sources%rowtype;
  v_work_id uuid;
  v_headline text := left(coalesce(nullif(btrim(p_headline), ''), 'Untitled newsroom draft'), 300);
  v_body text := coalesce(p_body, '');
  v_summary text := left(coalesce(p_summary, ''), 2000);
  v_seo_title text := left(coalesce(nullif(btrim(p_seo_title), ''), v_headline), 100);
  v_seo_description text := left(coalesce(nullif(btrim(p_seo_description), ''), v_summary), 200);
  v_slug text := left(coalesce(nullif(btrim(p_slug), ''), 'story-' || left(replace(p_queue_id::text, '-', ''), 12)), 180);
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Service role required to save automated editorial drafts'
      using errcode = '42501';
  end if;

  if p_queue_id is null or nullif(btrim(coalesce(p_draft_text,'')),'') IS NULL
     OR nullif(private.pm_plain_text(coalesce(p_body,'')),'') IS NULL then
    raise exception 'A queue ID and a substantive draft are required.';
  end if;
  if jsonb_typeof(coalesce(p_source_citations, '[]'::jsonb)) <> 'array' then
    raise exception 'Source citations must be a JSON array.';
  end if;

  select * into v_queue
  from public.newsroom_ingestion_queue
  where id = p_queue_id
  for update;

  if not found then raise exception 'Incoming newsroom item was not found.'; end if;
  if v_queue.review_status <> 'pending' or v_queue.rewritten_draft is not null then
    raise exception 'Queue item is no longer eligible for a new draft.';
  end if;
  if v_queue.source_id is null then raise exception 'The queue item has no approved source.'; end if;

  select * into v_source
  from public.newsroom_news_sources
  where id = v_queue.source_id
  for share;

  if not found or v_source.enabled is distinct from true
     or v_source.usage_permission is distinct from 'approved' then
    raise exception 'The source is not currently enabled and approved for editorial processing.';
  end if;
  if v_queue.full_text_permission is distinct from 'approved'
     or length(btrim(coalesce(v_queue.source_full_text, ''))) < 600 then
    raise exception 'Explicit full-text permission and at least 600 characters of source text are required.';
  end if;

  if exists (
    select 1 from public.newsroom_editorial_work
    where queue_id = p_queue_id
  ) then
    raise exception 'An editorial work record already exists for this queue item.';
  end if;

  insert into public.newsroom_editorial_work (
    queue_id, headline, body, summary, category, seo_title, seo_description, slug,
    verification_notes, source_citations,
    facts_checked, rights_checked, attribution_checked, image_checked,
    editorial_status, revision
  ) values (
    p_queue_id, v_headline, v_body, v_summary,
    coalesce(nullif(btrim(p_category), ''), 'World'),
    v_seo_title, v_seo_description, v_slug,
    left(coalesce(nullif(btrim(p_verification_notes), ''), 'AI-generated draft. Independent verification is outstanding.'), 10000),
    coalesce(p_source_citations, '[]'::jsonb),
    false, false, false, false,
    'editing', 1
  )
  returning id into v_work_id;

  update public.newsroom_ingestion_queue
  set rewritten_draft = p_draft_text,
      review_notes = p_review_notes,
      updated_at = now()
  where id = p_queue_id
    and review_status = 'pending'
    and rewritten_draft is null;

  if not found then
    raise exception 'Queue item changed while the draft was being saved; transaction rolled back.';
  end if;

  return jsonb_build_object(
    'ok', true,
    'queue_id', p_queue_id,
    'editorial_work_id', v_work_id,
    'editorial_status', 'editing',
    'verified', false,
    'message', 'Private AI draft and editable editorial work record saved atomically. Verification and approval remain outstanding.'
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.newsroom_authorize_automated_publication(p_article_id text, p_queue_id uuid, p_policy_version text, p_evidence jsonb, p_schedule_at timestamp with time zone DEFAULT now())
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_settings public.newsroom_automation_settings%rowtype;
  v_queue public.newsroom_ingestion_queue%rowtype;
  v_source public.newsroom_news_sources%rowtype;
  v_work public.newsroom_editorial_work%rowtype;
  v_article public.articles%rowtype;
  v_workflow public.article_editorial_workflow%rowtype;
  v_hash text;
  v_approval_id uuid;
  v_source_count integer;
  v_is_researched boolean := false;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Service role required for system publication authorisation'
      using errcode = '42501';
  end if;
  if p_article_id is null or btrim(p_article_id) = '' or p_queue_id is null then
    raise exception 'Article ID and source queue ID are required.';
  end if;
  if p_schedule_at is null or p_schedule_at < now() - interval '5 minutes' then
    raise exception 'Publication schedule must be current or in the future.';
  end if;
  if jsonb_typeof(p_evidence) is distinct from 'object'
     or nullif(btrim(p_evidence->>'verifier'), '') is null
     or nullif(btrim(p_evidence->>'method'), '') is null
     or jsonb_typeof(p_evidence->'source_urls') is distinct from 'array' then
    raise exception 'Structured verification evidence is incomplete.';
  end if;
  select count(distinct u.value)::integer into v_source_count
  from jsonb_array_elements_text(p_evidence->'source_urls') u(value);
  if v_source_count < 1
     or p_evidence->>'facts_checked' is distinct from 'true'
     or p_evidence->>'rights_checked' is distinct from 'true'
     or p_evidence->>'attribution_checked' is distinct from 'true'
     then
    raise exception 'At least one documented source and all verification confirmations are required.';
  end if;
  if exists (
    select 1 from jsonb_array_elements_text(p_evidence->'source_urls') u(value)
    where u.value !~ '^https://[^[:space:]]+$'
  ) then
    raise exception 'Every evidence source URL must use HTTPS.';
  end if;

  select * into v_settings
  from public.newsroom_automation_settings
  where id = 1
  for share;
  if not found or v_settings.publishing_mode <> 'automatic'
     or v_settings.approval_mode <> 'automatic'
     
     or v_settings.editorial_auto_enabled is distinct from true then
    raise exception 'Fully Automated publishing is not enabled consistently.';
  end if;

  select * into v_queue
  from public.newsroom_ingestion_queue
  where id = p_queue_id
  for update;
  if not found or v_queue.source_id is null then
    raise exception 'Source queue item or approved source identity is missing.';
  end if;

  v_is_researched := v_queue.research_status = 'candidate_ready'
    and v_queue.research_editorial_done is true
    and v_queue.research_evidence->'research_summary'->>'gate' = 'ready';

  if not v_is_researched
     and v_queue.full_text_permission is distinct from 'approved' then
    raise exception 'A validated research candidate or explicit full-text permission is required.';
  end if;

  select * into v_source
  from public.newsroom_news_sources
  where id = v_queue.source_id
  for share;
  if not found or v_source.enabled is distinct from true
     or v_source.usage_permission is distinct from 'approved'
     or v_source.source_type is distinct from 'rss' then
    raise exception 'Source usage permission is no longer approved.';
  end if;

  if v_is_researched then
    if v_queue.research_evidence->'primary_source' is not null
       and v_queue.research_evidence->'primary_source' <> 'null'::jsonb
       and v_source.full_text_research_allowed is distinct from true then
      raise exception 'Primary article extraction permission is no longer approved.';
    end if;
  elsif v_source.full_text_research_allowed is distinct from true
     or v_source.commercial_republication_allowed is distinct from true then
    raise exception 'Direct full-text publication requires both structured text permissions.';
  end if;

  select * into v_work
  from public.newsroom_editorial_work
  where queue_id = p_queue_id
  for update;
  if not found
     or (v_is_researched AND v_work.editorial_source_mode IS DISTINCT FROM 'research')
      or (NOT v_is_researched AND v_work.editorial_source_mode IS DISTINCT FROM 'full_text')
     or v_work.editorial_status <> 'ready_for_publication'
     or v_work.revision < 2
     or not v_work.facts_checked
     or not v_work.rights_checked
     or not v_work.attribution_checked
     or (
       nullif(btrim(v_work.featured_image_url), '') is not null
       and v_work.image_checked is distinct from true
     )
     or length(btrim(v_work.headline)) < 12
     or length(btrim(v_work.body)) < 1
     or length(btrim(v_work.seo_title)) < 12
     or length(btrim(v_work.seo_description)) < 60
     or length(btrim(v_work.verification_notes)) < 20
     or jsonb_typeof(v_work.source_citations) is distinct from 'array'
     or jsonb_array_length(v_work.source_citations) < 1
     or (
       coalesce((select require_featured_image
                 from public.newsroom_automation_settings
                 where id = 1), true)
       and (
         nullif(btrim(v_work.featured_image_url), '') is null
         or v_work.featured_image_url not like 'https://%'
       )
     )
     or (
       nullif(btrim(v_work.featured_image_url), '') is not null
       and v_work.featured_image_url not like 'https://%'
     )
     or (
       nullif(btrim(v_work.featured_image_url), '') is not null
       and nullif(btrim(v_work.featured_image_alt), '') is null
     ) then
    raise exception 'Editorial work has not passed the configured publication readiness requirements.';
  end if;

  if exists (
    select 1
    from jsonb_array_elements_text(p_evidence->'source_urls') ev(url)
    where not exists (
      select 1
      from jsonb_array_elements(v_work.source_citations) citation(value)
      where citation.value->>'url' = ev.url
    )
  ) then
    raise exception 'Verification evidence URLs must be present in the editorial work source citations.';
  end if;

  select * into v_article
  from public.articles
  where id::text = p_article_id
  for update;
  if not found or v_article.status <> 'draft' then
    raise exception 'The converted website article must exist and remain an unpublished draft.';
  end if;

  select * into v_workflow
  from public.article_editorial_workflow
  where article_id = p_article_id
  for update;
  if found then
    if v_workflow.status not in ('draft','scheduled')
       or v_workflow.reviewed_by is not null
       or v_workflow.reviewed_at is not null then
      raise exception 'This article is already in a human editorial workflow; automated authorisation will not overwrite it.';
    end if;
  end if;

  
  -- Only a system-authorized draft receives the configured publication byline.
  -- Human-approved articles and historical public articles are not modified.
  UPDATE public.articles SET author_name=btrim(v_settings.automated_publisher_name)
  WHERE id::text=p_article_id AND status='draft'
    AND author_name IS DISTINCT FROM btrim(v_settings.automated_publisher_name)
  RETURNING * INTO v_article;
  IF NOT FOUND THEN
    SELECT * INTO STRICT v_article FROM public.articles WHERE id::text=p_article_id AND status='draft';
  END IF;
  v_hash := public.newsroom_article_content_hash(v_article);


  update public.newsroom_system_publication_approvals
  set revoked_at = now(),
      revoke_reason = 'Superseded by a new automated authorisation for current content.'
  where article_id = p_article_id
    and revoked_at is null
    and content_hash <> v_hash;

  select id into v_approval_id
  from public.newsroom_system_publication_approvals
  where article_id = p_article_id
    and content_hash = v_hash
    and revoked_at is null
  limit 1;

  if v_approval_id is null then
    insert into public.newsroom_system_publication_approvals (
      article_id, source_queue_id, content_hash, policy_version, evidence
    ) values (
      p_article_id, p_queue_id, v_hash, p_policy_version, p_evidence
    )
    returning id into v_approval_id;
  end if;

  insert into public.article_editorial_workflow (
    article_id, status, scheduled_at, approved_content_hash,
    reviewed_by, reviewed_at, review_note, updated_at
  ) values (
    p_article_id, 'scheduled', p_schedule_at, v_hash,
    null, null, 'System-authorised under policy ' || p_policy_version, now()
  )
  on conflict (article_id) do update
    set status = 'scheduled',
        scheduled_at = excluded.scheduled_at,
        approved_content_hash = excluded.approved_content_hash,
        reviewed_by = null,
        reviewed_at = null,
        review_note = excluded.review_note,
        updated_at = now();

  return jsonb_build_object(
    'ok', true,
    'article_id', p_article_id,
    'approval_id', v_approval_id,
    'content_hash', v_hash,
    'scheduled_at', p_schedule_at,
    'authorization', 'system',
    'message', 'System authorization recorded. Publication remains subject to the due-time scheduler and current content fingerprint.'
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.newsroom_validate_system_publication_approval_rights()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  q public.newsroom_ingestion_queue%rowtype;
  s public.newsroom_news_sources%rowtype;
  w public.newsroom_editorial_work%rowtype;
  v_is_researched boolean := false;
  v_source_count integer := 0;
  v_domain_count integer := 0;
BEGIN
 IF NEW.policy_version='trusted-source-attribution-v1' THEN
   IF auth.role() IS DISTINCT FROM 'service_role' OR NOT EXISTS(SELECT 1 FROM public.articles a WHERE a.id::text=NEW.article_id AND a.status='draft' AND NEW.content_hash=public.newsroom_article_content_hash(a) AND private.pm_trusted_approval_current(a,NEW.evidence,NEW.source_queue_id)) THEN RAISE EXCEPTION 'Trusted-source authorization failed current input checks'; END IF;
   RETURN NEW;
 END IF;
  SELECT * INTO q
  FROM public.newsroom_ingestion_queue
  WHERE id = NEW.source_queue_id
  FOR SHARE;

  IF NOT FOUND OR q.source_id IS NULL THEN
    RAISE EXCEPTION 'System publication requires a linked, approved source queue item';
  END IF;

  SELECT * INTO w
  FROM public.newsroom_editorial_work
  WHERE queue_id = q.id
  FOR SHARE;

  IF NOT FOUND
     OR w.editorial_source_mode NOT IN ('full_text','research')
     OR jsonb_typeof(w.source_citations) IS DISTINCT FROM 'array'
     OR jsonb_typeof(NEW.evidence->'source_urls') IS DISTINCT FROM 'array'
     OR w.editorial_status IS DISTINCT FROM 'ready_for_publication'
     OR w.facts_checked IS DISTINCT FROM TRUE
     OR w.rights_checked IS DISTINCT FROM TRUE
     OR w.attribution_checked IS DISTINCT FROM TRUE
     OR (
       nullif(btrim(w.featured_image_url), '') IS NOT NULL
       AND w.image_checked IS DISTINCT FROM TRUE
     )
     OR w.revision < 2
     OR (
       coalesce((select require_featured_image
                 from public.newsroom_automation_settings
                 where id = 1), true)
       AND (
         nullif(btrim(w.featured_image_url), '') IS NULL
         OR w.featured_image_url NOT LIKE 'https://%'
       )
     )
     OR (
       nullif(btrim(w.featured_image_url), '') IS NOT NULL
       AND w.featured_image_url NOT LIKE 'https://%'
     )
     OR (
       nullif(btrim(w.featured_image_url), '') IS NOT NULL
       AND nullif(btrim(w.featured_image_alt), '') IS NULL
     ) THEN
    RAISE EXCEPTION 'System publication does not satisfy the configured featured-image policy';
  END IF;

  v_is_researched := w.editorial_source_mode = 'research'
    AND q.research_status = 'candidate_ready'
    AND q.research_editorial_done IS TRUE
    AND q.research_evidence->'research_summary'->>'gate' = 'ready';

  IF w.editorial_source_mode = 'research' AND NOT v_is_researched THEN
    RAISE EXCEPTION 'Research-mode work is no longer linked to a completed validated research candidate';
  END IF;

  IF w.editorial_source_mode = 'full_text'
     AND q.full_text_permission IS DISTINCT FROM 'approved' THEN
    RAISE EXCEPTION 'Direct full-text system publication requires explicit queue permission';
  END IF;

  SELECT * INTO s
  FROM public.newsroom_news_sources
  WHERE id = q.source_id
  FOR SHARE;

  IF NOT FOUND
     OR s.enabled IS DISTINCT FROM TRUE
     OR s.usage_permission IS DISTINCT FROM 'approved'
     OR s.source_type IS DISTINCT FROM 'rss' THEN
    RAISE EXCEPTION 'System publication requires a currently approved and enabled RSS source';
  END IF;

  IF w.editorial_source_mode = 'research' THEN
    IF q.research_evidence->'primary_source' IS NOT NULL
       AND q.research_evidence->'primary_source' <> 'null'::jsonb
       AND s.full_text_research_allowed IS DISTINCT FROM TRUE THEN
      RAISE EXCEPTION 'Primary article extraction permission was withdrawn';
    END IF;
  ELSIF s.full_text_research_allowed IS DISTINCT FROM TRUE
     OR s.commercial_republication_allowed IS DISTINCT FROM TRUE THEN
    RAISE EXCEPTION 'Direct full-text publication requires both structured text permissions';
  END IF;

  SELECT
    count(DISTINCT src.id),
    count(DISTINCT regexp_replace(lower(split_part(src.source_homepage,'/',3)), '^www\.', ''))
  INTO v_source_count, v_domain_count
  FROM jsonb_array_elements(w.source_citations) c(value)
  JOIN public.newsroom_news_sources src
    ON src.id::text = c.value->>'source_id'
  WHERE c.value->>'url' IN (
      SELECT jsonb_array_elements_text(NEW.evidence->'source_urls')
    )
    AND c.value->>'url' LIKE 'https://%'
    AND (src.id <> q.source_id OR c.value->>'url'=q.original_url)
    AND src.enabled IS TRUE
    AND src.usage_permission = 'approved'
    AND src.source_type = 'rss'
    AND (
      c.value->>'evidence_type' IS DISTINCT FROM 'authorized_article_text'
      OR src.full_text_research_allowed IS TRUE
    )
    AND src.source_homepage IS NOT NULL
    AND regexp_replace(lower(split_part(src.source_homepage,'/',3)), '^www\.', '') =
        regexp_replace(lower(split_part(c.value->>'url','/',3)), '^www\.', '');

  IF v_source_count < 1 OR v_domain_count < 1 THEN
    RAISE EXCEPTION 'System publication requires a currently approved publisher source';
  END IF;

  RETURN NEW;
END;
$function$;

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
  ORDER BY (s.commercial_republication_allowed IS TRUE) DESC, length(private.pm_plain_text(item.source_excerpt)) DESC,item.source_published_at DESC,item.id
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

REVOKE ALL ON FUNCTION public.prime_media_prepare_blog_candidates(integer) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.prime_media_prepare_blog_candidates(integer) TO service_role;

UPDATE public.newsroom_automation_settings SET require_featured_image=false WHERE id=1;
