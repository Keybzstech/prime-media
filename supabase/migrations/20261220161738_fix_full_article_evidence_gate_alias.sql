DO $$
DECLARE v text; old text; new text;
BEGIN
 v:=pg_get_functiondef('private.pm_auto_research_gate(uuid,jsonb)'::regprocedure);
 old:='RETURN cardinality(domains)>=1 AND total>=95 AND EXISTS (SELECT 1 FROM jsonb_array_elements(p_evidence->''sources'') x WHERE x->>''evidence_type'' IN (''authorized_article_text'',''authorized_primary_article_text'') AND regexp_count(private.pm_plain_text(x->>''text''), ''[[:alnum:]]+'')>=95);';
 new:='RETURN cardinality(domains)>=1 AND total>=95 AND EXISTS (SELECT 1 FROM jsonb_array_elements(p_evidence->''sources'') AS src(value) WHERE value->>''evidence_type'' IN (''authorized_article_text'',''authorized_primary_article_text'') AND regexp_count(private.pm_plain_text(value->>''text''), ''[[:alnum:]]+'')>=95);';
 IF position(old in v)=0 THEN RAISE EXCEPTION 'Ambiguous evidence source alias patch point missing'; END IF;
 EXECUTE replace(v,old,new);
END $$;