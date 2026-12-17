-- THE PRIME MEDIA — Production Preflight (READ ONLY)

-- A. Current newsroom configuration
select id, automation_enabled, fetch_interval_minutes,
       editorial_auto_enabled, publishing_mode, editorial_interval_minutes,
       last_scheduled_fetch_at, last_editorial_run_at,
       last_editorial_run_status, scheduled_fetch_lease_until, editorial_lease_until
from public.newsroom_automation_settings
where id = 1;

-- B. Required Vault entries (names only; never expose secret values)
select name, created_at, updated_at
from vault.secrets
where name in (
  'NEWSROOM_CRON_SECRET',
  'NEWSROOM_RSS_FUNCTION_URL',
  'NEWSROOM_EDITORIAL_FUNCTION_URL'
)
order by name;

-- C. Scheduled jobs
select jobid, jobname, schedule, active
from cron.job
where jobname in (
  'prime-media-scheduled-rss-fetch',
  'prime-media-scheduled-editorial-preparation',
  'my-news-due-editorial-publishing'
)
order by jobname;

-- D. Recent RSS and editorial execution history
select j.jobname, d.status, d.return_message, d.start_time, d.end_time
from cron.job j
left join cron.job_run_details d on d.jobid = j.jobid
where j.jobname in (
  'prime-media-scheduled-rss-fetch',
  'prime-media-scheduled-editorial-preparation'
)
order by d.start_time desc nulls last
limit 20;

-- E. Check human approval integrity
-- Expected: zero rows
select article_id, status, reviewed_by, reviewed_at, approved_content_hash
from public.article_editorial_workflow
where status in ('scheduled', 'published')
  and (reviewed_by is null or reviewed_at is null or approved_content_hash is null)
order by updated_at desc
limit 50;
