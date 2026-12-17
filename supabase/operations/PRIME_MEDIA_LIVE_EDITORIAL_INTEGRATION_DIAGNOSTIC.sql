-- PRIME MEDIA: live editorial integration diagnostic (READ ONLY)
-- Run in Supabase SQL Editor. This script performs SELECTs only.
-- It does not create, update, delete, or alter any production object.

-- 1. Relevant table/column contracts and RLS state.
SELECT
  c.table_name,
  c.column_name,
  c.data_type,
  c.udt_name,
  c.is_nullable,
  c.column_default,
  t.relrowsecurity AS rls_enabled,
  t.relforcerowsecurity AS rls_forced,
  pg_catalog.pg_get_userbyid(t.relowner) AS table_owner
FROM information_schema.columns c
LEFT JOIN pg_catalog.pg_class t
  ON t.oid = pg_catalog.to_regclass(format('%I.%I', c.table_schema, c.table_name))
WHERE c.table_schema = 'public'
  AND c.table_name IN (
    'profiles',
    'articles',
    'newsroom_ingestion_queue',
    'newsroom_news_sources',
    'newsroom_editorial_work',
    'newsroom_editorial_revisions',
    'newsroom_editorial_claim_reviews',
    'newsroom_editorial_claim_review_audit',
    'newsroom_editorial_audit_events',
    'newsroom_staff_permissions',
    'newsroom_editorial_assignments'
  )
ORDER BY c.table_name, c.ordinal_position;

-- 2. Exact definitions and execution privileges for relevant RPCs.
SELECT
  p.proname AS function_name,
  pg_catalog.pg_get_function_identity_arguments(p.oid) AS arguments,
  pg_catalog.pg_get_userbyid(p.proowner) AS owner,
  p.prosecdef AS security_definer,
  p.proconfig AS function_settings,
  pg_catalog.pg_get_functiondef(p.oid) AS definition,
  COALESCE(
    array_agg(
      DISTINCT (acl.grantee::regrole)::text || '=' || acl.privilege_type
    ) FILTER (WHERE acl.grantee IS NOT NULL),
    ARRAY[]::text[]
  ) AS privileges
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
LEFT JOIN LATERAL pg_catalog.aclexplode(
  COALESCE(p.proacl, pg_catalog.acldefault('f', p.proowner))
) acl ON true
WHERE n.nspname = 'public'
  AND p.proname IN (
    'newsroom_editorial_queue',
    'newsroom_editorial_manage',
    'newsroom_unpublish_article',
    'newsroom_staff_permissions_list',
    'newsroom_staff_permissions_set',
    'newsroom_convert_approved_to_draft_with_media',
    'newsroom_authorize_automated_publication',
    'newsroom_check_editorial_readiness',
    'newsroom_record_editorial_audit_event',
    'newsroom_validate_system_publication_approval_rights'
  )
GROUP BY p.oid, p.proname, p.proowner, p.prosecdef, p.proconfig
ORDER BY p.proname, arguments;

-- 3. RLS policies on relevant newsroom tables.
SELECT
  schemaname,
  tablename,
  policyname,
  roles,
  cmd,
  qual,
  with_check
FROM pg_catalog.pg_policies
WHERE schemaname = 'public'
  AND tablename IN (
    'profiles',
    'articles',
    'newsroom_ingestion_queue',
    'newsroom_news_sources',
    'newsroom_editorial_work',
    'newsroom_editorial_revisions',
    'newsroom_editorial_claim_reviews',
    'newsroom_editorial_claim_review_audit',
    'newsroom_editorial_audit_events',
    'newsroom_staff_permissions',
    'newsroom_editorial_assignments'
  )
ORDER BY tablename, policyname;

-- 4. Actual table existence and row-security configuration.
SELECT
  x.table_name,
  CASE WHEN c.oid IS NULL THEN 'MISSING' ELSE 'EXISTS' END AS status,
  COALESCE(c.relrowsecurity, false) AS rls_enabled,
  COALESCE(c.relforcerowsecurity, false) AS rls_forced,
  CASE WHEN c.oid IS NOT NULL THEN pg_catalog.pg_get_userbyid(c.relowner) END AS owner
FROM (VALUES
  ('profiles'),
  ('articles'),
  ('newsroom_ingestion_queue'),
  ('newsroom_news_sources'),
  ('newsroom_editorial_work'),
  ('newsroom_editorial_revisions'),
  ('newsroom_editorial_claim_reviews'),
  ('newsroom_editorial_claim_review_audit'),
  ('newsroom_editorial_audit_events'),
  ('newsroom_staff_permissions'),
  ('newsroom_editorial_assignments')
) AS x(table_name)
LEFT JOIN pg_catalog.pg_class c
  ON c.oid = pg_catalog.to_regclass(format('public.%I', x.table_name))
ORDER BY x.table_name;

-- 5. Applied migration versions (if Supabase migration history is accessible).
SELECT version
FROM supabase_migrations.schema_migrations
ORDER BY version;
