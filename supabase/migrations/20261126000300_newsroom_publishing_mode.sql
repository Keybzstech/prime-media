-- The Prime Media: configurable newsroom publishing policy.
-- This stores the administrator's desired mode. It does NOT enable a publishing
-- worker or bypass existing article approval/publication controls.

alter table public.newsroom_automation_settings
  add column if not exists publishing_mode text not null default 'automatic';

update public.newsroom_automation_settings
set publishing_mode = 'automatic'
where publishing_mode is null
   or publishing_mode not in ('automatic', 'manual', 'hybrid');

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.newsroom_automation_settings'::regclass
      and conname = 'newsroom_automation_settings_publishing_mode_check'
  ) then
    alter table public.newsroom_automation_settings
      add constraint newsroom_automation_settings_publishing_mode_check
      check (publishing_mode in ('automatic', 'manual', 'hybrid'));
  end if;
end
$$;

comment on column public.newsroom_automation_settings.publishing_mode is
  'Administrator-selected desired publishing policy: automatic, manual, or hybrid. Preference only; runtime publishing requires a separately deployed and verified server-side worker.';
