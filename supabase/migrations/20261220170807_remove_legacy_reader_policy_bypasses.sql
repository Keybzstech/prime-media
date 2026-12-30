
-- Remove older permissive policies that OR-bypass the new public-article checks.
DROP POLICY IF EXISTS "Public can insert likes" ON public.article_likes;
DROP POLICY IF EXISTS "Public can read likes" ON public.article_likes;
DROP POLICY IF EXISTS "Public can insert new pending comments" ON public.article_comments;
DROP POLICY IF EXISTS "Public can read approved comments" ON public.article_comments;
