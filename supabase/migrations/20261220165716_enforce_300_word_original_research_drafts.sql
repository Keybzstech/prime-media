
DO $migration$
DECLARE
  v_definition text;
BEGIN
  SELECT pg_get_functiondef('private.pm_auto_research_draft_valid(text,text,jsonb)'::regprocedure)
  INTO v_definition;

  IF position('IF n<250 OR' IN v_definition) = 0 THEN
    RAISE EXCEPTION 'Expected 250-word research draft threshold was not found; migration stopped safely.';
  END IF;

  v_definition := replace(v_definition, 'IF n<250 OR', 'IF n<300 OR');
  EXECUTE v_definition;
END
$migration$;
