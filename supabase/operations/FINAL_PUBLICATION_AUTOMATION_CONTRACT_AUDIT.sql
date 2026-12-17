-- READ-ONLY contract audit for the remaining fully automated publication integration.
-- Run in the production Supabase SQL Editor and return the result sets for review.
-- This script does not modify data, functions, policies, schedules or secrets.

-- 1. Confirm relevant tables and their exact columns/types/defaults.
select table_schema, table_name, ordinal_position, column_name, data_type,
       udt_name, is_nullable, column_default
from information_schema.columns
where table_schema = 'public'
  and table_name in (
    'articles',
    'article_editorial_workflow',
    'newsroom_ingestion_queue',
    'newsroom_editorial_work'
  )
order by table_name, ordinal_position;

-- 2. Retrieve the authoritative definitions of conversion/editorial/publication RPCs.
select n.nspname as schema_name,
       p.proname as function_name,
       pg_get_function_identity_arguments(p.oid) as arguments,
       pg_get_function_result(p.oid) as return_type,
       p.prosecdef as security_definer,
       p.proconfig as function_settings,
       pg_get_functiondef(p.oid) as definition
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in (
    'newsroom_convert_approved_to_draft_with_media',
    'newsroom_editorial_queue',
    'newsroom_editorial_manage',
    'newsroom_unpublish_article',
    'newsroom_publish_due_editorial',
    'newsroom_article_content_hash'
  )
order by p.proname, arguments;

-- 3. Inspect workflow constraints and indexes that affect approval transitions.
select conrelid::regclass as table_name,
       conname,
       contype,
       pg_get_constraintdef(oid) as definition
from pg_constraint
where conrelid in (
  to_regclass('public.article_editorial_workflow'),
  to_regclass('public.articles'),
  to_regclass('public.newsroom_ingestion_queue')
)
order by table_name::text, conname;

-- 4. Inspect RLS policies on the relevant workflow tables.
select schemaname, tablename, policyname, permissive, roles,
       cmd, qual, with_check
from pg_policies
where schemaname = 'public'
  and tablename in ('articles','article_editorial_workflow','newsroom_ingestion_queue','newsroom_editorial_work')
order by tablename, policyname;

-- 5. Inspect triggers that may enforce publication integrity or audit changes.
select event_object_schema, event_object_table, trigger_name,
       action_timing, event_manipulation, action_statement
from information_schema.triggers
where event_object_schema = 'public'
  and event_object_table in ('articles','article_editorial_workflow','newsroom_ingestion_queue','newsroom_editorial_work')
order by event_object_table, trigger_name;

-- 6. Inspect scheduler registrations by job name. Deliberately omit command text
-- because older/manual cron commands may contain hard-coded secret values.
select jobid, jobname, schedule, active
from cron.job
where jobname in (
  'prime-media-scheduled-rss-fetch',
  'prime-media-scheduled-editorial-preparation',
  'my-news-due-editorial-publishing'
)
order by jobname;

-- 7. Read current automation mode and recent execution outcomes.
select id, automation_enabled, approval_mode, publishing_mode,
       editorial_auto_enabled, editorial_interval_minutes,
       last_editorial_run_at, last_editorial_run_status
from public.newsroom_automation_settings
where id = 1;

select id, run_type, publishing_mode, status, attempted, drafted,
       held, error_count, details, created_at
from public.newsroom_automation_run_log
order by created_at desc
limit 20;
