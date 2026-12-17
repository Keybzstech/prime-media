-- The Prime Media: let administrators read the automation execution log.
-- Additive only. Does not approve, schedule or publish anything.
-- Until now the run log was readable by the service role only, so the dashboard
-- could show the last run status but never the history or error details.

begin;

create or replace function public.newsroom_is_admin()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.profiles p
    where p.id = auth.uid()
      and p.role = 'admin'
  );
$$;

revoke all on function public.newsroom_is_admin() from public, anon;
grant execute on function public.newsroom_is_admin() to authenticated, service_role;

grant select on public.newsroom_automation_run_log to authenticated;

drop policy if exists "newsroom admin read run log" on public.newsroom_automation_run_log;
create policy "newsroom admin read run log"
  on public.newsroom_automation_run_log
  for select
  to authenticated
  using (public.newsroom_is_admin());

-- Keep the log from growing forever: the worker may call this, or an admin may
-- run it by hand. Service role only. Retains the newest p_keep_days of history.
create or replace function public.newsroom_prune_run_log(p_keep_days integer default 90)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_deleted integer;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  delete from public.newsroom_automation_run_log
  where created_at < now() - make_interval(days => greatest(7, coalesce(p_keep_days, 90)));
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

revoke all on function public.newsroom_prune_run_log(integer) from public, anon, authenticated;
grant execute on function public.newsroom_prune_run_log(integer) to service_role;

commit;
