-- Prime Media: grant the public API role the narrowly scoped account-status
-- predicate required by the restrictive public-visibility policy.
-- The function returns only a boolean, is SECURITY DEFINER, and pins an empty
-- search_path. It returns false for anonymous callers because auth.uid() is NULL.
-- This does not grant access to staff tables or disable article RLS.

BEGIN;

DO $preflight$
DECLARE
  v_function_oid oid;
  v_security_definer boolean;
  v_configuration text[];
BEGIN
  SELECT p.oid, p.prosecdef, p.proconfig
    INTO v_function_oid, v_security_definer, v_configuration
  FROM pg_catalog.pg_proc p
  JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = 'newsroom_account_is_active'
    AND pg_catalog.pg_get_function_identity_arguments(p.oid) = '';

  IF v_function_oid IS NULL THEN
    RAISE EXCEPTION 'Required function public.newsroom_account_is_active() is missing.';
  END IF;

  IF v_security_definer IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Refusing to grant anonymous execution: newsroom_account_is_active() is not SECURITY DEFINER.';
  END IF;

  IF NOT COALESCE(v_configuration @> ARRAY['search_path=""']::text[], false) THEN
    RAISE EXCEPTION 'Refusing to grant anonymous execution: newsroom_account_is_active() must pin an empty search_path.';
  END IF;
END;
$preflight$;

-- Remove any inherited PUBLIC grant, then grant only the explicit API roles.
REVOKE ALL ON FUNCTION public.newsroom_account_is_active() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.newsroom_account_is_active() FROM anon;
GRANT EXECUTE ON FUNCTION public.newsroom_account_is_active() TO anon, authenticated;

COMMIT;
