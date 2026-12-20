-- THE PRIME MEDIA — final automated-publisher production verification.
-- READ ONLY. Run each query separately in Supabase SQL Editor.
-- This file never changes publisher permissions, queue state, articles, secrets or schedules.

-- 1. Scheduler registrations. Never inspect cron.command because it may contain secrets.
select jobid, jobname, schedule, active
from cron.job
where jobname in (
  'prime-media-scheduled-rss-fetch',
  'prime-media-scheduled-editorial-preparation',
  'my-news-due-editorial-publishing'
)
order by jobname;

-- 2. Automation configuration and the independent preparation/publication modes.
select id, automation_enabled, approval_mode, publishing_mode,
       editorial_auto_enabled, editorial_interval_minutes,
       automated_publisher_name, last_editorial_run_at,
       last_editorial_run_status, editorial_lease_until
from public.newsroom_automation_settings
where id = 1;

-- 3. Recent preparation and publication run outcomes.
select id, run_type, publishing_mode, status, attempted, drafted, held,
       error_count, details, created_at
from public.newsroom_automation_run_log
order by created_at desc
limit 20;

-- 4. Queue stage counts. Candidates are not assumed to be publishable until
--    the database evidence gate and complete image readiness checks both pass.
select research_status, editorial_auto_status, review_status,
       count(*) as rows,
       count(*) filter (where published_article_id is not null) as linked_to_published_article,
       count(*) filter (where selected_media_id is not null) as with_selected_media,
       max(research_attempted_at) as latest_research_attempt
from public.newsroom_ingestion_queue
group by research_status, editorial_auto_status, review_status
order by research_status, editorial_auto_status, review_status;

-- 5. Candidate counts against the strict database research gate.
select
  count(*) filter (where q.research_status = 'candidate_ready' and q.published_article_id is null) as candidate_ready_unpublished,
  count(*) filter (where q.research_status = 'candidate_ready' and q.published_article_id is null
    and private.pm_auto_research_gate(q.id,q.research_evidence)) as strict_research_gate_pass,
  count(*) filter (where q.research_status = 'candidate_ready' and q.published_article_id is null
    and not private.pm_auto_research_gate(q.id,q.research_evidence)) as held_by_strict_research_gate
from public.newsroom_ingestion_queue q;

-- 6. Confirm automatic handoff still checks publisher evidence, selected media,
--    local storage and verified media metadata.
select
  position('pm_auto_research_gate' in pg_get_functiondef('private.pm_trusted_payload(uuid)'::regprocedure)) > 0 as has_strict_research_gate,
  position('pm_verified_media_metadata_ok' in pg_get_functiondef('private.pm_trusted_payload(uuid)'::regprocedure)) > 0 as has_media_metadata_gate,
  position('rights_status' in pg_get_functiondef('private.pm_trusted_payload(uuid)'::regprocedure)) > 0 as has_media_rights_gate;

-- 7. Confirm the article publication trigger enforces full article and image readiness.
select
  position('pm_article_row_publication_ready(NEW)' in pg_get_functiondef('public.newsroom_block_direct_publication()'::regprocedure)) > 0 as has_article_readiness_gate,
  position('NEW.is_public := true' in pg_get_functiondef('public.newsroom_block_direct_publication()'::regprocedure)) > 0 as sets_public_visibility;

-- 8. Inspect public article completeness without exposing article bodies.
select a.id, a.title,
       regexp_count(private.pm_plain_text(coalesce(a.body,'')), '[[:alnum:]]+') as body_words,
       (a.hero_image_media_id is not null) as has_hero_media_id,
       (nullif(btrim(a.hero_image),'') is not null) as has_hero_image_url,
       (nullif(btrim(a.hero_image_alt),'') is not null) as has_alt_text,
       (nullif(btrim(a.hero_image_credit),'') is not null) as has_credit,
       (nullif(btrim(a.hero_image_caption),'') is not null) as has_caption,
       (a.status = 'published' and a.is_public is true) as publicly_published,
       private.pm_article_row_publication_ready(a) as passes_current_publication_readiness
from public.articles a
where a.status = 'published'
order by a.published_at desc nulls last
limit 30;

-- 9. Ensure no external RSS wire is enabled.
select count(*) as public_wire_enabled_sources
from public.newsroom_news_sources
where public_wire_enabled is true;

-- 10. Confirm publisher rights command feature is installed. The RPC requires
--     an active signed-in administrator; no publisher grants are made by this query.
select to_regclass('public.newsroom_publisher_rights_audit') as rights_audit_table,
       to_regprocedure('public.newsroom_publisher_rights_command(uuid,text,text,timestamptz)') as rights_command_rpc,
       to_regprocedure('public.expire_publisher_rights_permissions()') as expiry_worker,
       (select count(*) from cron.job where jobname='prime-media-expire-publisher-rights' and active) as active_expiry_jobs;

-- 10a. Rights state summary. Existing grants are not changed by this query.
select count(*) as publishers,
       count(*) filter (where rights_management_mode='admin_command') as command_managed_publishers,
       count(*) filter (where content_reuse_allowed) as content_reuse_grants,
       count(*) filter (where full_text_research_allowed) as full_text_research_grants,
       count(*) filter (where image_reuse_allowed) as image_reuse_grants,
       count(*) filter (where commercial_republication_allowed) as commercial_reuse_grants,
       count(*) filter (where rights_expires_at is not null and rights_expires_at <= now()) as expired_permission_rows
from public.newsroom_news_sources;

-- 10b. Audit trail summary. No personal or documentary proof content is stored.
select command, permission_changed, actor_type, count(*) as events,
       max(created_at) as latest_event
from public.newsroom_publisher_rights_audit
group by command, permission_changed, actor_type
order by latest_event desc;

-- 11. Local AI queue health. No model secrets or prompt payloads are returned.
select model, status, count(*) as jobs,
       count(*) filter (where lease_until < now()) as expired_leases,
       max(updated_at) as latest_update
from private.local_ai_jobs
group by model, status
order by model, status;

-- 12. Worker heartbeat.
select worker_name, active, last_seen_at
from private.local_ai_workers
order by worker_name;

-- 13. Recent scheduler execution errors.
select j.jobname, d.status, d.return_message, d.start_time, d.end_time
from cron.job_run_details d
join cron.job j on j.jobid = d.jobid
where j.jobname in ('prime-media-scheduled-rss-fetch','prime-media-scheduled-editorial-preparation','my-news-due-editorial-publishing','prime-media-expire-publisher-rights')
order by d.start_time desc
limit 20;
