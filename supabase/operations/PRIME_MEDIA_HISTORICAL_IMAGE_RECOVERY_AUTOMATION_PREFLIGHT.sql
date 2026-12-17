-- READ-ONLY preflight for reconciling historical-image recovery automation.
-- Does not change migration history, schema, data, Vault secrets or cron jobs.

-- 1. Show every production migration after the previously supplied baseline.
SELECT version
FROM supabase_migrations.schema_migrations
WHERE version >= '20261210000000'
ORDER BY version;

-- 2. Confirm the relevant tables and the new attempt-history table separately.
SELECT
  to_regclass('public.articles') AS articles_table,
  to_regclass('public.newsroom_verified_media') AS verified_media_table,
  to_regclass('public.newsroom_article_media_links') AS article_media_links_table,
  to_regclass('public.newsroom_historical_image_candidates') AS candidates_table,
  to_regclass('public.newsroom_historical_image_recovery_runs') AS recovery_summary_table,
  to_regclass('public.newsroom_historical_image_recovery_attempts') AS attempt_history_table,
  to_regclass('public.newsroom_scheduler_heartbeat') AS scheduler_heartbeat_table;

-- 3. Inspect exact recovery-table columns, nullability and defaults.
SELECT table_name, ordinal_position, column_name, data_type,
       udt_name, is_nullable, column_default
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name IN (
    'newsroom_historical_image_candidates',
    'newsroom_historical_image_recovery_runs',
    'newsroom_historical_image_recovery_attempts',
    'newsroom_scheduler_heartbeat'
  )
ORDER BY table_name, ordinal_position;

-- 4. Inspect recovery constraints and indexes without changing them.
SELECT conrelid::regclass AS table_name, conname, contype,
       pg_get_constraintdef(oid) AS definition
FROM pg_constraint
WHERE conrelid IN (
  to_regclass('public.newsroom_historical_image_candidates'),
  to_regclass('public.newsroom_historical_image_recovery_runs'),
  to_regclass('public.newsroom_historical_image_recovery_attempts'),
  to_regclass('public.newsroom_scheduler_heartbeat')
)
ORDER BY table_name::text, conname;

SELECT schemaname, tablename, indexname, indexdef
FROM pg_indexes
WHERE schemaname = 'public'
  AND tablename IN (
    'newsroom_historical_image_candidates',
    'newsroom_historical_image_recovery_runs',
    'newsroom_historical_image_recovery_attempts',
    'newsroom_scheduler_heartbeat'
  )
ORDER BY tablename, indexname;

-- 5. Inspect only matching function names/signatures and security flags.
SELECT n.nspname AS schema_name,
       p.proname AS function_name,
       pg_get_function_identity_arguments(p.oid) AS arguments,
       p.prosecdef AS security_definer,
       pg_get_userbyid(p.proowner) AS owner
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN (
    'prime_media_can_manage_images',
    'prime_media_attach_historical_article_image',
    'prime_media_claim_historical_image_recovery_batch',
    'prime_media_finish_historical_image_recovery_attempt'
  )
ORDER BY p.proname, arguments;

-- 6. Confirm current recovery counts. These are summary counts, not a success claim.
SELECT count(*) AS total_candidates,
       count(*) FILTER (WHERE status = 'pending') AS pending_candidates,
       count(*) FILTER (WHERE status = 'imported') AS imported_candidates,
       count(*) FILTER (WHERE status = 'rejected') AS rejected_candidates
FROM public.newsroom_historical_image_candidates;

SELECT count(*) AS total_recovery_summaries,
       count(*) FILTER (WHERE status = 'pending') AS pending_summaries,
       count(*) FILTER (WHERE status = 'candidates_found') AS summaries_with_candidates,
       count(*) FILTER (WHERE status = 'no_matches') AS no_match_summaries,
       count(*) FILTER (WHERE status = 'failed') AS failed_summaries,
       count(*) FILTER (WHERE status = 'attached') AS attached_summaries
FROM public.newsroom_historical_image_recovery_runs;

SELECT count(*) AS published_articles_without_any_image_reference
FROM public.articles a
WHERE a.status = 'published'
  AND nullif(btrim(coalesce(a.hero_image, '')), '') IS NULL
  AND nullif(btrim(coalesce(a.featured_image, '')), '') IS NULL
  AND a.hero_image_media_id IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM public.newsroom_article_media_links l
    WHERE l.article_id = a.id AND l.is_active IS TRUE
  );

-- 7. Check scheduler heartbeat values and cron job names only. Never select cron.job.command.
SELECT scheduler_name, last_triggered_at, last_request_id, last_updated_at
FROM public.newsroom_scheduler_heartbeat
ORDER BY scheduler_name;

SELECT jobid, jobname, schedule, active, username
FROM cron.job
WHERE jobname ILIKE '%historical%image%'
   OR jobname ILIKE '%prime-media-scheduled%'
   OR jobname ILIKE '%my-news-due-editorial%'
ORDER BY jobname;

-- 8. Confirm required extensions and Vault secret names only; never read secret values.
SELECT extname, extversion
FROM pg_extension
WHERE extname IN ('pg_cron', 'pg_net')
ORDER BY extname;

SELECT name
FROM vault.decrypted_secrets
WHERE name IN (
  'NEWSROOM_CRON_SECRET',
  'NEWSROOM_HISTORICAL_IMAGE_FUNCTION_URL'
)
ORDER BY name;

-- END: no rows, functions, migrations, schedules or secrets were modified.
