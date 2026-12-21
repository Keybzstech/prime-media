-- Restore owner-confirmed strict publication policy while retaining current percentage normalization and media checks.
CREATE OR REPLACE FUNCTION private.pm_auto_research_gate(p_queue_id uuid, p_evidence jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
DECLARE
  q public.newsroom_ingestion_queue%ROWTYPE;
  s public.newsroom_news_sources%ROWTYPE;
  x jsonb;
  kind text;
  host text;
  domain text;
  original_domain text;
  published timestamptz;
  cleaned text;
  previous text;
  n integer;
  total integer := 0;
  shared integer;
  prior_count integer;
  token_count integer;
  independent_count integer := 0;
  origin_seen boolean := false;
  domains text[] := ARRAY[]::text[];
  texts text[] := ARRAY[]::text[];
  summary_count integer;
  summary_domains integer;
  summary_words integer;
BEGIN
  SELECT * INTO q
  FROM public.newsroom_ingestion_queue
  WHERE id = p_queue_id;

  IF NOT FOUND
     OR q.review_status IS DISTINCT FROM 'pending'
     OR q.research_status IS DISTINCT FROM 'candidate_ready'
     OR q.research_evidence IS DISTINCT FROM p_evidence
     OR q.source_published_at IS NULL
     OR q.source_published_at > now()
     OR p_evidence->'research_summary'->>'gate' IS DISTINCT FROM 'ready'
     OR jsonb_typeof(p_evidence->'sources') IS DISTINCT FROM 'array'
     OR jsonb_array_length(p_evidence->'sources') NOT BETWEEN 2 AND 20 THEN
    RETURN false;
  END IF;

  SELECT * INTO s
  FROM public.newsroom_news_sources
  WHERE id = q.source_id;

  IF NOT FOUND
     OR s.enabled IS DISTINCT FROM true
     OR s.usage_permission IS DISTINCT FROM 'approved'
     OR s.source_type IS DISTINCT FROM 'rss'
     OR s.rights_status = 'revoked' THEN
    RETURN false;
  END IF;

  host := private.pm_trusted_host(q.original_url);
  IF host IS NULL OR host IS DISTINCT FROM private.pm_trusted_host(s.source_homepage) THEN
    RETURN false;
  END IF;

  original_domain := private.pm_auto_publisher_domain(host);
  IF original_domain IS NULL THEN RETURN false; END IF;

  IF coalesce(p_evidence->'research_summary'->>'independent_source_count','') !~ '^[0-9]+$'
     OR coalesce(p_evidence->'research_summary'->>'distinct_publisher_domains','') !~ '^[0-9]+$'
     OR coalesce(p_evidence->'research_summary'->>'evidence_word_count','') !~ '^[0-9]+$' THEN
    RETURN false;
  END IF;

  summary_count := (p_evidence->'research_summary'->>'independent_source_count')::integer;
  summary_domains := (p_evidence->'research_summary'->>'distinct_publisher_domains')::integer;
  summary_words := (p_evidence->'research_summary'->>'evidence_word_count')::integer;

  FOR x IN SELECT value FROM jsonb_array_elements(p_evidence->'sources') LOOP
    kind := x->>'evidence_type';

    IF kind IS NULL OR kind NOT IN (
      'approved_rss_excerpt',
      'authorized_article_text',
      'authorized_primary_article_text'
    ) THEN
      RETURN false;
    END IF;

    SELECT * INTO s
    FROM public.newsroom_news_sources
    WHERE id::text = x->>'source_id';

    IF NOT FOUND
       OR s.enabled IS DISTINCT FROM true
       OR s.usage_permission IS DISTINCT FROM 'approved'
       OR s.source_type IS DISTINCT FROM 'rss'
       OR s.rights_status = 'revoked' THEN
      RETURN false;
    END IF;

    host := private.pm_trusted_host(x->>'url');
    domain := private.pm_auto_publisher_domain(host);

    IF host IS NULL
       OR host IS DISTINCT FROM private.pm_trusted_host(s.source_homepage)
       OR domain IS NULL THEN
      RETURN false;
    END IF;

    IF kind IN ('authorized_article_text','authorized_primary_article_text')
       AND (
         s.full_text_research_allowed IS DISTINCT FROM true
         OR coalesce(s.rights_status,'') NOT IN ('approved','partial')
         OR (nullif(btrim(s.rights_reference),'') IS NULL AND NOT (s.rights_management_mode='admin_command' AND (s.rights_expires_at IS NULL OR s.rights_expires_at>now())))
       ) THEN
      RETURN false;
    END IF;

    IF coalesce(x->>'published_at','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}[T ]' THEN
      RETURN false;
    END IF;

    BEGIN
      published := (x->>'published_at')::timestamptz;
    EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow OR invalid_text_representation THEN
      RETURN false;
    END;

    IF published > now()
       OR abs(extract(epoch from (published - q.source_published_at))) > 259200 THEN
      RETURN false;
    END IF;

    cleaned := private.pm_plain_text(coalesce(x->>'text',''));
    SELECT count(*) INTO n
    FROM regexp_split_to_table(cleaned, '[[:space:]]+') AS token
    WHERE token <> '';

    IF nullif(cleaned,'') IS NULL OR n < 25 THEN
      RETURN false;
    END IF;

    -- The originating publisher is validated as the primary reference, but is
    -- deliberately excluded from corroborator counts, domains and word totals.
    IF s.id = q.source_id THEN
      IF origin_seen
         OR kind NOT IN ('approved_rss_excerpt','authorized_primary_article_text')
         OR regexp_replace(x->>'url','#.*$','') IS DISTINCT FROM regexp_replace(q.original_url,'#.*$','') THEN
        RETURN false;
      END IF;

      IF kind = 'approved_rss_excerpt'
         AND cleaned IS DISTINCT FROM private.pm_plain_text(coalesce(q.source_excerpt,'')) THEN
        RETURN false;
      END IF;

      IF kind = 'authorized_primary_article_text' AND n < 95 THEN
        RETURN false;
      END IF;

      origin_seen := true;
      CONTINUE;
    END IF;

    -- An originating publisher can never be relabelled as a corroborator.
    IF kind = 'authorized_primary_article_text'
       OR domain = original_domain
       OR domain = ANY(domains) THEN
      RETURN false;
    END IF;

    SELECT count(DISTINCT token) INTO token_count
    FROM regexp_split_to_table(lower(cleaned), '[^[:alnum:]]+') AS token
    WHERE token <> '';

    FOREACH previous IN ARRAY texts LOOP
      SELECT count(DISTINCT token) INTO prior_count
      FROM regexp_split_to_table(lower(previous), '[^[:alnum:]]+') AS token
      WHERE token <> '';

      IF least(prior_count, token_count) >= 8 THEN
        SELECT count(*) INTO shared
        FROM (
          SELECT token
          FROM regexp_split_to_table(lower(cleaned), '[^[:alnum:]]+') AS token
          WHERE token <> ''
          INTERSECT
          SELECT token
          FROM regexp_split_to_table(lower(previous), '[^[:alnum:]]+') AS token
          WHERE token <> ''
        ) overlap;

        IF shared::numeric / least(prior_count, token_count) >= 0.82 THEN
          RETURN false;
        END IF;
      END IF;
    END LOOP;

    domains := array_append(domains, domain);
    texts := array_append(texts, cleaned);
    total := total + n;
    independent_count := independent_count + 1;
  END LOOP;

  RETURN independent_count >= 2
     AND cardinality(domains) >= 2
     AND total >= 300
     AND summary_count = independent_count
     AND summary_domains = cardinality(domains)
     AND summary_words = total;
END
$function$;

CREATE OR REPLACE FUNCTION private.pm_auto_research_draft_valid(p_headline text, p_body text, p_evidence jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
DECLARE body text:=btrim(coalesce(p_body,'')); headline text:=btrim(coalesce(p_headline,'')); n integer;
  paragraphs integer; unique_paragraphs integer; tokens text[]; x jsonb; source_norm text; source_numbers text:='';
  original_numbers text[]; number_text text; i integer; source_record text;
BEGIN
  IF length(headline) NOT BETWEEN 1 AND 180 OR length(body) NOT BETWEEN 40 AND 12000
    OR (headline||' '||body) ~* '(<[^>]+>|https?://|independently verified by prime media|prime media (has )?(confirmed|verified)|we (have )?independently verified)'
    OR strpos(body,repeat(chr(96),3))>0
    OR body ~* '(^|\n)[[:space:]]*(sources|references|verification notes)[[:space:]]*:' THEN RETURN false; END IF;
  SELECT count(*) INTO n FROM regexp_matches(private.pm_plain_text(body),'\S+','g');
  IF n<300 OR body ~* '(lorem ipsum|\[citation needed\]|\[placeholder\])' THEN RETURN false; END IF;
  SELECT count(*),count(DISTINCT regexp_replace(lower(btrim(p)),'[[:space:]]+',' ','g')) INTO paragraphs,unique_paragraphs
  FROM regexp_split_to_table(replace(body,E'\r\n',E'\n'),E'\n[[:space:]]*\n') p WHERE length(btrim(p))>=40;
  IF paragraphs<>unique_paragraphs THEN RETURN false; END IF;
  IF jsonb_typeof(p_evidence->'sources') IS DISTINCT FROM 'array' THEN RETURN false; END IF;
  tokens:=regexp_split_to_array(btrim(regexp_replace(lower(body),'[^[:alnum:]]+',' ','g')),' +');
  FOR x IN SELECT value FROM jsonb_array_elements(p_evidence->'sources') LOOP
    source_norm:=' '||btrim(regexp_replace(lower(coalesce(x->>'text','')),'[^[:alnum:]]+',' ','g'))||' ';
    source_record := coalesce(x->>'title','')||' '||coalesce(x->>'text','')||' '||coalesce(x->>'published_at','');
    -- Treat "35.5 per cent" and "35.5%" as the same numeric fact.
    source_numbers:=source_numbers||' '||regexp_replace(source_record,'([0-9]+(?:[.,][0-9]+)*)[[:space:]-]*(?:per[[:space:]-]+cent|percent)','\1%','gi');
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

CREATE OR REPLACE FUNCTION private.pm_article_row_publication_ready(p_article articles)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE m public.newsroom_verified_media%ROWTYPE; s public.newsroom_news_sources%ROWTYPE; word_count integer;
BEGIN
 word_count:=regexp_count(private.pm_plain_text(coalesce(p_article.body,'')),'[[:alnum:]]+');
 IF word_count<300 THEN RETURN false; END IF;
 IF lower(coalesce(p_article.body,'')) LIKE '%http://%'
  OR lower(coalesce(p_article.body,'')) LIKE '%https://%'
  OR lower(coalesce(p_article.body,'')) LIKE '%](http%' THEN RETURN false; END IF;
 IF p_article.hero_image_media_id IS NULL
  OR nullif(btrim(p_article.hero_image),'') IS NULL
  OR nullif(btrim(p_article.hero_image_alt),'') IS NULL
  OR nullif(btrim(p_article.hero_image_caption),'') IS NULL
  OR nullif(btrim(p_article.hero_image_credit),'') IS NULL
  OR nullif(btrim(p_article.hero_image_source),'') IS NULL THEN RETURN false; END IF;
 SELECT * INTO m FROM public.newsroom_verified_media WHERE id=p_article.hero_image_media_id;
 IF NOT FOUND THEN RETURN false; END IF;
 IF m.rights_status='admin_granted' THEN
  SELECT * INTO s FROM public.newsroom_news_sources WHERE id=m.publisher_source_id;
  IF NOT FOUND OR m.rights_management_mode IS DISTINCT FROM 'admin_command'
   OR s.enabled IS DISTINCT FROM true OR s.usage_permission IS DISTINCT FROM 'approved'
   OR s.image_reuse_allowed IS DISTINCT FROM true OR s.rights_management_mode IS DISTINCT FROM 'admin_command'
   OR (s.rights_expires_at IS NOT NULL AND s.rights_expires_at<=now())
   OR (m.rights_expires_at IS NOT NULL AND m.rights_expires_at<=now())
   OR private.pm_trusted_host(m.source_page) IS DISTINCT FROM private.pm_trusted_host(s.source_homepage) THEN RETURN false; END IF;
 ELSIF m.rights_status IS DISTINCT FROM 'verified' THEN RETURN false;
 END IF;
 IF nullif(btrim(m.object_path),'') IS NULL OR nullif(btrim(m.original_url),'') IS NULL
  OR nullif(btrim(m.credit),'') IS NULL OR nullif(btrim(m.alt_text),'') IS NULL
  OR nullif(btrim(m.caption),'') IS NULL
  OR position('/storage/v1/object/public/news-images/'||m.object_path in p_article.hero_image)=0 THEN RETURN false; END IF;
 IF NOT EXISTS(SELECT 1 FROM storage.objects o JOIN storage.buckets b ON b.id=o.bucket_id
  WHERE o.bucket_id='news-images' AND o.name=m.object_path AND b.public IS TRUE) THEN RETURN false; END IF;
 RETURN true;
END;
$function$;

CREATE OR REPLACE FUNCTION public.newsroom_save_researched_editorial_candidate(p_queue_id uuid, p_evidence jsonb, p_headline text, p_body text, p_notes text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  q public.newsroom_ingestion_queue%ROWTYPE;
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
    RAISE EXCEPTION 'Automatic blog gate requires two independent publishers and at least 300 qualifying corroboration words';
  END IF;

  IF NOT private.pm_auto_research_draft_valid(p_headline,p_body,p_evidence) THEN
    RAISE EXCEPTION 'Research draft failed originality, evidence-number or article completeness checks';
  END IF;

  SELECT id, editorial_source_mode INTO v_id, v_existing_mode
  FROM public.newsroom_editorial_work
  WHERE queue_id = q.id
  LIMIT 1;

  IF FOUND THEN
    IF v_existing_mode IS DISTINCT FROM 'research' THEN
      RAISE EXCEPTION 'A non-research editorial work item is already linked; it will not be reclassified automatically';
    END IF;

    IF NOT EXISTS (
      SELECT 1
      FROM public.newsroom_editorial_work w
      WHERE w.id=v_id
        AND w.editorial_status='editing'
        AND w.revision=1
        AND w.headline=left(p_headline,180)
        AND w.body=p_body
    ) THEN
      RAISE EXCEPTION 'Existing research work requires review; automatic continuation will not overwrite it';
    END IF;

    UPDATE public.newsroom_ingestion_queue
    SET research_editorial_done = true,
        rewritten_draft = left(p_headline,180) || E'\\n\\n' || p_body,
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

  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(p_evidence->'sources') x
    WHERE x->>'evidence_type' IN (
      'approved_rss_excerpt',
      'authorized_article_text',
      'authorized_primary_article_text'
    )
    AND NOT EXISTS (
      SELECT 1
      FROM public.newsroom_news_sources s
      WHERE s.id::text = x->>'source_id'
        AND s.enabled IS TRUE
        AND s.usage_permission = 'approved'
        AND s.source_type = 'rss'
        AND x->>'url' LIKE 'https://%'
        AND nullif(private.pm_plain_text(coalesce(x->>'text','')),'') IS NOT NULL
        AND regexp_replace(lower(split_part(s.source_homepage,'/',3)), '^www\\.', '') =
            regexp_replace(lower(split_part(x->>'url','/',3)), '^www\\.', '')
        AND (
          x->>'evidence_type' NOT IN ('authorized_article_text','authorized_primary_article_text')
          OR (
            s.full_text_research_allowed IS TRUE
            AND coalesce(s.rights_status,'') IN ('approved','partial')
            AND (nullif(btrim(s.rights_reference),'') IS NOT NULL OR (s.rights_management_mode='admin_command' AND (s.rights_expires_at IS NULL OR s.rights_expires_at>now())))
          )
        )
    )
  ) THEN
    RAISE EXCEPTION 'Research evidence contains a source that is no longer authorized or whose hostname does not match';
  END IF;

  SELECT
    count(DISTINCT s.id) FILTER (WHERE s.id <> q.source_id),
    count(DISTINCT regexp_replace(lower(split_part(s.source_homepage,'/',3)), '^www\\.', '')) FILTER (WHERE s.id <> q.source_id),
    coalesce(sum(cardinality(regexp_split_to_array(private.pm_plain_text(x->>'text'), '[[:space:]]+'))) FILTER (WHERE s.id <> q.source_id), 0),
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
  WHERE x->>'evidence_type' IN (
      'approved_rss_excerpt',
      'authorized_article_text',
      'authorized_primary_article_text'
    )
    AND x->>'url' LIKE 'https://%'
    AND nullif(private.pm_plain_text(coalesce(x->>'text','')),'') IS NOT NULL
    AND s.enabled IS TRUE
    AND s.usage_permission = 'approved'
    AND s.source_type = 'rss'
    AND regexp_replace(lower(split_part(s.source_homepage,'/',3)), '^www\\.', '') =
        regexp_replace(lower(split_part(x->>'url','/',3)), '^www\\.', '')
    AND (
      x->>'evidence_type' NOT IN ('authorized_article_text','authorized_primary_article_text')
      OR (
        s.full_text_research_allowed IS TRUE
        AND coalesce(s.rights_status,'') IN ('approved','partial')
        AND (nullif(btrim(s.rights_reference),'') IS NOT NULL OR (s.rights_management_mode='admin_command' AND (s.rights_expires_at IS NULL OR s.rights_expires_at>now())))
      )
    );

  IF v_source_count < 2 OR v_domain_count < 2 OR v_word_count < 300 THEN
    RAISE EXCEPTION 'Blog publishing requires two independent approved publishers and 300 corroboration words (found %, %, %)',
      v_source_count, v_domain_count, v_word_count;
  END IF;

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
           AND coalesce(s.rights_status,'') IN ('approved','partial')
           AND (nullif(btrim(s.rights_reference),'') IS NOT NULL OR (s.rights_management_mode='admin_command' AND (s.rights_expires_at IS NULL OR s.rights_expires_at>now())))
           AND s.source_homepage IS NOT NULL
           AND regexp_replace(lower(split_part(s.source_homepage,'/',3)), '^www\\.', '') =
               regexp_replace(lower(split_part(q.original_url,'/',3)), '^www\\.', '')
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

  IF nullif(btrim(coalesce(p_headline,'')),'') IS NULL
     OR nullif(private.pm_plain_text(p_body),'') IS NULL THEN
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
      rewritten_draft = left(p_headline,180) || E'\\n\\n' || p_body,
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

    -- All publication paths require at least 300 original words, internal-only copy,
    -- and a verified locally stored hero image with complete rights metadata.
    IF NOT private.pm_article_row_publication_ready(NEW) THEN
        RAISE EXCEPTION
            'Publication blocked: at least 300 original words, internal-only article copy and a rights-verified locally stored hero image with complete metadata are required'
            USING ERRCODE = '23514';
    END IF;
    NEW.is_public := true;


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

  
  -- Approval, scheduling and publication require complete original content and verified local imagery.
  IF p_action IN ('approve','schedule','publish') THEN
    IF NOT private.pm_manual_article_publication_ready(p_article_id) THEN
      RAISE EXCEPTION 'Editorial action blocked: at least 300 original words, internal-only article copy and a rights-verified locally stored hero image with complete metadata are required'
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
       SET status = 'published', is_public = true, published_at = now()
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

-- Requeue only invalid, still-private automatic research candidates, preserving captured evidence.
UPDATE public.newsroom_ingestion_queue q
SET research_status='held', research_next_attempt_at=now(), research_attempted_at=NULL,
    research_editorial_attempts=0, research_editorial_due_at=NULL,
    research_editorial_error='Independent evidence must be refreshed under the restored two-publisher/300-word policy',
    research_evidence=jsonb_set(q.research_evidence,'{research_summary,gate}','"held"'::jsonb,true)
WHERE q.review_status='pending' AND q.research_status='candidate_ready'
  AND q.rewritten_draft IS NULL AND q.published_article_id IS NULL
  AND q.research_editorial_done IS DISTINCT FROM true
  AND NOT private.pm_auto_research_gate(q.id,q.research_evidence);
