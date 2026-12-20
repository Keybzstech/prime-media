
CREATE OR REPLACE FUNCTION private.pm_auto_publisher_domain(p_host text)
RETURNS text LANGUAGE plpgsql IMMUTABLE SET search_path TO '' AS $fn$
DECLARE a text[]; n integer; suffix text;
BEGIN
  IF nullif(p_host,'') IS NULL THEN RETURN NULL; END IF;
  a:=string_to_array(regexp_replace(lower(p_host),'^www\.',''),'.');
  n:=cardinality(a);
  IF n<2 THEN RETURN NULL; END IF;
  suffix:=array_to_string(a[n-1:n],'.');
  IF n>=3 AND suffix=ANY(ARRAY['co.uk','org.uk','ac.uk','gov.uk','com.au','net.au','org.au','co.nz','org.nz','co.ke','or.ke','go.ke','ac.ke','com.ug','co.ug','go.ug','co.tz','or.tz','co.za','org.za','com.ng','com.gh','com.in','co.in']) THEN
    RETURN array_to_string(a[n-2:n],'.');
  END IF;
  RETURN suffix;
END $fn$;

CREATE OR REPLACE FUNCTION private.pm_auto_research_gate(p_queue_id uuid,p_evidence jsonb)
RETURNS boolean LANGUAGE plpgsql STABLE SET search_path TO '' AS $fn$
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
  IF jsonb_array_length(p_evidence->'sources') NOT BETWEEN 2 AND 20 THEN RETURN false; END IF;
  SELECT * INTO s FROM public.newsroom_news_sources WHERE id=q.source_id;
  host:=private.pm_trusted_host(q.original_url);
  IF NOT FOUND OR s.enabled IS DISTINCT FROM true OR s.usage_permission IS DISTINCT FROM 'approved'
    OR s.source_type IS DISTINCT FROM 'rss' OR s.rights_status='revoked'
    OR host IS NULL OR host IS DISTINCT FROM private.pm_trusted_host(s.source_homepage) THEN RETURN false; END IF;
  original_domain:=private.pm_auto_publisher_domain(host);
  IF original_domain IS NULL THEN RETURN false; END IF;
  FOR x IN SELECT value FROM jsonb_array_elements(p_evidence->'sources') LOOP
    kind:=x->>'evidence_type';
    IF kind IS NULL OR kind NOT IN ('approved_rss_excerpt','authorized_article_text') THEN RETURN false; END IF;
    SELECT * INTO s FROM public.newsroom_news_sources WHERE id::text=x->>'source_id';
    IF NOT FOUND OR s.id=q.source_id OR s.enabled IS DISTINCT FROM true OR s.usage_permission IS DISTINCT FROM 'approved'
      OR s.source_type IS DISTINCT FROM 'rss' OR s.rights_status='revoked' THEN RETURN false; END IF;
    host:=private.pm_trusted_host(x->>'url');
    domain:=private.pm_auto_publisher_domain(host);
    IF host IS NULL OR host IS DISTINCT FROM private.pm_trusted_host(s.source_homepage)
      OR domain IS NULL OR domain=original_domain OR domain=ANY(domains) THEN RETURN false; END IF;
    IF kind='authorized_article_text' AND (s.full_text_research_allowed IS DISTINCT FROM true
      OR coalesce(s.rights_status,'') NOT IN ('approved','partial') OR nullif(btrim(s.rights_reference),'') IS NULL) THEN RETURN false; END IF;
    IF coalesce(x->>'published_at','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}[T ]' THEN RETURN false; END IF;
    BEGIN
      published:=(x->>'published_at')::timestamptz;
    EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow OR invalid_text_representation THEN RETURN false;
    END;
    IF published>now() OR abs(extract(epoch from (published-q.source_published_at)))>259200 THEN RETURN false; END IF;
    cleaned:=private.pm_plain_text(coalesce(x->>'text',''));
    SELECT count(*) INTO n FROM regexp_matches(cleaned,'\S+','g');
    IF n<25 OR cleaned=ANY(texts) THEN RETURN false; END IF;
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
  RETURN cardinality(domains)>=2 AND total>=300;
END $fn$;
REVOKE ALL ON FUNCTION private.pm_auto_publisher_domain(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.pm_auto_research_gate(uuid,jsonb) FROM PUBLIC, anon, authenticated;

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
    RAISE EXCEPTION 'Automatic research gate requires two independent authorized publishers and 300 genuine evidence words';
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

    UPDATE public.newsroom_ingestion_queue
    SET research_editorial_done = true,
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
    WHERE x->>'evidence_type' IN ('approved_rss_excerpt','authorized_article_text')
      AND NOT EXISTS (
        SELECT 1
        FROM public.newsroom_news_sources s
        WHERE s.id::text = x->>'source_id'
          AND s.id <> q.source_id
          AND s.enabled IS TRUE
          AND s.usage_permission = 'approved'
          AND s.source_type = 'rss'
          AND x->>'url' LIKE 'https://%'
          AND cardinality(regexp_split_to_array(private.pm_plain_text(coalesce(x->>'text','')), '\s+')) >= 25
          AND regexp_replace(lower(split_part(s.source_homepage,'/',3)), '^www\.', '') =
              regexp_replace(lower(split_part(x->>'url','/',3)), '^www\.', '')
          AND (
            x->>'evidence_type' <> 'authorized_article_text'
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
  WHERE x->>'evidence_type' IN ('approved_rss_excerpt','authorized_article_text')
    AND x->>'url' LIKE 'https://%'
    AND cardinality(regexp_split_to_array(private.pm_plain_text(coalesce(x->>'text','')), '\s+')) >= 25
    AND s.id <> q.source_id
    AND s.enabled IS TRUE
    AND s.usage_permission = 'approved'
    AND s.source_type = 'rss'
    AND regexp_replace(lower(split_part(s.source_homepage,'/',3)), '^www\.', '') =
        regexp_replace(lower(split_part(x->>'url','/',3)), '^www\.', '')
    AND (
      x->>'evidence_type' <> 'authorized_article_text'
      OR s.full_text_research_allowed IS TRUE
    )
    AND length(private.pm_plain_text(coalesce(x->>'text',''))) > 0;

  IF v_source_count < 2 OR v_domain_count < 2 OR v_word_count < 300 THEN
    RAISE EXCEPTION 'Independent research requires two approved publisher sources and at least 300 source-evidence words (found %, %, %)',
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

  IF length(btrim(coalesce(p_headline,''))) < 12
     OR (SELECT count(*) FROM regexp_matches(private.pm_plain_text(coalesce(p_body,'')), '\S+', 'g')) < 300 THEN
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
 IF kind='rss_brief' THEN RETURN NULL; END IF;
  IF cardinality(regexp_split_to_array(private.pm_plain_text(b),'[[:space:]]+')) < 300 THEN RETURN NULL; END IF;
  IF length(btrim(coalesce(h,''))) NOT BETWEEN 8 AND 180 OR length(btrim(coalesce(b,''))) NOT BETWEEN 300 AND 12000 THEN RETURN NULL; END IF;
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
END $function$;
CREATE OR REPLACE FUNCTION public.newsroom_publish_due_editorial()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_count integer := 0;
  v_mode text;
begin
  select publishing_mode into v_mode
  from public.newsroom_automation_settings
  where id = 1;

  if v_mode not in ('automatic','manual') then
    return 0;
  end if;

  with due as (
    select w.article_id
    from public.article_editorial_workflow as w
    join public.articles as a
      on a.id::text = w.article_id
    left join public.newsroom_system_publication_approvals as sa
      on sa.article_id = w.article_id
     and sa.content_hash = public.newsroom_article_content_hash(a)
     and sa.revoked_at is null
    where w.status = 'scheduled'
      and w.scheduled_at is not null
      and w.scheduled_at <= now()
      and a.status = 'draft'
      and w.approved_content_hash is not null
      and w.approved_content_hash = public.newsroom_article_content_hash(a)
      and (
        (
          v_mode = 'automatic'
          and (
            (sa.id is not null and sa.policy_version = 'trusted-source-attribution-v1' and private.pm_trusted_approval_current(a,sa.evidence,sa.source_queue_id))
            or (w.reviewed_by is not null and w.reviewed_at is not null)
          )
        )
        or (
          v_mode = 'manual'
          and w.reviewed_by is not null
          and w.reviewed_at is not null
        )
      )
    for update of w, a skip locked
  ), published as (
    update public.articles as a
       set status = 'published',
           published_at = now()
      from due as d
     where a.id::text = d.article_id
       and a.status = 'draft'
    returning a.id::text as article_id
  ), workflow_updated as (
    update public.article_editorial_workflow as w
       set status = 'published',
           scheduled_at = null,
           updated_at = now()
      from published as p
     where w.article_id = p.article_id
       and w.status = 'scheduled'
    returning w.article_id
  ), approvals_updated as (
    update public.newsroom_system_publication_approvals sa
       set published_at = now()
      from workflow_updated wu
     where sa.article_id = wu.article_id
       and sa.revoked_at is null
       and sa.published_at is null
    returning sa.id
  )
  select count(*) into v_count from workflow_updated;

  return v_count;
end;
$function$;

