-- The Prime Media: resilient per-story automation tracking.
-- Prevents unsuitable early queue items from starving later eligible stories.
-- This migration tracks preparation only; it never approves or publishes articles.
begin;

alter table public.newsroom_ingestion_queue
  add column if not exists editorial_auto_status text not null default 'queued',
  add column if not exists editorial_auto_attempts integer not null default 0,
  add column if not exists editorial_auto_next_attempt_at timestamptz,
  add column if not exists editorial_auto_last_error text,
  add column if not exists editorial_auto_prepared_at timestamptz;

-- Existing drafts must not be picked up again by the scheduled worker.
update public.newsroom_ingestion_queue
set editorial_auto_status = case
  when rewritten_draft is not null then 'drafted'
  when review_status is distinct from 'pending' then 'closed'
  else coalesce(editorial_auto_status, 'queued')
end
where editorial_auto_status is null
   or (rewritten_draft is not null and editorial_auto_status <> 'drafted')
   or (review_status is distinct from 'pending' and editorial_auto_status not in ('drafted','closed'));

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.newsroom_ingestion_queue'::regclass
      and conname = 'newsroom_ingestion_queue_editorial_auto_status_check'
  ) then
    alter table public.newsroom_ingestion_queue
      add constraint newsroom_ingestion_queue_editorial_auto_status_check
      check (editorial_auto_status in ('queued','retry','held','drafted','closed'));
  end if;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.newsroom_ingestion_queue'::regclass
      and conname = 'newsroom_ingestion_queue_editorial_auto_attempts_check'
  ) then
    alter table public.newsroom_ingestion_queue
      add constraint newsroom_ingestion_queue_editorial_auto_attempts_check
      check (editorial_auto_attempts between 0 and 1000);
  end if;
end
$$;

create index if not exists newsroom_ingestion_queue_editorial_auto_due_idx
  on public.newsroom_ingestion_queue (editorial_auto_status, editorial_auto_next_attempt_at, fetched_at)
  where review_status = 'pending' and rewritten_draft is null;

comment on column public.newsroom_ingestion_queue.editorial_auto_status is
  'Scheduled AI preparation state only: queued, retry, held, drafted or closed. Does not represent editorial approval.';
comment on column public.newsroom_ingestion_queue.editorial_auto_attempts is
  'Number of scheduled AI preparation attempts for this queue item.';
comment on column public.newsroom_ingestion_queue.editorial_auto_next_attempt_at is
  'Earliest time an automated preparation retry or held-item recheck is allowed.';
comment on column public.newsroom_ingestion_queue.editorial_auto_last_error is
  'Last scheduled AI preparation failure or evidence hold reason; never an approval decision.';

commit;
