-- THE PRIME MEDIA — COMPLETE LIVE DATABASE AUDIT (READ ONLY)
-- Intended for Supabase SQL Editor.
-- This file contains SELECT statements only. It does not INSERT, UPDATE, DELETE,
-- TRUNCATE, CREATE, ALTER, DROP, change settings, rotate secrets or run RPCs.
-- Run all statements and save/export every result set for the final review.
-- Never paste .env.local, service-role keys, cron secrets, worker tokens or Vault values.

-- 01. Database identity and inspection timestamp.
SELECT current_database() AS database_name,
       current_user AS sql_editor_role,
       current_setting('server_version') AS postgres_version,
       now() AS inspected_at;

-- 02. Supabase migration history. Compare these versions with the 51-file
-- source manifest in the latest Prime Media ZIP. Do not repair migration history.
SELECT count(*) AS applied_migration_count,
       min(version) AS first_applied_version,
       max(version) AS latest_applied_version
FROM supabase_migrations.schema_migrations;

SELECT version
FROM supabase_migrations.schema_migrations
ORDER BY version;

-- 03. Public article inventory, publication states and direct image coverage.
SELECT count(*) AS total_articles,
       count(*) FILTER (WHERE status = 'published') AS published_articles,
       count(*) FILTER (WHERE status = 'draft') AS draft_articles,
       count(*) FILTER (WHERE status = 'scheduled') AS scheduled_articles,
       count(*) FILTER (WHERE status IS NULL OR status NOT IN ('published','draft','scheduled')) AS other_status_articles,
       count(*) FILTER (
         WHERE status = 'published'
           AND nullif(btrim(coalesce(hero_image,'')), '') IS NULL
           AND nullif(btrim(coalesce(featured_image,'')), '') IS NULL
           AND hero_image_media_id IS NULL
       ) AS published_without_direct_image,
       count(*) FILTER (WHERE status = 'published' AND published_at IS NULL) AS published_without_published_at,
       count(*) FILTER (WHERE status = 'published' AND nullif(btrim(coalesce(title,'')), '') IS NULL) AS published_without_title,
       count(*) FILTER (WHERE status = 'published' AND nullif(btrim(coalesce(slug,'')), '') IS NULL) AS published_without_slug,
       count(*) FILTER (WHERE status = 'published' AND length(btrim(coalesce(body,''))) < 300) AS published_with_short_body
FROM public.articles;

-- 04. Editorial workflow integrity. An unmatched workflow is not deleted here.
SELECT count(*) AS workflow_rows,
       count(*) FILTER (WHERE EXISTS (
         SELECT 1 FROM public.articles a WHERE a.id::text = w.article_id
       )) AS linked_workflow_rows,
       count(*) FILTER (WHERE NOT EXISTS (
         SELECT 1 FROM public.articles a WHERE a.id::text = w.article_id
       )) AS unmatched_workflow_rows,
       count(*) FILTER (WHERE status = 'published') AS published_workflow_rows,
       count(*) FILTER (WHERE status = 'scheduled') AS scheduled_workflow_rows,
       count(*) FILTER (WHERE status = 'approved') AS approved_workflow_rows,
       count(*) FILTER (WHERE approved_content_hash IS NULL OR btrim(approved_content_hash) = '') AS workflows_without_approval_hash
FROM public.article_editorial_workflow w;

SELECT a.status AS article_status, count(*) AS articles_without_workflow
FROM public.articles a
WHERE NOT EXISTS (
  SELECT 1 FROM public.article_editorial_workflow w
  WHERE w.article_id = a.id::text
)
GROUP BY a.status
ORDER BY a.status;

-- 05. Ingestion queue state. A NULL published_article_id is not automatically
-- an orphan: it can be a normal unconverted or pending intake item.
SELECT coalesce(review_status,'<NULL>') AS review_status,
       coalesce(editorial_auto_status,'<NULL>') AS editorial_auto_status,
       count(*) AS queue_rows,
       count(*) FILTER (WHERE published_article_id IS NOT NULL) AS linked_to_article,
       count(*) FILTER (WHERE published_article_id IS NULL) AS not_yet_linked_to_article,
       count(*) FILTER (WHERE source_id IS NULL) AS missing_source_reference,
       max(fetched_at) AS most_recent_fetch
FROM public.newsroom_ingestion_queue
GROUP BY review_status, editorial_auto_status
ORDER BY review_status, editorial_auto_status;

SELECT count(*) AS queue_rows,
       count(*) FILTER (WHERE published_article_id IS NOT NULL AND EXISTS (
         SELECT 1 FROM public.articles a WHERE a.id = q.published_article_id
       )) AS linked_queue_rows,
       count(*) FILTER (WHERE published_article_id IS NOT NULL AND NOT EXISTS (
         SELECT 1 FROM public.articles a WHERE a.id = q.published_article_id
       )) AS queue_rows_with_missing_article_reference,
       count(*) FILTER (WHERE published_article_id IS NULL) AS unconverted_or_unlinked_queue_rows
FROM public.newsroom_ingestion_queue q;

-- 06. RSS source eligibility for the public Live News Wire and automation.
SELECT coalesce(source_type,'<NULL>') AS source_type,
       enabled,
       coalesce(usage_permission,'<NULL>') AS usage_permission,
       coalesce(public_wire_enabled,false) AS public_wire_enabled,
       coalesce(rights_status,'<NULL>') AS rights_status,
       count(*) AS source_count
FROM public.newsroom_news_sources
GROUP BY source_type, enabled, usage_permission, public_wire_enabled, rights_status
ORDER BY source_type, enabled DESC, usage_permission, public_wire_enabled DESC, rights_status;

SELECT count(*) AS all_sources,
       count(*) FILTER (WHERE source_type='rss' AND enabled IS TRUE AND usage_permission='approved') AS approved_enabled_rss_sources,
       count(*) FILTER (WHERE source_type='rss' AND enabled IS TRUE AND usage_permission='approved' AND public_wire_enabled IS TRUE) AS public_wire_eligible_rss_sources,
       count(*) FILTER (WHERE rights_status='revoked') AS sources_with_revoked_rights
FROM public.newsroom_news_sources;

-- 07. System publication approval state. This distinguishes authorised,
-- revoked and actually published approvals; row counts alone do not prove a
-- successful scheduled publication.
SELECT sa.policy_version,
       count(*) AS approval_rows,
       count(*) FILTER (WHERE sa.revoked_at IS NULL) AS not_revoked_rows,
       count(*) FILTER (WHERE sa.revoked_at IS NOT NULL) AS revoked_rows,
       count(*) FILTER (WHERE sa.published_at IS NOT NULL) AS marked_published_rows,
       count(*) FILTER (WHERE a.id IS NOT NULL) AS linked_article_rows,
       count(*) FILTER (WHERE a.id IS NULL) AS unmatched_article_rows,
       count(*) FILTER (WHERE q.id IS NOT NULL) AS linked_queue_rows,
       count(*) FILTER (WHERE q.id IS NULL) AS unmatched_queue_rows
FROM public.newsroom_system_publication_approvals sa
LEFT JOIN public.articles a ON a.id::text = sa.article_id
LEFT JOIN public.newsroom_ingestion_queue q ON q.id = sa.source_queue_id
GROUP BY sa.policy_version
ORDER BY sa.policy_version;

-- 08. Related-record inventory and safe link checks. Integer article_id fields
-- in legacy comments/reactions are intentionally reported by type in section 09;
-- they are not cast to UUID or labelled orphaned here.
SELECT 'article_comments' AS table_name, count(*) AS rows FROM public.article_comments
UNION ALL SELECT 'article_likes', count(*) FROM public.article_likes
UNION ALL SELECT 'article_reactions', count(*) FROM public.article_reactions
UNION ALL SELECT 'article_views', count(*) FROM public.article_views
UNION ALL SELECT 'comments', count(*) FROM public.comments
UNION ALL SELECT 'newsroom_article_media_links', count(*) FROM public.newsroom_article_media_links
UNION ALL SELECT 'newsroom_editorial_audit_events', count(*) FROM public.newsroom_editorial_audit_events
UNION ALL SELECT 'newsroom_editorial_claim_review_audit', count(*) FROM public.newsroom_editorial_claim_review_audit
UNION ALL SELECT 'newsroom_editorial_claim_reviews', count(*) FROM public.newsroom_editorial_claim_reviews
UNION ALL SELECT 'newsroom_historical_image_candidates', count(*) FROM public.newsroom_historical_image_candidates
UNION ALL SELECT 'newsroom_historical_image_recovery_runs', count(*) FROM public.newsroom_historical_image_recovery_runs
UNION ALL SELECT 'newsroom_system_publication_approvals', count(*) FROM public.newsroom_system_publication_approvals
UNION ALL SELECT 'prime_newsroom_tasks', count(*) FROM public.prime_newsroom_tasks
ORDER BY table_name;

-- 09. Article-reference column types. This exposes UUID/text/integer mismatches
-- before anyone attempts a cleanup join or delete.
SELECT table_name, column_name, data_type, udt_name, is_nullable
FROM information_schema.columns
WHERE table_schema='public'
  AND (column_name IN ('article_id','published_article_id')
       OR (table_name='articles' AND column_name='id'))
  AND table_name IN (
    'articles','article_comments','article_editorial_workflow','article_likes',
    'article_reactions','article_views','comments','newsroom_article_media_links',
    'newsroom_editorial_audit_events','newsroom_editorial_claim_review_audit',
    'newsroom_editorial_claim_reviews','newsroom_historical_image_candidates',
    'newsroom_historical_image_recovery_runs','newsroom_ingestion_queue',
    'newsroom_system_publication_approvals','prime_newsroom_tasks'
  )
ORDER BY table_name, ordinal_position;

-- 10. Text-keyed article relationships that can be compared safely to UUID::text.
SELECT 'article_comments' AS relationship,
       count(*) AS total_rows,
       count(*) FILTER (WHERE EXISTS (SELECT 1 FROM public.articles a WHERE a.id=c.article_id)) AS linked_rows,
       count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM public.articles a WHERE a.id=c.article_id)) AS unmatched_rows
FROM public.article_comments c
UNION ALL
SELECT 'article_likes', count(*),
       count(*) FILTER (WHERE EXISTS (SELECT 1 FROM public.articles a WHERE a.id=l.article_id)),
       count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM public.articles a WHERE a.id=l.article_id))
FROM public.article_likes l
UNION ALL
SELECT 'article_views', count(*),
       count(*) FILTER (WHERE EXISTS (SELECT 1 FROM public.articles a WHERE a.id::text=v.article_id)),
       count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM public.articles a WHERE a.id::text=v.article_id))
FROM public.article_views v
UNION ALL
SELECT 'newsroom_article_media_links', count(*),
       count(*) FILTER (WHERE EXISTS (SELECT 1 FROM public.articles a WHERE a.id=m.article_id)),
       count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM public.articles a WHERE a.id=m.article_id))
FROM public.newsroom_article_media_links m
UNION ALL
SELECT 'newsroom_editorial_audit_events', count(*),
       count(*) FILTER (WHERE e.article_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.articles a WHERE a.id::text=e.article_id)),
       count(*) FILTER (WHERE e.article_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.articles a WHERE a.id::text=e.article_id))
FROM public.newsroom_editorial_audit_events e
UNION ALL
SELECT 'newsroom_editorial_claim_reviews', count(*),
       count(*) FILTER (WHERE EXISTS (SELECT 1 FROM public.articles a WHERE a.id::text=r.article_id)),
       count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM public.articles a WHERE a.id::text=r.article_id))
FROM public.newsroom_editorial_claim_reviews r
UNION ALL
SELECT 'newsroom_editorial_claim_review_audit', count(*),
       count(*) FILTER (WHERE EXISTS (SELECT 1 FROM public.articles a WHERE a.id::text=r.article_id)),
       count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM public.articles a WHERE a.id::text=r.article_id))
FROM public.newsroom_editorial_claim_review_audit r
UNION ALL
SELECT 'newsroom_historical_image_candidates', count(*),
       count(*) FILTER (WHERE EXISTS (SELECT 1 FROM public.articles a WHERE a.id=c.article_id)),
       count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM public.articles a WHERE a.id=c.article_id))
FROM public.newsroom_historical_image_candidates c
UNION ALL
SELECT 'newsroom_historical_image_recovery_runs', count(*),
       count(*) FILTER (WHERE EXISTS (SELECT 1 FROM public.articles a WHERE a.id=r.article_id)),
       count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM public.articles a WHERE a.id=r.article_id))
FROM public.newsroom_historical_image_recovery_runs r
UNION ALL
SELECT 'newsroom_system_publication_approvals', count(*),
       count(*) FILTER (WHERE EXISTS (SELECT 1 FROM public.articles a WHERE a.id::text=s.article_id)),
       count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM public.articles a WHERE a.id::text=s.article_id))
FROM public.newsroom_system_publication_approvals s
UNION ALL
SELECT 'prime_newsroom_tasks', count(*),
       count(*) FILTER (WHERE EXISTS (SELECT 1 FROM public.articles a WHERE a.id::text=t.article_id)),
       count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM public.articles a WHERE a.id::text=t.article_id))
FROM public.prime_newsroom_tasks t
ORDER BY relationship;

-- 11. Historical image recovery and verified media state.
SELECT count(*) AS verified_media_rows,
       count(*) FILTER (WHERE rights_status='verified') AS rights_verified_rows,
       count(*) FILTER (WHERE rights_status IS DISTINCT FROM 'verified') AS not_rights_verified_rows
FROM public.newsroom_verified_media;

SELECT rights_status, count(*) AS media_rows
FROM public.newsroom_verified_media
GROUP BY rights_status
ORDER BY rights_status;

SELECT count(*) AS media_link_rows,
       count(*) FILTER (WHERE is_active IS TRUE) AS active_media_links,
       count(DISTINCT article_id) FILTER (WHERE is_active IS TRUE) AS articles_with_active_historical_media
FROM public.newsroom_article_media_links;

SELECT status, count(*) AS candidate_rows
FROM public.newsroom_historical_image_candidates
GROUP BY status
ORDER BY status;

SELECT status, count(*) AS recovery_run_rows
FROM public.newsroom_historical_image_recovery_runs
GROUP BY status
ORDER BY status;

SELECT b.id AS bucket_id, b.public AS bucket_is_public,
       count(o.id) AS stored_objects
FROM storage.buckets b
LEFT JOIN storage.objects o ON o.bucket_id=b.id
WHERE b.id IN ('news-images','BINGWA')
GROUP BY b.id, b.public
ORDER BY b.id;

-- 12. Editorial work records and revisions, without exposing article text.
SELECT editorial_status, editorial_source_mode, count(*) AS work_rows
FROM public.newsroom_editorial_work
GROUP BY editorial_status, editorial_source_mode
ORDER BY editorial_status, editorial_source_mode;

SELECT count(*) AS editorial_revision_rows
FROM public.newsroom_editorial_revisions;

-- 13. Automation settings and recent run summaries. Details/error payloads are
-- intentionally omitted so secrets or source text cannot be exposed accidentally.
SELECT id, automation_enabled, approval_mode, publishing_mode,
       editorial_auto_enabled, editorial_interval_minutes,
       require_featured_image, ai_primary_provider, ai_primary_model,
       automated_publisher_name, last_editorial_run_at, last_editorial_run_status
FROM public.newsroom_automation_settings
WHERE id=1;

SELECT id, run_type, publishing_mode, status, attempted, drafted,
       held, error_count, created_at
FROM public.newsroom_automation_run_log
ORDER BY created_at DESC
LIMIT 25;

-- 14. Scheduled jobs. The SQL command is deliberately omitted to avoid
-- disclosing any accidentally hard-coded secret or credential.
SELECT jobid, jobname, schedule, active, username
FROM cron.job
WHERE jobname ILIKE '%prime-media%'
   OR jobname ILIKE '%newsroom%'
   OR jobname ILIKE '%my-news%'
ORDER BY jobname;

-- 15. Distributed local AI worker health. Device token hashes are never selected.
SELECT worker_name, active, created_at, last_seen_at, revoked_at
FROM private.local_ai_workers
ORDER BY created_at DESC;

SELECT status, count(*) AS local_ai_jobs,
       max(created_at) AS latest_job_created_at
FROM private.local_ai_jobs
GROUP BY status
ORDER BY status;

-- 16. Row-level security state for the operational newsroom tables.
SELECT n.nspname AS schema_name, c.relname AS table_name,
       c.relrowsecurity AS rls_enabled,
       c.relforcerowsecurity AS rls_forced,
       pg_get_userbyid(c.relowner) AS table_owner
FROM pg_class c
JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname IN ('public','private')
  AND c.relkind IN ('r','p')
  AND (c.relname IN (
    'articles','article_comments','article_editorial_workflow','article_likes',
    'article_reactions','article_views','comments','newsroom_article_media_links',
    'newsroom_editorial_audit_events','newsroom_editorial_claim_review_audit',
    'newsroom_editorial_claim_reviews','newsroom_historical_image_candidates',
    'newsroom_historical_image_recovery_runs','newsroom_ingestion_queue',
    'newsroom_news_sources','newsroom_system_publication_approvals',
    'newsroom_verified_media','newsroom_automation_settings','newsroom_automation_run_log',
    'newsroom_editorial_work','newsroom_editorial_revisions','prime_newsroom_tasks',
    'local_ai_workers','local_ai_jobs'
  ))
ORDER BY schema_name, table_name;

SELECT schemaname, tablename, policyname, roles, cmd, qual, with_check
FROM pg_catalog.pg_policies
WHERE (schemaname='public' AND tablename IN (
    'articles','newsroom_article_media_links','newsroom_editorial_audit_events',
    'newsroom_historical_image_candidates','newsroom_historical_image_recovery_runs',
    'newsroom_ingestion_queue','newsroom_news_sources','newsroom_verified_media',
    'newsroom_automation_settings','newsroom_editorial_work','newsroom_editorial_revisions'
  ))
   OR (schemaname='private' AND tablename IN ('local_ai_workers','local_ai_jobs'))
ORDER BY schemaname, tablename, policyname;

-- 17. Table grants for the most important public data and media surfaces.
SELECT table_name, grantee, privilege_type
FROM information_schema.role_table_grants
WHERE table_schema='public'
  AND grantee IN ('anon','authenticated','service_role')
  AND table_name IN (
    'articles','newsroom_verified_media','newsroom_article_media_links',
    'newsroom_historical_image_candidates','newsroom_historical_image_recovery_runs',
    'newsroom_ingestion_queue','newsroom_news_sources','newsroom_system_publication_approvals'
  )
ORDER BY table_name, grantee, privilege_type;

-- 18. Triggers that protect article content, editorial review, media and publication.
SELECT event_object_schema, event_object_table, trigger_name,
       action_timing, event_manipulation, action_statement
FROM information_schema.triggers
WHERE event_object_schema='public'
  AND event_object_table IN (
    'articles','article_editorial_workflow','newsroom_ingestion_queue',
    'newsroom_news_sources','newsroom_verified_media','newsroom_article_media_links',
    'newsroom_system_publication_approvals','newsroom_editorial_work'
  )
ORDER BY event_object_table, trigger_name, event_manipulation;

-- 19. Foreign-key relationships and delete rules. This is the authoritative
-- relationship map; it includes references into auth.users and other schemas.
SELECT c.conrelid::regclass AS referencing_table,
       src.attname AS referencing_column,
       c.conname AS constraint_name,
       c.confrelid::regclass AS referenced_table,
       dst.attname AS referenced_column,
       CASE c.confdeltype
         WHEN 'a' THEN 'NO ACTION'
         WHEN 'r' THEN 'RESTRICT'
         WHEN 'c' THEN 'CASCADE'
         WHEN 'n' THEN 'SET NULL'
         WHEN 'd' THEN 'SET DEFAULT'
         ELSE c.confdeltype::text
       END AS on_delete
FROM pg_constraint c
JOIN pg_class child ON child.oid=c.conrelid
JOIN pg_namespace child_ns ON child_ns.oid=child.relnamespace
JOIN LATERAL unnest(c.conkey) WITH ORDINALITY AS sk(attnum, ord) ON true
JOIN LATERAL unnest(c.confkey) WITH ORDINALITY AS tk(attnum, ord) ON tk.ord=sk.ord
JOIN pg_attribute src ON src.attrelid=c.conrelid AND src.attnum=sk.attnum
JOIN pg_attribute dst ON dst.attrelid=c.confrelid AND dst.attnum=tk.attnum
WHERE c.contype='f'
  AND child_ns.nspname='public'
  AND child.relname IN (
    'articles','article_comments','article_editorial_workflow','article_likes',
    'article_reactions','article_views','comments','newsroom_article_media_links',
    'newsroom_editorial_audit_events','newsroom_editorial_claim_review_audit',
    'newsroom_editorial_claim_reviews','newsroom_historical_image_candidates',
    'newsroom_historical_image_recovery_runs','newsroom_ingestion_queue',
    'newsroom_system_publication_approvals','prime_newsroom_tasks'
  )
ORDER BY c.conrelid::regclass::text, c.conname, src.attname;

-- 20. Security posture of critical RPCs. This returns signatures, owners,
-- SECURITY DEFINER flags, function settings and grants; it does not execute them.
SELECT n.nspname AS function_schema,
       p.proname AS function_name,
       pg_get_function_identity_arguments(p.oid) AS arguments,
       pg_get_userbyid(p.proowner) AS owner,
       p.prosecdef AS security_definer,
       p.proconfig AS function_settings,
       COALESCE(array_agg(DISTINCT (acl.grantee::regrole)::text || '=' || acl.privilege_type)
         FILTER (WHERE acl.grantee IS NOT NULL), ARRAY[]::text[]) AS execute_grants
FROM pg_proc p
JOIN pg_namespace n ON n.oid=p.pronamespace
LEFT JOIN LATERAL pg_catalog.aclexplode(
  COALESCE(p.proacl, pg_catalog.acldefault('f',p.proowner))
) acl ON true
WHERE (n.nspname='public' AND p.proname IN (
    'prime_media_process_trusted_publications',
    'newsroom_publish_due_editorial',
    'prime_media_attach_historical_article_image',
    'prime_media_can_manage_images',
    'newsroom_editorial_queue','newsroom_editorial_manage',
    'newsroom_unpublish_article','newsroom_check_editorial_readiness',
    'newsroom_record_editorial_audit_event','newsroom_claim_scheduled_editorial_run',
    'newsroom_finish_scheduled_editorial_run','newsroom_convert_approved_to_draft_with_media',
    'newsroom_article_content_hash'
  ))
  OR (n.nspname='private' AND p.proname IN (
    'pm_trusted_payload','pm_trusted_convert','pm_trusted_publish_guard',
    'pm_trusted_approval_current'
  ))
GROUP BY n.nspname,p.oid,p.proname,p.proowner,p.prosecdef,p.proconfig
ORDER BY function_schema,function_name,arguments;

-- 21. Authoritative live definitions for the critical publication and image
-- recovery functions. Missing functions simply produce no row.
SELECT n.nspname AS function_schema,
       p.proname AS function_name,
       pg_get_function_identity_arguments(p.oid) AS arguments,
       pg_get_functiondef(p.oid) AS live_definition
FROM pg_proc p
JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE (n.nspname='public' AND p.proname IN (
    'prime_media_process_trusted_publications',
    'newsroom_publish_due_editorial',
    'prime_media_attach_historical_article_image',
    'prime_media_can_manage_images'
  ))
  OR (n.nspname='private' AND p.proname IN (
    'pm_trusted_payload','pm_trusted_convert','pm_trusted_publish_guard',
    'pm_trusted_approval_current'
  ))
ORDER BY function_schema,function_name,arguments;

-- 22. Relevant public views and their definitions, especially historical media.
SELECT table_name, view_definition
FROM information_schema.views
WHERE table_schema='public'
  AND table_name IN (
    'v_newsroom_public_article_featured_media',
    'v_newsroom_articles_missing_featured_image'
  )
ORDER BY table_name;

-- END OF READ-ONLY AUDIT. No production state has been changed.

-- 23. Legacy public-body attribution scan. This is diagnostic only: it does not
-- rewrite historical articles. New trusted-source body generation is handled
-- by migration 20261214000600 and public rendering strips legacy source sections.
SELECT count(*) AS published_article_count,
       count(*) FILTER (
         WHERE body ~* '<p[^>]*>[[:space:]]*Sources?[[:space:]]*:[[:space:]]*</p>'
            OR body ~* '<h[1-6][^>]*>[[:space:]]*Sources?[[:space:]]*:[[:space:]]*</h[1-6]>'
       ) AS published_with_legacy_sources_heading,
       count(*) FILTER (
         WHERE body ~* 'https?://[^[:space:]<>]+'
       ) AS published_with_any_inline_url
FROM public.articles
WHERE status='published';
