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
    IF v_body_word_count < 300 THEN
      RAISE EXCEPTION 'Editorial action blocked: article requires at least 300 words (currently %)', v_body_word_count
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
$function$
;

