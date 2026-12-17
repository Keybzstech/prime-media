-- Prime Media: structured publisher permissions, source priority, and
-- research-to-editorial evidence validation. Apply after 20261202000800.
BEGIN;

DO $preflight$
BEGIN
  IF to_regclass('public.newsroom_news_sources') IS NULL
     OR to_regclass('public.newsroom_ingestion_queue') IS NULL
     OR to_regclass('public.newsroom_editorial_work') IS NULL THEN
    RAISE EXCEPTION 'Publisher authorization preflight failed: required newsroom tables are missing.';
  END IF;
END
$preflight$;

-- The active source-management UI and feed/research workers already depend on
-- source_type. Earlier source migrations omitted the column, which makes the
-- source manager and research worker fail at runtime. Add it before any later
-- statement in this migration references it; existing registered feeds default
-- to RSS, while the UI's supported API source type remains available.
ALTER TABLE public.newsroom_news_sources
  ADD COLUMN IF NOT EXISTS source_type text NOT NULL DEFAULT 'rss';

ALTER TABLE public.newsroom_news_sources
  DROP CONSTRAINT IF EXISTS newsroom_news_sources_source_type_check;
ALTER TABLE public.newsroom_news_sources
  ADD CONSTRAINT newsroom_news_sources_source_type_check
  CHECK (source_type IN ('rss','api'));

ALTER TABLE public.newsroom_news_sources
  ADD COLUMN IF NOT EXISTS full_text_research_allowed boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS commercial_republication_allowed boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS image_reuse_allowed boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS rights_status text NOT NULL DEFAULT 'not_reviewed',
  ADD COLUMN IF NOT EXISTS rights_reference text,
  ADD COLUMN IF NOT EXISTS rights_verified_at timestamptz,
  ADD COLUMN IF NOT EXISTS rights_verified_by uuid,
  ADD COLUMN IF NOT EXISTS research_priority integer NOT NULL DEFAULT 100;

ALTER TABLE public.newsroom_news_sources
  DROP CONSTRAINT IF EXISTS newsroom_news_sources_rights_status_check;
ALTER TABLE public.newsroom_news_sources
  ADD CONSTRAINT newsroom_news_sources_rights_status_check
  CHECK (rights_status IN ('not_reviewed','partial','approved','revoked'));

ALTER TABLE public.newsroom_news_sources
  DROP CONSTRAINT IF EXISTS newsroom_news_sources_research_priority_check;
ALTER TABLE public.newsroom_news_sources
  ADD CONSTRAINT newsroom_news_sources_research_priority_check
  CHECK (research_priority BETWEEN 1 AND 1000);

ALTER TABLE public.newsroom_ingestion_queue
  ADD COLUMN IF NOT EXISTS research_editorial_attempts integer NOT NULL DEFAULT 0;

-- Record whether editorial work is an original researched article or a
-- direct full-text draft. This avoids inferring reuse rights from queue flags.
ALTER TABLE public.newsroom_editorial_work
  ADD COLUMN IF NOT EXISTS editorial_source_mode text NOT NULL DEFAULT 'full_text';

ALTER TABLE public.newsroom_editorial_work
  DROP CONSTRAINT IF EXISTS newsroom_editorial_work_source_mode_check;
ALTER TABLE public.newsroom_editorial_work
  ADD CONSTRAINT newsroom_editorial_work_source_mode_check
  CHECK (editorial_source_mode IN ('full_text','research'));

-- Older researched work can be identified by at least two publisher-bound
-- source citations. Preserve those records as research-mode work.
UPDATE public.newsroom_editorial_work w
SET editorial_source_mode = 'research'
WHERE jsonb_typeof(w.source_citations) = 'array'
  AND (
    SELECT count(DISTINCT c.value->>'source_id')
    FROM jsonb_array_elements(
      CASE
        WHEN jsonb_typeof(w.source_citations) = 'array' THEN w.source_citations
        ELSE '[]'::jsonb
      END
    ) c(value)
    WHERE nullif(c.value->>'source_id','') IS NOT NULL
  ) >= 2;

COMMENT ON COLUMN public.newsroom_editorial_work.editorial_source_mode IS
  'full_text requires explicit full-text research and commercial-republication permission; research uses independently sourced original reporting and does not imply source-text republication.';

-- Rights are deliberately NOT backfilled from RSS usage approval or free-text notes.
-- Every positive extraction, commercial-reuse or image-reuse permission must be
-- explicitly reviewed by an administrator and supported by rights_reference.
-- Existing publisher RSS approval remains intact; all new rights flags default false.

ALTER TABLE public.newsroom_news_sources
  DROP CONSTRAINT IF EXISTS newsroom_news_sources_rights_reference_check;
ALTER TABLE public.newsroom_news_sources
  ADD CONSTRAINT newsroom_news_sources_rights_reference_check
  CHECK (
    (NOT full_text_research_allowed AND NOT commercial_republication_allowed AND NOT image_reuse_allowed)
    OR (
      nullif(btrim(rights_reference), '') IS NOT NULL
      AND (rights_reference !~* '^[a-z][a-z0-9+.-]*://' OR rights_reference ~* '^https://[^[:space:]]+$')
    )
  );

COMMENT ON COLUMN public.newsroom_news_sources.full_text_research_allowed IS
  'Administrator-confirmed permission to retrieve and analyse full publisher articles for internal research.';
COMMENT ON COLUMN public.newsroom_news_sources.commercial_republication_allowed IS
  'Administrator-confirmed commercial reuse permission for original editorial work; this is not permission to copy source articles verbatim unless the licence expressly says so.';
COMMENT ON COLUMN public.newsroom_news_sources.image_reuse_allowed IS
  'Separate publisher-feed image reuse permission. Each image still requires editorial review, attribution and final publication checks.';
COMMENT ON COLUMN public.newsroom_news_sources.research_priority IS
  'Lower values are processed first by RSS collection and independent research. Valid range 1–1000.';
COMMENT ON COLUMN public.newsroom_news_sources.rights_reference IS
  'Required HTTPS URL or internal reference supporting any enabled full-text, commercial-reuse or image-reuse permission.';

-- Source permissions are stamped when an administrator changes them. A source
-- that is no longer approved cannot retain active reuse flags.
CREATE OR REPLACE FUNCTION public.newsroom_stamp_publisher_rights()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_changed boolean := false;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_changed := NEW.full_text_research_allowed
      OR NEW.commercial_republication_allowed
      OR NEW.image_reuse_allowed
      OR nullif(btrim(NEW.rights_reference), '') IS NOT NULL;
  ELSE
    v_changed := OLD.full_text_research_allowed IS DISTINCT FROM NEW.full_text_research_allowed
      OR OLD.commercial_republication_allowed IS DISTINCT FROM NEW.commercial_republication_allowed
      OR OLD.image_reuse_allowed IS DISTINCT FROM NEW.image_reuse_allowed
      OR OLD.rights_reference IS DISTINCT FROM NEW.rights_reference;
  END IF;

  IF NEW.usage_permission IS DISTINCT FROM 'approved' THEN
    NEW.full_text_research_allowed := false;
    NEW.commercial_republication_allowed := false;
    NEW.image_reuse_allowed := false;
    NEW.rights_status := CASE
      WHEN NEW.usage_permission = 'denied' THEN 'revoked'
      ELSE 'not_reviewed'
    END;
  ELSE
    NEW.rights_status := CASE
      WHEN NEW.full_text_research_allowed AND NEW.commercial_republication_allowed THEN 'approved'
      WHEN NEW.full_text_research_allowed OR NEW.commercial_republication_allowed OR NEW.image_reuse_allowed THEN 'partial'
      ELSE 'not_reviewed'
    END;
  END IF;

  IF v_changed THEN
    NEW.rights_verified_at := now();
    NEW.rights_verified_by := auth.uid();
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.newsroom_stamp_publisher_rights() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS newsroom_stamp_publisher_rights ON public.newsroom_news_sources;
CREATE TRIGGER newsroom_stamp_publisher_rights
BEFORE INSERT OR UPDATE OF
  usage_permission,
  full_text_research_allowed,
  commercial_republication_allowed,
  image_reuse_allowed,
  rights_reference
ON public.newsroom_news_sources
FOR EACH ROW
EXECUTE FUNCTION public.newsroom_stamp_publisher_rights();

-- Preserve legacy evidence before resetting candidate packs that cannot be
-- safely attributed to a configured publisher. The archive is private and
-- service-role readable; no client role receives access.
CREATE TABLE IF NOT EXISTS public.newsroom_research_evidence_archive (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  queue_id uuid NOT NULL,
  source_id uuid,
  prior_research_status text NOT NULL,
  research_evidence jsonb NOT NULL,
  archive_reason text NOT NULL,
  archived_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.newsroom_research_evidence_archive ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.newsroom_research_evidence_archive FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.newsroom_research_evidence_archive TO service_role;

COMMENT ON TABLE public.newsroom_research_evidence_archive IS
  'Private append-only preservation of legacy research evidence before an item is requeued for source-ID validation.';

INSERT INTO public.newsroom_research_evidence_archive (
  queue_id, source_id, prior_research_status, research_evidence, archive_reason
)
SELECT
  q.id,
  q.source_id,
  q.research_status,
  q.research_evidence,
  'Requeued because one or more RSS research citations lacked a configured source_id.'
FROM public.newsroom_ingestion_queue q
WHERE q.research_status = 'candidate_ready'
  AND q.research_evidence IS NOT NULL
  AND (
    jsonb_typeof(q.research_evidence->'sources') IS DISTINCT FROM 'array'
    OR EXISTS (
      SELECT 1
      FROM jsonb_array_elements(
        CASE
          WHEN jsonb_typeof(q.research_evidence->'sources') = 'array'
            THEN q.research_evidence->'sources'
          ELSE '[]'::jsonb
        END
      ) x
      WHERE x->>'evidence_type' IN ('approved_rss_excerpt','authorized_article_text')
        AND nullif(x->>'source_id','') IS NULL
    )
  )
  AND NOT EXISTS (
    SELECT 1
    FROM public.newsroom_research_evidence_archive a
    WHERE a.queue_id = q.id
      AND a.research_evidence = q.research_evidence
  );

-- Old research packs did not retain a source_id for ordinary RSS excerpts.
-- Requeue those candidates so the new RPC can validate every citation against
-- its configured publisher record rather than trusting an unbound URL.
UPDATE public.newsroom_ingestion_queue q
SET research_status = 'pending',
    research_evidence = NULL,
    research_attempted_at = NULL,
    research_editorial_done = false,
    research_editorial_due_at = NULL,
    research_editorial_error = NULL,
    research_editorial_attempts = 0
WHERE q.research_status = 'candidate_ready'
  AND (
    jsonb_typeof(q.research_evidence->'sources') IS DISTINCT FROM 'array'
    OR EXISTS (
      SELECT 1
      FROM jsonb_array_elements(
        CASE
          WHEN jsonb_typeof(q.research_evidence->'sources') = 'array'
            THEN q.research_evidence->'sources'
          ELSE '[]'::jsonb
        END
      ) x
      WHERE x->>'evidence_type' IN ('approved_rss_excerpt','authorized_article_text')
        AND nullif(x->>'source_id','') IS NULL
    )
  );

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
SET search_path = ''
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
     OR q.rewritten_draft IS NULL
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
          AND cardinality(regexp_split_to_array(btrim(coalesce(x->>'text','')), '\s+')) >= 25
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
    coalesce(sum(cardinality(regexp_split_to_array(btrim(x->>'text'), '\s+'))), 0),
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
    AND cardinality(regexp_split_to_array(btrim(coalesce(x->>'text','')), '\s+')) >= 25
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
    AND length(btrim(coalesce(x->>'text',''))) > 0;

  IF v_source_count < 2 OR v_domain_count < 2 OR v_word_count < 180 THEN
    RAISE EXCEPTION 'Independent research requires two approved publisher sources and at least 180 source-evidence words (found %, %, %)',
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
     OR (SELECT count(*) FROM regexp_matches(coalesce(p_body,''), '\S+', 'g')) < 100 THEN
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
      research_editorial_attempts = 0,
      research_editorial_error = NULL,
      research_editorial_due_at = NULL,
      updated_at = now()
  WHERE id = q.id;

  RETURN v_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.newsroom_save_researched_editorial_candidate(uuid,jsonb,text,text,text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.newsroom_save_researched_editorial_candidate(uuid,jsonb,text,text,text)
  TO service_role;

-- System publication approvals must be backed by the same structured
-- publisher permissions and independently bound citations as the research
-- handoff. This is a database-level guard, not a substitute for a trusted
-- factual/image verifier.
CREATE OR REPLACE FUNCTION public.newsroom_validate_system_publication_approval_rights()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  q public.newsroom_ingestion_queue%rowtype;
  s public.newsroom_news_sources%rowtype;
  w public.newsroom_editorial_work%rowtype;
  v_is_researched boolean := false;
  v_source_count integer := 0;
  v_domain_count integer := 0;
BEGIN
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
     OR w.image_checked IS DISTINCT FROM TRUE
     OR w.revision < 2
     OR nullif(btrim(w.featured_image_url), '') IS NULL
     OR w.featured_image_url NOT LIKE 'https://%'
     OR nullif(btrim(w.featured_image_alt), '') IS NULL
     OR nullif(btrim(w.featured_image_credit), '') IS NULL
     OR nullif(btrim(w.featured_image_license), '') IS NULL THEN
    RAISE EXCEPTION 'System publication requires fully verified editorial and featured-image readiness';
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
    AND src.id <> q.source_id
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

  IF v_source_count < 2 OR v_domain_count < 2 THEN
    RAISE EXCEPTION 'System publication requires two distinct, currently approved corroborating publisher domains';
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.newsroom_validate_system_publication_approval_rights()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS newsroom_validate_system_publication_approval_rights
  ON public.newsroom_system_publication_approvals;
CREATE TRIGGER newsroom_validate_system_publication_approval_rights
BEFORE INSERT ON public.newsroom_system_publication_approvals
FOR EACH ROW
EXECUTE FUNCTION public.newsroom_validate_system_publication_approval_rights();

-- If the original publisher loses approval, full-text research permission or
-- commercial-republication permission, revoke all outstanding system approvals
-- derived from that publisher. Image permission remains a separate scope.
CREATE OR REPLACE FUNCTION public.newsroom_revoke_system_approvals_on_publisher_rights_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  UPDATE public.newsroom_system_publication_approvals sa
  SET revoked_at = now(),
      revoke_reason = 'Publisher approval, identity or required structured text permissions were withdrawn.'
  FROM public.newsroom_ingestion_queue q
  LEFT JOIN public.newsroom_editorial_work w ON w.queue_id = q.id
  WHERE sa.source_queue_id = q.id
    AND q.source_id = NEW.id
    AND sa.revoked_at IS NULL
    AND (
      NEW.enabled IS DISTINCT FROM TRUE
      OR NEW.usage_permission IS DISTINCT FROM 'approved'
      OR NEW.source_type IS DISTINCT FROM 'rss'
      OR NEW.source_homepage IS DISTINCT FROM OLD.source_homepage
      OR (
        w.editorial_source_mode = 'full_text'
        AND (
          NEW.full_text_research_allowed IS DISTINCT FROM TRUE
          OR NEW.commercial_republication_allowed IS DISTINCT FROM TRUE
        )
      )
      OR (
        w.editorial_source_mode = 'research'
        AND q.research_evidence->'primary_source' IS NOT NULL
        AND q.research_evidence->'primary_source' <> 'null'::jsonb
        AND NEW.full_text_research_allowed IS DISTINCT FROM TRUE
      )
    );

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.newsroom_revoke_system_approvals_on_publisher_rights_change()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS newsroom_revoke_system_approvals_on_publisher_rights_change
  ON public.newsroom_news_sources;
CREATE TRIGGER newsroom_revoke_system_approvals_on_publisher_rights_change
AFTER UPDATE OF enabled, usage_permission, source_type, source_homepage,
  full_text_research_allowed, commercial_republication_allowed
ON public.newsroom_news_sources
FOR EACH ROW
EXECUTE FUNCTION public.newsroom_revoke_system_approvals_on_publisher_rights_change();


-- Replace the initial system authorizer after structured source fields and
-- research-continuation state exist. It supports two distinct pathways:
-- (1) direct full-text drafting with both text permissions; or
-- (2) original research-based editorial work with validated independent sources.
create or replace function public.newsroom_authorize_automated_publication(
  p_article_id text,
  p_queue_id uuid,
  p_policy_version text,
  p_evidence jsonb,
  p_schedule_at timestamptz default now()
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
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
  if v_source_count < 2
     or coalesce((p_evidence->>'independent_source_count')::integer, 0) < 2
     or p_evidence->>'facts_checked' is distinct from 'true'
     or p_evidence->>'rights_checked' is distinct from 'true'
     or p_evidence->>'attribution_checked' is distinct from 'true'
     or p_evidence->>'image_checked' is distinct from 'true' then
    raise exception 'At least two independent evidence sources are required.';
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
     or v_settings.automation_enabled is distinct from true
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
     or not v_work.image_checked
     or length(btrim(v_work.headline)) < 12
     or length(btrim(v_work.body)) < 250
     or length(btrim(v_work.seo_title)) < 12
     or length(btrim(v_work.seo_description)) < 60
     or length(btrim(v_work.verification_notes)) < 20
     or jsonb_typeof(v_work.source_citations) is distinct from 'array'
     or jsonb_array_length(v_work.source_citations) < 2
     or (v_work.featured_image_url is not null and (
       nullif(btrim(v_work.featured_image_credit), '') is null
       or nullif(btrim(v_work.featured_image_license), '') is null
     )) then
    raise exception 'Editorial work has not passed every publication readiness requirement.';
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

REVOKE ALL ON FUNCTION public.newsroom_authorize_automated_publication(text,uuid,text,jsonb,timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.newsroom_authorize_automated_publication(text,uuid,text,jsonb,timestamptz)
  TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
