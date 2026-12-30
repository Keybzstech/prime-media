
DO $migration$
DECLARE
  v_definition text;
BEGIN
  SELECT pg_get_functiondef('public.record_article_view(text,uuid,uuid)'::regprocedure)
  INTO v_definition;

  v_definition := replace(
    v_definition,
    'AND status = ''published'' AND is_public IS TRUE AND is_public IS TRUE',
    'AND status = ''published'' AND is_public IS TRUE'
  );

  IF position('AND status = ''published'' AND is_public IS TRUE AND is_public IS TRUE' IN v_definition) > 0
     OR position('AND status = ''published'' AND is_public IS TRUE' IN v_definition) = 0 THEN
    RAISE EXCEPTION 'Article view visibility check did not normalize as expected.';
  END IF;

  EXECUTE v_definition;
END
$migration$;
