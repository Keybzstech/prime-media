-- THE PRIME MEDIA — read-only production verification.
-- Run each query separately. These checks do not change data.

-- 1. Confirm the AI preparation cron exists and is active. The old publication
--    cron is shown separately and must remain a different job. Do not select
--    cron.job.command because older/manual jobs may contain hard-coded secrets.
select jobid, jobname, schedule, active
from cron.job
where jobname in (
  'prime-media-scheduled-editorial-preparation',
  'my-news-due-editorial-publishing'
)
order by jobname;

-- 2. Confirm required Vault entries exist without exposing their values.
select name, created_at, updated_at
from vault.secrets
where name in ('NEWSROOM_CRON_SECRET', 'NEWSROOM_EDITORIAL_FUNCTION_URL')
order by name;

-- 3. Confirm automation settings. Automatic/hybrid here controls AI preparation;
--    it does not authorize approval or publication.
select id, automation_enabled, editorial_auto_enabled, publishing_mode,
       editorial_interval_minutes, last_editorial_run_at,
       last_editorial_run_status, editorial_lease_until
from public.newsroom_automation_settings
where id = 1;

-- 4. Confirm recent worker execution history.
select id, run_type, publishing_mode, status, attempted, drafted, held,
       error_count, details, created_at
from public.newsroom_automation_run_log
where run_type = 'editorial_preparation'
order by created_at desc
limit 10;

-- 5. Confirm the latest pg_cron execution outcome for the AI worker only.
select d.jobid, j.jobname, d.status, d.return_message, d.start_time, d.end_time
from cron.job_run_details d
join cron.job j on j.jobid = d.jobid
where j.jobname = 'prime-media-scheduled-editorial-preparation'
order by d.start_time desc
limit 10;

-- 6. Confirm the scheduled publication function is the guarded version.
select p.proname,
       p.prosecdef as security_definer,
       has_function_privilege('service_role', p.oid, 'EXECUTE') as service_role_can_execute,
       obj_description(p.oid, 'pg_proc') as function_comment
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname = 'newsroom_publish_due_editorial';

-- 7. Inspect the most recent queue preparation states without exposing article text.
select editorial_auto_status, count(*) as item_count,
       count(*) filter (where editorial_auto_last_error is not null) as with_error,
       max(editorial_auto_prepared_at) as latest_prepared_at
from public.newsroom_ingestion_queue
group by editorial_auto_status
order by editorial_auto_status;
