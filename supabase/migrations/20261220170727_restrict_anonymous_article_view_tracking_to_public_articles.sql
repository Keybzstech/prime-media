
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
