-- Prime Media: Admin/Subadmin authenticated local AI device management.
-- Additive and idempotent. Existing queue jobs and worker tokens are preserved.

ALTER TABLE private.local_ai_workers
  ADD COLUMN IF NOT EXISTS created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL;

-- Replace bootstrap-only registration with a creator-bound RPC. The Edge Function
-- verifies the user's Supabase JWT and profile role before calling this RPC.
DROP FUNCTION IF EXISTS public.prime_media_register_local_ai_worker(text, text);

CREATE OR REPLACE FUNCTION public.prime_media_register_local_ai_worker(
  p_worker_name text,
  p_token_hash text,
  p_created_by uuid
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE v_worker_id uuid;
BEGIN
  IF p_created_by IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.profiles p
     WHERE p.id = p_created_by
       AND lower(p.role::text) IN ('admin', 'subadmin')
  ) THEN
    RAISE EXCEPTION 'Admin or Subadmin account required' USING ERRCODE = '42501';
  END IF;
  IF length(trim(coalesce(p_worker_name, ''))) < 2 OR length(p_worker_name) > 120 THEN
    RAISE EXCEPTION 'Invalid worker name';
  END IF;
  IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'Invalid worker token hash';
  END IF;
  INSERT INTO private.local_ai_workers(worker_name, token_hash, created_by)
  VALUES (trim(p_worker_name), p_token_hash, p_created_by)
  RETURNING worker_id INTO v_worker_id;
  RETURN v_worker_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.prime_media_list_local_ai_workers()
RETURNS TABLE(
  worker_id uuid, worker_name text, active boolean, created_at timestamptz,
  last_seen_at timestamptz, revoked_at timestamptz, created_by uuid
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT w.worker_id, w.worker_name, w.active, w.created_at,
         w.last_seen_at, w.revoked_at, w.created_by
    FROM private.local_ai_workers w
   ORDER BY w.created_at DESC;
$function$;

CREATE OR REPLACE FUNCTION public.prime_media_revoke_local_ai_worker(p_worker_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE v_count integer;
BEGIN
  UPDATE private.local_ai_workers
     SET active = false, revoked_at = pg_catalog.now()
   WHERE worker_id = p_worker_id AND active = true;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count = 1;
END;
$function$;

REVOKE ALL ON FUNCTION public.prime_media_register_local_ai_worker(text, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.prime_media_list_local_ai_workers() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.prime_media_revoke_local_ai_worker(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prime_media_register_local_ai_worker(text, text, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.prime_media_list_local_ai_workers() TO service_role;
GRANT EXECUTE ON FUNCTION public.prime_media_revoke_local_ai_worker(uuid) TO service_role;
