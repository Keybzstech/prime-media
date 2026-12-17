-- Prime Media: allow scheduled AI preparation in both supported publishing modes.
-- Human Approval still requires a human to approve/publish. This function only claims
-- the private-draft preparation worker; it never authorises or publishes an article.
begin;

create or replace function public.newsroom_claim_scheduled_editorial_run()
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_enabled boolean;
  v_mode text;
  v_interval integer;
  v_last_run timestamptz;
  v_lease_until timestamptz;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Service role required for scheduled editorial preparation'
      using errcode = '42501';
  end if;

  select editorial_auto_enabled, publishing_mode,
         editorial_interval_minutes, last_editorial_run_at, editorial_lease_until
    into v_enabled, v_mode, v_interval, v_last_run, v_lease_until
  from public.newsroom_automation_settings
  where id = 1
  for update;

  if not found
     or not coalesce(v_enabled, false)
     or coalesce(v_mode, 'manual') not in ('automatic','manual') then
    return false;
  end if;

  if v_lease_until is not null and v_lease_until > now() then
    return false;
  end if;

  v_interval := greatest(2, least(1440, coalesce(v_interval, 60)));
  if v_last_run is not null
     and v_last_run > now() - make_interval(mins => v_interval) then
    return false;
  end if;

  update public.newsroom_automation_settings
  set editorial_lease_until = now() + interval '10 minutes',
      updated_at = now()
  where id = 1;

  return true;
end;
$function$;

revoke all on function public.newsroom_claim_scheduled_editorial_run() from public, anon, authenticated;
grant execute on function public.newsroom_claim_scheduled_editorial_run() to service_role;

comment on column public.newsroom_automation_settings.editorial_interval_minutes is
  'Minimum interval between scheduled AI preparation runs, clamped to 2–1440 minutes.';

commit;
