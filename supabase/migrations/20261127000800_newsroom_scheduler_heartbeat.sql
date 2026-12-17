-- The Prime Media: scheduler heartbeat observability.
-- Records when pg_cron enqueues RSS/editorial worker requests. This is not
-- proof of Edge Function success; use run logs and HTTP responses for that.
begin;

create table if not exists public.newsroom_scheduler_heartbeat (
  scheduler_name text primary key
    check (scheduler_name in ('rss_fetch', 'editorial_preparation')),
  last_triggered_at timestamptz not null,
  last_request_id bigint,
  last_updated_at timestamptz not null default now()
);

alter table public.newsroom_scheduler_heartbeat enable row level security;
revoke all on public.newsroom_scheduler_heartbeat from anon, authenticated;
grant select on public.newsroom_scheduler_heartbeat to authenticated;
grant select, insert, update, delete on public.newsroom_scheduler_heartbeat to service_role;

drop policy if exists "newsroom admin read scheduler heartbeat"
  on public.newsroom_scheduler_heartbeat;
create policy "newsroom admin read scheduler heartbeat"
  on public.newsroom_scheduler_heartbeat
  for select
  to authenticated
  using (public.newsroom_is_admin());

comment on table public.newsroom_scheduler_heartbeat is
  'Last pg_cron request enqueue time for newsroom schedulers. Does not indicate Edge Function success; inspect HTTP responses and worker run logs.';

-- Realtime is optional: the dashboard also polls every 30 seconds.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'newsroom_scheduler_heartbeat'
     ) then
    alter publication supabase_realtime
      add table public.newsroom_scheduler_heartbeat;
  end if;
end
$$;

commit;
