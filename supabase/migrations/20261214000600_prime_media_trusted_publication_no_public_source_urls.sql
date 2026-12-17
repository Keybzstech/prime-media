BEGIN;

-- New trusted-source articles retain publisher attribution but never place a
-- standalone Sources section or raw source URLs in the public article body.
-- Existing published articles are not rewritten: their existing public renderer
-- already strips legacy Sources/References sections. The legacy body function is
-- retained privately so existing system-approval fingerprints remain valid.

DO $preflight$
BEGIN
  IF to_regprocedure('private.pm_trusted_payload(uuid)') IS NULL
     OR to_regprocedure('private.pm_trusted_escape(text)') IS NULL
     OR to_regprocedure('private.pm_trusted_body(jsonb)') IS NULL
     OR to_regprocedure('private.pm_trusted_approval_current(public.articles,jsonb,uuid)') IS NULL
     OR to_regprocedure('private.pm_trusted_convert(uuid)') IS NULL
     OR to_regclass('public.newsroom_system_publication_approvals') IS NULL THEN
    RAISE EXCEPTION 'Trusted-source publication contract is incomplete. Inspect the live functions and migration history before applying this migration.';
  END IF;
END;
$preflight$;

-- Preserve the exact legacy body format for integrity checks on articles that
-- were converted before this migration. This helper is never granted to API roles.
CREATE OR REPLACE FUNCTION private.pm_trusted_body_legacy(p jsonb)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $function$
  SELECT '<p><em>' ||
    CASE WHEN p->>'kind'='rss_brief'
      THEN 'AI-assisted news brief based on the cited publisher’s RSS report; not independently verified.'
      ELSE 'AI-assisted report based on the cited sources; not independently verified.'
    END || '</em></p><p>' ||
    replace(private.pm_trusted_escape(p->>'text'), E'\n\n', '</p><p>') ||
    '</p><p>Sources:</p><ul>' ||
    coalesce((
      SELECT string_agg(
        '<li>' || private.pm_trusted_escape(c->>'publisher') ||
        ': <a href="' || private.pm_trusted_escape(c->>'url') || '">' ||
        private.pm_trusted_escape(c->>'url') || '</a></li>',
        '' ORDER BY ord
      )
      FROM jsonb_array_elements(p->'citations') WITH ORDINALITY x(c,ord)
    ), '') || '</ul>';
$function$;

-- Remove any trailing source list and raw URLs from the generated body text.
-- Publisher names remain as concise inline attribution in the opening note.
CREATE OR REPLACE FUNCTION private.pm_trusted_public_text(p_text text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $function$
  SELECT btrim(regexp_replace(
    regexp_replace(
      coalesce(p_text,''),
      E'(^|\\n)[[:space:]]*(sources?|references|source links)[[:space:]]*:?[[:space:]]*(.|\\n)*$',
      '',
      'i'
    ),
    'https?://[^[:space:]<>]+',
    '[link omitted]',
    'gi'
  ));
$function$;

CREATE OR REPLACE FUNCTION private.pm_trusted_body(p jsonb)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $function$
  SELECT '<p><em>' ||
    CASE WHEN p->>'kind'='rss_brief'
      THEN 'AI-assisted news brief based on reporting by '
      ELSE 'AI-assisted report based on reporting by '
    END ||
    coalesce((
      SELECT string_agg(DISTINCT private.pm_trusted_escape(c->>'publisher'), ', ')
      FROM jsonb_array_elements(p->'citations') x(c)
      WHERE nullif(btrim(c->>'publisher'),'') IS NOT NULL
    ), 'the cited publisher') ||
    '; not independently verified.</em></p><p>' ||
    replace(private.pm_trusted_escape(private.pm_trusted_public_text(p->>'text')), E'\n\n', '</p><p>') ||
    '</p>';
$function$;

-- Preserve approval validity for already converted legacy articles while making
-- all new conversions use the new body function above. The article content hash,
-- source-input hash, current source checks and queue/article linkage are unchanged.
CREATE OR REPLACE FUNCTION private.pm_trusted_approval_current(
  a public.articles,
  e jsonb,
  p_queue uuid
)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  p jsonb;
BEGIN
  p := private.pm_trusted_payload(p_queue);
  RETURN coalesce(
    p IS NOT NULL
    AND e->>'method'='trusted_source_attribution'
    AND e->>'input_hash'=p->>'input_hash'
    AND e->>'article_hash'=private.pm_trusted_article_hash(a)
    AND a.title=p->>'headline'
    AND (
      a.body=private.pm_trusted_body(p)
      OR a.body=private.pm_trusted_body_legacy(p)
    )
    AND a.author_name=p->>'byline'
    AND a.hero_image IS NOT DISTINCT FROM p->>'image'
    AND EXISTS (
      SELECT 1 FROM public.newsroom_ingestion_queue q
      WHERE q.id=p_queue AND q.published_article_id::text=a.id::text
    ),
    false
  );
END;
$function$;

REVOKE ALL ON FUNCTION private.pm_trusted_body_legacy(jsonb) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION private.pm_trusted_public_text(text) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION private.pm_trusted_body(jsonb) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION private.pm_trusted_approval_current(public.articles,jsonb,uuid) FROM PUBLIC,anon,authenticated,service_role;

COMMENT ON FUNCTION private.pm_trusted_body(jsonb) IS
  'Builds trusted-source article copy with concise inline publisher attribution; never exposes a public Sources section or raw source URLs.';

NOTIFY pgrst,'reload schema';
COMMIT;
