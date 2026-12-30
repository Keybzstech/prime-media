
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
         OR nullif(btrim(s.rights_reference),'') IS NULL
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

CREATE OR REPLACE FUNCTION public.newsroom_save_researched_editorial_candidate(
  p_queue_id uuid,
  p_evidence jsonb,
  p_headline text,
  p_body text,
  p_notes text
)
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
            AND nullif(btrim(s.rights_reference),'') IS NOT NULL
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
        AND nullif(btrim(s.rights_reference),'') IS NOT NULL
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
           AND nullif(btrim(s.rights_reference),'') IS NOT NULL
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
