
-- The former attributed-primary-only preparation lane cannot satisfy the
-- mandatory two-independent-publisher / 300-word automatic evidence gate.
-- Keep the RPC signatures for compatibility, but do not promote one-source
-- material to candidate_ready or attempt local drafting from it.
CREATE OR REPLACE FUNCTION public.prime_media_prepare_blog_candidates(p_limit integer DEFAULT 2)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE='42501';
  END IF;
  RETURN 0;
END
$function$;

CREATE OR REPLACE FUNCTION public.prime_media_enrich_blog_candidate(p_queue_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE='42501';
  END IF;
  RETURN false;
END
$function$;
