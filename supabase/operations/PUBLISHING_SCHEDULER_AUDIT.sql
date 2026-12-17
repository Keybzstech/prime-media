-- THE PRIME MEDIA — READ-ONLY audit of the existing article-publication scheduler.
-- Run each numbered query separately in the Supabase SQL Editor.
-- This file makes no database changes.

-- 1. List all jobs and identify the publication job by its stable name.
-- Deliberately omit cron.job.command because older/manual jobs may contain secrets.
select jobid, jobname, schedule, active
from cron.job
order by jobname, jobid;

-- 2. Recent outcomes for the publication job. Do not assume its jobid is 1.
select j.jobid, j.jobname, d.status, d.return_message, d.start_time, d.end_time
from cron.job j
left join cron.job_run_details d on d.jobid = j.jobid
where j.jobname = 'my-news-due-editorial-publishing'
order by d.start_time desc nulls last
limit 10;

-- 3. Inspect publication-related function definitions.
select p.proname,
       pg_get_function_identity_arguments(p.oid) as arguments,
       pg_get_functiondef(p.oid) as definition
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in (
    'newsroom_publish_due_editorial',
    'newsroom_editorial_queue',
    'newsroom_convert_approved_to_draft'
  )
order by p.proname;

-- 4. Evidence of review behind each workflow state.
select status,
       count(*) as total,
       count(*) filter (where reviewed_by is not null) as has_reviewer,
       count(*) filter (where reviewed_at is not null) as has_review_time,
       count(*) filter (where approved_content_hash is not null) as has_content_hash
from public.article_editorial_workflow
group by status
order by status;

-- 5. Scheduled/published rows without review evidence. Expected: zero rows.
select article_id, status, scheduled_at, reviewed_by, reviewed_at, approved_content_hash
from public.article_editorial_workflow
where status in ('scheduled', 'published')
  and (reviewed_by is null or reviewed_at is null or approved_content_hash is null)
order by updated_at desc
limit 50;

-- 6. Orphaned workflow rows. Read-only; do not delete from this result automatically.
select w.article_id, w.status, w.scheduled_at, w.updated_at
from public.article_editorial_workflow w
left join public.articles a on a.id::text = w.article_id
where a.id is null;

-- 7. Queue indexes, including duplicate-protection indexes.
select indexname, indexdef
from pg_indexes
where schemaname = 'public'
  and tablename = 'newsroom_ingestion_queue'
order by indexname;

-- 8. RLS policies on newsroom automation and editorial workflow tables.
select tablename, policyname, cmd, roles
from pg_policies
where schemaname = 'public'
  and (tablename like 'newsroom\_%' escape '\'
       or tablename = 'article_editorial_workflow')
order by tablename, policyname;

-- To pause publishing, use Supabase Dashboard > Integrations > Cron and disable
-- the job named 'my-news-due-editorial-publishing'. Do not unschedule RSS or
-- editorial-preparation jobs as a substitute.
