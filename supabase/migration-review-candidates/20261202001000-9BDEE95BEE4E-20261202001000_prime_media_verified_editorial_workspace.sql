-- Adds the missing editable detailed-work handoff. Nothing is automatically
-- marked fact-checked by Qwen, and no existing story is published on migration.
BEGIN;
CREATE TABLE IF NOT EXISTS private.prime_media_editorial_receipts (
  queue_id uuid PRIMARY KEY,
  work_id uuid NOT NULL,
  revision integer NOT NULL,
  media_id uuid NOT NULL,
  fingerprint text NOT NULL,
  verifier_id uuid NOT NULL,
  verified_at timestamptz NOT NULL DEFAULT now(),
  article_id uuid,
  article_fingerprint text,
  publication_path text,
  handed_off_at timestamptz
);
ALTER TABLE private.prime_media_editorial_receipts ADD COLUMN IF NOT EXISTS article_fingerprint text;
ALTER TABLE private.prime_media_editorial_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.prime_media_editorial_receipts FROM public,anon,authenticated;

-- This feature uses existing administrator sessions, not another password.
CREATE OR REPLACE FUNCTION private.prime_media_require_editorial_admin()
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid := auth.uid();
BEGIN
  IF actor IS NULL OR coalesce(auth.jwt()->>'is_anonymous','false')='true'
    OR NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id=actor AND p.role='admin') THEN
    RAISE EXCEPTION 'Administrator session required' USING ERRCODE='42501';
  END IF;
  RETURN actor;
END; $$;
REVOKE ALL ON FUNCTION private.prime_media_require_editorial_admin() FROM public,anon,authenticated;

-- Exact matching of the verified version, selected media and current source.
CREATE OR REPLACE FUNCTION private.prime_media_work_fingerprint(
  w public.newsroom_editorial_work, q public.newsroom_ingestion_queue, m public.newsroom_verified_media)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path='' AS $$
  SELECT md5(jsonb_build_array(w.id,w.revision,w.headline,w.body,w.summary,w.category,w.seo_title,w.seo_description,w.slug,
    w.source_citations,w.verification_notes,w.facts_checked,w.rights_checked,w.attribution_checked,w.image_checked,
    w.featured_image_url,w.featured_image_alt,w.featured_image_credit,w.featured_image_license,
    q.source_id,q.original_url,q.attribution_text,q.selected_media_id,m.id,m.sha256,m.object_path,m.source_page,m.credit,m.licence,m.licence_url,m.alt_text,m.caption,m.rights_status)::text);
$$;
REVOKE ALL ON FUNCTION private.prime_media_work_fingerprint(public.newsroom_editorial_work,public.newsroom_ingestion_queue,public.newsroom_verified_media) FROM public,anon,authenticated;

-- Escape plain-text editorial content and references before rendering as HTML.
CREATE OR REPLACE FUNCTION private.prime_media_editorial_html(w public.newsroom_editorial_work)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path='' AS $$
  SELECT '<p>'||replace(replace(replace(replace(w.body,'&','&amp;'),'<','&lt;'),'>','&gt;'),E'\n\n','</p><p>')||'</p>'
    ||'<p>Sources:</p><ul>'||coalesce((SELECT string_agg('<li>'||replace(replace(replace(c->>'publisher','&','&amp;'),'<','&lt;'),'>','&gt;')||': '||replace(replace(replace(c->>'url','&','&amp;'),'<','&lt;'),'>','&gt;')||'</li>','' ORDER BY ord) FROM jsonb_array_elements(w.source_citations) WITH ORDINALITY x(c,ord)),'')||'</ul>';
$$;
REVOKE ALL ON FUNCTION private.prime_media_editorial_html(public.newsroom_editorial_work) FROM public,anon,authenticated;
CREATE OR REPLACE FUNCTION private.prime_media_article_fingerprint(a public.articles)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path='' AS $$
  SELECT md5(jsonb_build_array(public.newsroom_article_content_hash(a),a.hero_image_media_id,a.hero_image_alt,a.hero_image_caption,a.hero_image_credit,a.hero_image_license,a.hero_image_source)::text);
$$;
REVOKE ALL ON FUNCTION private.prime_media_article_fingerprint(public.articles) FROM public,anon,authenticated;

CREATE OR REPLACE FUNCTION public.prime_media_get_editorial_workspace(p_queue_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE q public.newsroom_ingestion_queue%ROWTYPE; w public.newsroom_editorial_work%ROWTYPE; m public.newsroom_verified_media%ROWTYPE;
BEGIN
  PERFORM private.prime_media_require_editorial_admin();
  SELECT * INTO q FROM public.newsroom_ingestion_queue WHERE id=p_queue_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Queue item not found'; END IF;
  SELECT * INTO w FROM public.newsroom_editorial_work WHERE queue_id=q.id;
  SELECT * INTO m FROM public.newsroom_verified_media WHERE id=q.selected_media_id;
  RETURN jsonb_build_object('work',CASE WHEN w.id IS NULL THEN NULL ELSE to_jsonb(w) END,
    'media',CASE WHEN m.id IS NULL THEN NULL ELSE jsonb_build_object('id',m.id,'title',m.title,'credit',m.credit,'caption',m.caption,'rights_status',m.rights_status,'verified',private.prime_media_media_is_verified(m.id)) END,
    'source_url',q.original_url,'linked_article_id',q.published_article_id,'review_status',q.review_status,
    'editable',q.review_status IN ('pending','approved') AND (q.published_article_id IS NULL OR EXISTS(SELECT 1 FROM private.prime_media_editorial_receipts r JOIN public.articles a ON a.id=r.article_id JOIN public.article_editorial_workflow f ON f.article_id=a.id::text WHERE r.queue_id=q.id AND a.id=q.published_article_id AND a.status='draft' AND f.status IN ('draft','changes_requested','pending_review'))),
    'verified_receipt',EXISTS(SELECT 1 FROM private.prime_media_editorial_receipts r WHERE r.queue_id=q.id AND r.fingerprint=private.prime_media_work_fingerprint(w,q,m)));
END; $$;
REVOKE ALL ON FUNCTION public.prime_media_get_editorial_workspace(uuid) FROM public,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.prime_media_get_editorial_workspace(uuid) TO authenticated;

-- Draft edits invalidate old verification. Explicitly recording actual factual,
-- rights, attribution and image checks is a separate action from publication.
CREATE OR REPLACE FUNCTION public.prime_media_save_editorial_workspace(
  p_queue_id uuid,p_expected_revision integer,p_fields jsonb,p_verified boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid := private.prime_media_require_editorial_admin();
  q public.newsroom_ingestion_queue%ROWTYPE; w public.newsroom_editorial_work%ROWTYPE; m public.newsroom_verified_media%ROWTYPE;
  citations jsonb; domains integer; notes text; cat text; image_url text; image_license text;
  linked public.articles%ROWTYPE; receipt private.prime_media_editorial_receipts%ROWTYPE;
BEGIN
  IF jsonb_typeof(p_fields) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Editorial fields are required'; END IF;
  SELECT * INTO q FROM public.newsroom_ingestion_queue WHERE id=p_queue_id FOR UPDATE;
  IF NOT FOUND OR q.review_status NOT IN ('pending','approved') THEN
    RAISE EXCEPTION 'Only non-rejected stories can be edited here';
  END IF;
  IF q.published_article_id IS NOT NULL THEN
    SELECT * INTO receipt FROM private.prime_media_editorial_receipts WHERE queue_id=q.id AND article_id=q.published_article_id FOR UPDATE;
    SELECT * INTO linked FROM public.articles WHERE id=q.published_article_id FOR UPDATE;
    IF receipt.queue_id IS NULL OR linked.status IS DISTINCT FROM 'draft' OR NOT EXISTS(SELECT 1 FROM public.article_editorial_workflow f WHERE f.article_id=linked.id::text AND f.status IN ('draft','changes_requested','pending_review')) THEN
      RAISE EXCEPTION 'Only editable drafts created by the verified handoff can be revised here; cancel existing approval or scheduling first';
    END IF;
  END IF;
  IF NOT EXISTS(SELECT 1 FROM public.newsroom_news_sources s WHERE s.id=q.source_id AND s.enabled AND s.usage_permission='approved') THEN
    RAISE EXCEPTION 'Source is no longer approved';
  END IF;
  IF (SELECT count(*) FROM public.newsroom_editorial_work WHERE queue_id=q.id)>1 THEN RAISE EXCEPTION 'Duplicate editorial work records require reconciliation'; END IF;
  SELECT * INTO w FROM public.newsroom_editorial_work WHERE queue_id=q.id FOR UPDATE;
  IF coalesce(w.revision,0) IS DISTINCT FROM p_expected_revision THEN RAISE EXCEPTION 'Editorial revision changed; reload before saving'; END IF;
  cat:=p_fields->>'category'; notes:=btrim(coalesce(p_fields->>'verification_notes','')); citations:=p_fields->'source_citations';
  IF cat IS NULL OR cat NOT IN ('Sports','Technology','Health','Politics','Business','News','Entertainment') THEN RAISE EXCEPTION 'Choose a valid category'; END IF;
  IF jsonb_typeof(citations) IS DISTINCT FROM 'array' OR jsonb_array_length(citations)>20 THEN RAISE EXCEPTION 'Provide at most 20 structured citations'; END IF;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(citations) c WHERE nullif(btrim(c->>'publisher'),'') IS NULL OR coalesce(c->>'url','') !~ '^https://[A-Za-z0-9][A-Za-z0-9.-]+(/[^[:space:]]*)?$') THEN RAISE EXCEPTION 'Citations require publisher names and valid HTTPS links'; END IF;
  IF length(coalesce(p_fields->>'headline','')) NOT BETWEEN 1 AND 180 OR length(coalesce(p_fields->>'body',''))>60000 OR length(notes)>12000 THEN RAISE EXCEPTION 'Editorial field length invalid'; END IF;
  IF q.selected_media_id IS NOT NULL AND private.prime_media_media_is_verified(q.selected_media_id) THEN
    SELECT * INTO m FROM public.newsroom_verified_media WHERE id=q.selected_media_id;
    image_url:='https://lmvvilcrnbjezzltgegz.supabase.co/storage/v1/object/public/news-images/'||m.object_path;
    image_license:=m.licence||' — '||m.licence_url;
  END IF;
  IF p_verified IS TRUE THEN
    SELECT count(DISTINCT regexp_replace(lower(split_part(c->>'url','/',3)),'^www\.','')) INTO domains FROM jsonb_array_elements(citations) c;
    IF p_fields->>'facts_checked' IS DISTINCT FROM 'true' OR p_fields->>'rights_checked' IS DISTINCT FROM 'true'
      OR p_fields->>'attribution_checked' IS DISTINCT FROM 'true' OR p_fields->>'image_checked' IS DISTINCT FROM 'true'
      OR domains<2 OR length(notes)<30 OR m.id IS NULL OR nullif(btrim(q.attribution_text),'') IS NULL
      OR q.original_url NOT LIKE 'https://%' OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(citations) c WHERE c->>'url'=q.original_url)
      OR length(btrim(coalesce(p_fields->>'headline','')))<12
      OR (SELECT count(*) FROM regexp_matches(coalesce(p_fields->>'body',''),'\S+','g'))<100
      OR length(btrim(coalesce(p_fields->>'summary','')))<40
      OR length(btrim(coalesce(p_fields->>'seo_title','')))<15
      OR length(btrim(coalesce(p_fields->>'seo_description','')))<70 THEN
      RAISE EXCEPTION 'Verified work requires all four actual checks, two publisher hosts including original attribution, detailed notes, 100 words, SEO and verified selected media';
    END IF;
  END IF;
  IF w.id IS NULL THEN
    INSERT INTO public.newsroom_editorial_work(queue_id,headline,body,summary,category,seo_title,seo_description,slug,
      featured_image_url,featured_image_alt,featured_image_credit,featured_image_license,verification_notes,source_citations,
      facts_checked,rights_checked,attribution_checked,image_checked,editorial_status,revision,edited_by)
    VALUES(q.id,btrim(p_fields->>'headline'),coalesce(p_fields->>'body',''),left(coalesce(p_fields->>'summary',''),2000),cat,
      left(coalesce(p_fields->>'seo_title',''),180),left(coalesce(p_fields->>'seo_description',''),500),'story-'||q.id::text,
      image_url,m.alt_text,m.credit,image_license,notes,citations,
      coalesce(p_verified,false),coalesce(p_verified,false),coalesce(p_verified,false),coalesce(p_verified,false),
      CASE WHEN p_verified THEN 'ready_for_publication' ELSE 'editing' END,1,actor) RETURNING * INTO w;
  ELSE
    UPDATE public.newsroom_editorial_work SET headline=btrim(p_fields->>'headline'),body=coalesce(p_fields->>'body',''),
      summary=left(coalesce(p_fields->>'summary',''),2000),category=cat,seo_title=left(coalesce(p_fields->>'seo_title',''),180),
      seo_description=left(coalesce(p_fields->>'seo_description',''),500),featured_image_url=image_url,
      featured_image_alt=m.alt_text,featured_image_credit=m.credit,featured_image_license=image_license,
      verification_notes=notes,source_citations=citations,facts_checked=coalesce(p_verified,false),rights_checked=coalesce(p_verified,false),
      attribution_checked=coalesce(p_verified,false),image_checked=coalesce(p_verified,false),
      editorial_status=CASE WHEN p_verified THEN 'ready_for_publication' ELSE 'editing' END,
      revision=revision+1,edited_by=actor,updated_at=now(),submitted_at=CASE WHEN p_verified THEN now() ELSE NULL END
    WHERE id=w.id RETURNING * INTO w;
  END IF;
  DELETE FROM private.prime_media_editorial_receipts WHERE queue_id=q.id AND article_id IS NULL;
  IF p_verified THEN
    IF (public.newsroom_check_editorial_readiness(w.id)->>'ready') IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Database readiness check did not pass'; END IF;
    IF linked.id IS NULL THEN
      INSERT INTO private.prime_media_editorial_receipts(queue_id,work_id,revision,media_id,fingerprint,verifier_id)
      VALUES(q.id,w.id,w.revision,m.id,private.prime_media_work_fingerprint(w,q,m),actor);
    ELSE
      UPDATE public.articles SET title=w.headline,body=private.prime_media_editorial_html(w),category=w.category,summary=w.summary,excerpt=w.summary,
        seo_title=w.seo_title,seo_description=w.seo_description,hero_image=w.featured_image_url,featured_image=NULL,
        hero_image_media_id=m.id,hero_image_alt=m.alt_text,hero_image_caption=m.caption,hero_image_credit=m.credit,hero_image_license=w.featured_image_license,
        hero_image_source=m.source_page,updated_at=now() WHERE id=linked.id AND status='draft' RETURNING * INTO linked;
      UPDATE public.article_editorial_workflow SET status='changes_requested',reviewed_by=NULL,reviewed_at=NULL,scheduled_at=NULL,review_note='Verified editorial revision changed',updated_at=now() WHERE article_id=linked.id::text;
      UPDATE private.prime_media_editorial_receipts SET work_id=w.id,revision=w.revision,media_id=m.id,fingerprint=private.prime_media_work_fingerprint(w,q,m),verifier_id=actor,verified_at=now(),article_fingerprint=private.prime_media_article_fingerprint(linked) WHERE queue_id=q.id;
    END IF;
  END IF;
  UPDATE public.newsroom_ingestion_queue SET research_editorial_done=true,research_editorial_due_at=NULL,research_editorial_error=NULL,updated_at=now() WHERE id=q.id;
  RETURN jsonb_build_object('ok',true,'work',to_jsonb(w),'verified',coalesce(p_verified,false));
END; $$;
REVOKE ALL ON FUNCTION public.prime_media_save_editorial_workspace(uuid,integer,jsonb,boolean) FROM public,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.prime_media_save_editorial_workspace(uuid,integer,jsonb,boolean) TO authenticated;

-- Separate system authorization ledger: no fabricated human reviewer fields.
CREATE TABLE IF NOT EXISTS public.newsroom_system_publication_approvals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), article_id text NOT NULL, source_queue_id uuid NOT NULL,
  content_hash text NOT NULL, policy_version text NOT NULL, evidence jsonb NOT NULL,
  authorised_at timestamptz NOT NULL DEFAULT now(), revoked_at timestamptz,revoke_reason text,
  published_at timestamptz,created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.newsroom_system_publication_approvals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.newsroom_system_publication_approvals FROM public,anon,authenticated;
GRANT SELECT ON public.newsroom_system_publication_approvals TO service_role;

-- Handoff processes only a fingerprinted verification receipt, never a Qwen
-- response or a research lead. A live opt-in flag in the worker controls use.
CREATE OR REPLACE FUNCTION public.prime_media_handoff_verified_editorial(p_queue_id uuid,p_allow_system_publication boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE q public.newsroom_ingestion_queue%ROWTYPE; w public.newsroom_editorial_work%ROWTYPE; m public.newsroom_verified_media%ROWTYPE;
  r private.prime_media_editorial_receipts%ROWTYPE; s public.newsroom_automation_settings%ROWTYPE; a public.articles%ROWTYPE;
  article_id_value uuid; article_body text; article_hash text; system_id uuid;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Service role required' USING ERRCODE='42501'; END IF;
  SELECT * INTO s FROM public.newsroom_automation_settings WHERE id=1 FOR SHARE;
  IF NOT FOUND OR NOT s.editorial_auto_enabled OR s.publishing_mode NOT IN ('manual','automatic') OR s.approval_mode<>s.publishing_mode THEN
    RAISE EXCEPTION 'Publishing configuration is inconsistent';
  END IF;
  SELECT * INTO q FROM public.newsroom_ingestion_queue WHERE id=p_queue_id FOR UPDATE;
  IF NOT FOUND OR q.review_status NOT IN ('pending','approved') THEN RAISE EXCEPTION 'Eligible queue item required'; END IF;
  IF q.published_article_id IS NOT NULL THEN RETURN jsonb_build_object('ok',true,'already_linked',true,'article_id',q.published_article_id,'published',false); END IF;
  SELECT * INTO r FROM private.prime_media_editorial_receipts WHERE queue_id=q.id FOR UPDATE;
  IF NOT FOUND OR r.article_id IS NOT NULL THEN RAISE EXCEPTION 'A current unconsumed verification receipt is required'; END IF;
  SELECT * INTO w FROM public.newsroom_editorial_work WHERE id=r.work_id AND queue_id=q.id FOR UPDATE;
  SELECT * INTO m FROM public.newsroom_verified_media WHERE id=q.selected_media_id FOR SHARE;
  IF w.id IS NULL OR w.editorial_status<>'ready_for_publication' OR w.revision<>r.revision OR m.id IS NULL OR m.id<>r.media_id
    OR NOT private.prime_media_media_is_verified(m.id) OR private.prime_media_work_fingerprint(w,q,m) IS DISTINCT FROM r.fingerprint
    OR (public.newsroom_check_editorial_readiness(w.id)->>'ready') IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Verified editorial version or photograph changed'; END IF;
  PERFORM 1 FROM public.newsroom_news_sources n WHERE n.id=q.source_id AND n.enabled AND n.usage_permission='approved' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Original source permission changed'; END IF;
  -- Keep the established strict automated reuse gate. Verification of original
  -- writing alone does not establish a publisher's full-text reuse permission.
  IF s.publishing_mode='automatic' AND (p_allow_system_publication IS DISTINCT FROM true OR NOT s.automation_enabled OR q.full_text_permission IS DISTINCT FROM 'approved'
     OR NOT EXISTS(SELECT 1 FROM public.newsroom_news_sources n WHERE n.id=q.source_id
       AND EXISTS(SELECT 1 FROM regexp_split_to_table(coalesce(n.notes,''),E'\\r?\\n') line WHERE upper(btrim(line))='FULL_TEXT_REUSE_APPROVED')
       AND coalesce(n.notes,'') ~* 'Rights evidence URL:[[:blank:]]*https://[^[:space:]]+')) THEN
    RETURN jsonb_build_object('ok',false,'held',true,'reason','Automatic publication requires validated server opt-in, enabled automation and documented source reuse permission');
  END IF;
  article_body:=private.prime_media_editorial_html(w);
  INSERT INTO public.articles(id,title,slug,category,summary,excerpt,body,seo_title,seo_description,author_name,author_id,
    hero_image,hero_image_alt,hero_image_caption,hero_image_credit,hero_image_license,hero_image_source,hero_image_media_id,featured,breaking,status,published_at)
  VALUES(gen_random_uuid(),w.headline,'story-'||q.id::text,w.category,w.summary,w.summary,article_body,w.seo_title,w.seo_description,
    'The Prime Media Editorial Desk',r.verifier_id,w.featured_image_url,m.alt_text,m.caption,m.credit,w.featured_image_license,m.source_page,m.id,false,false,'draft',NULL)
  RETURNING * INTO a;
  article_id_value:=a.id;
  INSERT INTO public.article_editorial_workflow(article_id,status) VALUES(a.id::text,'draft') ON CONFLICT(article_id) DO NOTHING;
  UPDATE public.newsroom_ingestion_queue SET published_article_id=a.id,updated_at=now() WHERE id=q.id AND published_article_id IS NULL;
  UPDATE private.prime_media_editorial_receipts SET article_id=a.id,article_fingerprint=private.prime_media_article_fingerprint(a),publication_path=s.publishing_mode,handed_off_at=now() WHERE queue_id=q.id;
  IF s.publishing_mode='manual' THEN RETURN jsonb_build_object('ok',true,'article_id',a.id,'published',false,'authorization','human_required'); END IF;
  -- System mode: use the existing content hash stamp and publication triggers.
  -- The verified version is published atomically; no human approval is forged.
  article_hash:=public.newsroom_article_content_hash(a);
  INSERT INTO public.newsroom_system_publication_approvals(article_id,source_queue_id,content_hash,policy_version,evidence)
  VALUES(a.id::text,q.id,article_hash,'verified-editorial-handoff-v1',jsonb_build_object('verifier',r.verifier_id,'verified_at',r.verified_at,'method','explicit independent editorial verification receipt','work_revision',r.revision,'source_citations',w.source_citations,'media_id',m.id)) RETURNING id INTO system_id;
  UPDATE public.article_editorial_workflow SET status='approved',reviewed_by=NULL,reviewed_at=NULL,review_note='System authorization: verified editorial receipt',updated_at=now() WHERE article_id=a.id::text AND status='draft';
  IF NOT EXISTS(SELECT 1 FROM public.article_editorial_workflow f WHERE f.article_id=a.id::text AND f.status='approved' AND f.approved_content_hash=article_hash AND f.reviewed_by IS NULL) THEN
    RAISE EXCEPTION 'Existing approval trigger did not stamp the system-authorized content';
  END IF;
  UPDATE public.articles SET status='published',published_at=now() WHERE id=a.id AND status='draft';
  IF NOT FOUND THEN RAISE EXCEPTION 'System publication failed'; END IF;
  UPDATE public.article_editorial_workflow SET status='published',scheduled_at=NULL,updated_at=now() WHERE article_id=a.id::text AND status='approved';
  UPDATE public.newsroom_system_publication_approvals SET published_at=now() WHERE id=system_id;
  RETURN jsonb_build_object('ok',true,'article_id',a.id,'published',true,'authorization','system','approval_id',system_id);
END; $$;
REVOKE ALL ON FUNCTION public.prime_media_handoff_verified_editorial(uuid,boolean) FROM public,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.prime_media_handoff_verified_editorial(uuid,boolean) TO service_role;

-- Bounded scheduler selection; only unconsumed verified revisions are eligible.
CREATE OR REPLACE FUNCTION public.prime_media_next_verified_editorial()
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE next_id uuid;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Service role required' USING ERRCODE='42501'; END IF;
  SELECT r.queue_id INTO next_id FROM private.prime_media_editorial_receipts r
    JOIN public.newsroom_ingestion_queue q ON q.id=r.queue_id
    JOIN public.newsroom_editorial_work w ON w.id=r.work_id AND w.revision=r.revision
    JOIN public.newsroom_verified_media m ON m.id=r.media_id AND m.id=q.selected_media_id
    JOIN public.newsroom_news_sources n ON n.id=q.source_id AND n.enabled AND n.usage_permission='approved'
    JOIN public.newsroom_automation_settings s ON s.id=1
    WHERE r.article_id IS NULL AND q.published_article_id IS NULL AND q.review_status IN ('pending','approved')
      AND w.editorial_status='ready_for_publication' AND r.fingerprint=private.prime_media_work_fingerprint(w,q,m)
      AND private.prime_media_media_is_verified(m.id) AND s.editorial_auto_enabled AND s.approval_mode=s.publishing_mode
      AND (s.publishing_mode='manual' OR (s.publishing_mode='automatic' AND s.automation_enabled AND q.full_text_permission='approved'
        AND EXISTS(SELECT 1 FROM regexp_split_to_table(coalesce(n.notes,''),E'\\r?\\n') line WHERE upper(btrim(line))='FULL_TEXT_REUSE_APPROVED')
        AND coalesce(n.notes,'') ~* 'Rights evidence URL:[[:blank:]]*https://[^[:space:]]+'))
    ORDER BY r.verified_at LIMIT 1;
  RETURN next_id;
END; $$;
REVOKE ALL ON FUNCTION public.prime_media_next_verified_editorial() FROM public,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.prime_media_next_verified_editorial() TO service_role;
-- When this new workflow is used, any later article/media/work edit invalidates
-- the verified snapshot. Existing published legacy records are not changed.
CREATE OR REPLACE FUNCTION private.prime_media_guard_editorial_receipt()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE q public.newsroom_ingestion_queue%ROWTYPE; w public.newsroom_editorial_work%ROWTYPE; m public.newsroom_verified_media%ROWTYPE; r private.prime_media_editorial_receipts%ROWTYPE;
BEGIN
  IF NEW.status IS DISTINCT FROM 'published' THEN RETURN NEW; END IF;
  IF TG_OP='UPDATE' THEN
    IF OLD.status='published' AND private.prime_media_article_fingerprint(OLD)=private.prime_media_article_fingerprint(NEW) THEN RETURN NEW; END IF;
  END IF;
  SELECT * INTO q FROM public.newsroom_ingestion_queue WHERE published_article_id=NEW.id LIMIT 1;
  IF NOT FOUND THEN RETURN NEW; END IF;
  SELECT * INTO r FROM private.prime_media_editorial_receipts WHERE queue_id=q.id;
  IF NOT FOUND THEN RETURN NEW; END IF;
  SELECT * INTO w FROM public.newsroom_editorial_work WHERE id=r.work_id;
  SELECT * INTO m FROM public.newsroom_verified_media WHERE id=q.selected_media_id;
  IF r.article_id IS DISTINCT FROM NEW.id OR r.article_fingerprint IS DISTINCT FROM private.prime_media_article_fingerprint(NEW)
    OR w.editorial_status IS DISTINCT FROM 'ready_for_publication' OR r.fingerprint IS DISTINCT FROM private.prime_media_work_fingerprint(w,q,m)
    OR NOT private.prime_media_media_is_verified(m.id)
    OR NOT EXISTS(SELECT 1 FROM public.newsroom_news_sources n WHERE n.id=q.source_id AND n.enabled AND n.usage_permission='approved') THEN
    RAISE EXCEPTION 'Publication blocked: verified editorial snapshot changed; re-verify in Detailed Editorial Workspace';
  END IF;
  RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION private.prime_media_guard_editorial_receipt() FROM public,anon,authenticated;
DROP TRIGGER IF EXISTS prime_media_guard_editorial_receipt ON public.articles;
CREATE TRIGGER prime_media_guard_editorial_receipt BEFORE INSERT OR UPDATE ON public.articles FOR EACH ROW EXECUTE FUNCTION private.prime_media_guard_editorial_receipt();
NOTIFY pgrst,'reload schema';
COMMIT;
