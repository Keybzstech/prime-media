DO $$
DECLARE
  v text;
  old_gate text := 'IF NOT FOUND OR w.editorial_source_mode IS DISTINCT FROM ''research'' OR NOT private.pm_auto_research_gate(q.id,q.research_evidence) THEN RETURN NULL; END IF;';
  new_gate text := 'IF NOT FOUND OR w.editorial_source_mode NOT IN (''research'',''full_text'') OR NOT private.pm_auto_research_gate(q.id,q.research_evidence) THEN RETURN NULL; END IF;';
  old_mode text := 'w.editorial_source_mode=''research''';
  new_mode text := 'w.editorial_source_mode IN (''research'',''full_text'')';
BEGIN
  v := pg_get_functiondef('private.pm_trusted_payload(uuid)'::regprocedure);
  IF position(old_gate in v)=0 THEN
    RAISE EXCEPTION 'Expected trusted payload gate not found; refusing partial patch';
  END IF;
  EXECUTE replace(v,old_gate,new_gate);

  v := pg_get_functiondef('public.prime_media_process_trusted_publications(integer)'::regprocedure);
  IF position(old_mode in v)=0 THEN
    RAISE EXCEPTION 'Expected research-only publication filter not found; refusing partial patch';
  END IF;
  EXECUTE replace(v,old_mode,new_mode);
  UPDATE public.newsroom_automation_settings
    SET require_featured_image=true, editorial_interval_minutes=2
    WHERE id=1;
END $$;