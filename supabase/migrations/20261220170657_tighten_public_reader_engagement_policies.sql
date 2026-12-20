
-- Remove permissive legacy policies that bypassed the intended input constraints.
DROP POLICY IF EXISTS "Visitors can submit comments" ON public.comments;
DROP POLICY IF EXISTS "Anyone can read comments" ON public.comments;
DROP POLICY IF EXISTS "Visitors can submit reactions" ON public.article_reactions;
DROP POLICY IF EXISTS "Anyone can read reactions" ON public.article_reactions;

-- Keep the three supported reaction types while applying the table's visitor-id limits.
DROP POLICY IF EXISTS "Public can add reactions" ON public.article_reactions;
CREATE POLICY "Public can add valid reactions"
ON public.article_reactions
FOR INSERT
TO anon, authenticated
WITH CHECK (
  reaction_type IN ('like','love','wow')
  AND char_length(visitor_id) BETWEEN 10 AND 100
);

-- Public likes and approved comments must belong to complete public articles.
DROP POLICY IF EXISTS "Public insert article likes" ON public.article_likes;
CREATE POLICY "Public insert likes on published articles"
ON public.article_likes
FOR INSERT
TO anon, authenticated
WITH CHECK (
  EXISTS (
    SELECT 1
    FROM public.articles a
    WHERE a.id = article_likes.article_id
      AND a.status = 'published'
      AND a.is_public IS TRUE
      AND a.published_at IS NOT NULL
      AND a.published_at <= now()
      AND length(btrim(coalesce(a.body,''))) > 0
  )
);

DROP POLICY IF EXISTS "Public read article likes" ON public.article_likes;
CREATE POLICY "Public read likes on published articles"
ON public.article_likes
FOR SELECT
TO anon, authenticated
USING (
  EXISTS (
    SELECT 1
    FROM public.articles a
    WHERE a.id = article_likes.article_id
      AND a.status = 'published'
      AND a.is_public IS TRUE
      AND a.published_at IS NOT NULL
      AND a.published_at <= now()
      AND length(btrim(coalesce(a.body,''))) > 0
  )
);

DROP POLICY IF EXISTS "Public read approved comments" ON public.article_comments;
CREATE POLICY "Public read approved comments on published articles"
ON public.article_comments
FOR SELECT
TO anon, authenticated
USING (
  status = 'approved'
  AND EXISTS (
    SELECT 1
    FROM public.articles a
    WHERE a.id = article_comments.article_id
      AND a.status = 'published'
      AND a.is_public IS TRUE
      AND a.published_at IS NOT NULL
      AND a.published_at <= now()
      AND length(btrim(coalesce(a.body,''))) > 0
  )
);

DROP POLICY IF EXISTS "Public submit comments and replies" ON public.article_comments;
CREATE POLICY "Public submit pending comments on published articles"
ON public.article_comments
FOR INSERT
TO anon, authenticated
WITH CHECK (
  status = 'pending'
  AND length(btrim(author_name)) BETWEEN 2 AND 60
  AND length(btrim(comment)) BETWEEN 3 AND 2000
  AND EXISTS (
    SELECT 1
    FROM public.articles a
    WHERE a.id = article_comments.article_id
      AND a.status = 'published'
      AND a.is_public IS TRUE
      AND a.published_at IS NOT NULL
      AND a.published_at <= now()
      AND length(btrim(coalesce(a.body,''))) > 0
  )
  AND (
    parent_id IS NULL
    OR EXISTS (
      SELECT 1
      FROM public.article_comments parent
      WHERE parent.id = article_comments.parent_id
        AND parent.article_id = article_comments.article_id
        AND parent.status = 'approved'
        AND parent.parent_id IS NULL
    )
  )
);

-- Anonymous view tracking must never expose or increment hidden published articles.
DO $migration$
DECLARE
  v_definition text;
BEGIN
  SELECT pg_get_functiondef('public.record_article_view(text,uuid,uuid)'::regprocedure)
  INTO v_definition;

  IF position('AND status = ''published''' IN v_definition) = 0 THEN
    RAISE EXCEPTION 'Expected article-view publication check was not found; migration stopped safely.';
  END IF;

  v_definition := replace(
    v_definition,
    'AND status = ''published''',
    'AND status = ''published'' AND is_public IS TRUE'
  );
  EXECUTE v_definition;
END
$migration$;
