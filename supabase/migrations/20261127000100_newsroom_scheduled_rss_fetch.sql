-- The Prime Media: scheduled RSS ingestion.
-- This adds a server-side schedule gate for the existing news-automation Edge Function.
-- It does not approve, draft, schedule or publish website articles.

begin;

alter table public.newsroom_automation_settings
  add column if not exists last_scheduled_fetch_at timestamptz,
  add column if not exists scheduled_fetch_lease_until timestamptz;

create or replace function public.newsroom_claim_scheduled_rss_fetch()
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_enabled boolean;
  v_interval integer;
  v_last_fetch timestamptz;
  v_lease_until timestamptz;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Service role required for scheduled RSS collection'
      using errcode = '42501';
  end if;

  select
    automation_enabled,
    fetch_interval_minutes,
    last_scheduled_fetch_at,
    scheduled_fetch_lease_until
  into
    v_enabled,
    v_interval,
    v_last_fetch,
    v_lease_until
  from public.newsroom_automation_settings
  where id = 1
  for update;

  if not found or not coalesce(v_enabled, false) then
    return false;
  end if;

  if v_lease_until is not null and v_lease_until > now() then
    return false;
  end if;

  v_interval := greatest(15, least(1440, coalesce(v_interval, 60)));

  if v_last_fetch is not null
     and v_last_fetch > now() - make_interval(mins => v_interval) then
    return false;
  end if;

  -- The lease prevents two scheduled invocations from running at once.
  -- If the Edge Function is terminated, the lease expires automatically.
  update public.newsroom_automation_settings
  set
    scheduled_fetch_lease_until = now() + interval '10 minutes',
    updated_at = now()
  where id = 1;

  return true;
end;
$$;

create or replace function public.newsroom_finish_scheduled_rss_fetch(
  p_success boolean
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_rows integer;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Service role required for scheduled RSS collection'
      using errcode = '42501';
  end if;

  update public.newsroom_automation_settings
  set
    last_scheduled_fetch_at = case
      when coalesce(p_success, false) then now()
      else last_scheduled_fetch_at
    end,
    scheduled_fetch_lease_until = case
      when coalesce(p_success, false) then null
      else now() + interval '15 minutes'
    end,
    updated_at = now()
  where id = 1;

  get diagnostics v_rows = row_count;
  return v_rows = 1;
end;
$$;

revoke all on function public.newsroom_claim_scheduled_rss_fetch()
  from public, anon, authenticated;
revoke all on function public.newsroom_finish_scheduled_rss_fetch(boolean)
  from public, anon, authenticated;

grant execute on function public.newsroom_claim_scheduled_rss_fetch()
  to service_role;
grant execute on function public.newsroom_finish_scheduled_rss_fetch(boolean)
  to service_role;

comment on column public.newsroom_automation_settings.last_scheduled_fetch_at is
  'Timestamp of the last completed scheduled RSS collection run.';
comment on column public.newsroom_automation_settings.scheduled_fetch_lease_until is
  'Short lease preventing overlapping scheduled RSS collection invocations.';

commit;
