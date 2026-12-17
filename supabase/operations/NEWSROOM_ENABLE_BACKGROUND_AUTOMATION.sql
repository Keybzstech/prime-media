-- THE PRIME MEDIA — enable background collection and AI preparation.
-- IMPORTANT: Run only after:
-- 1. The migrations are confirmed applied.
-- 2. Both RSS and editorial Edge Functions are deployed.
-- 3. All three Vault secrets/URLs are present and correct.
-- 4. The RSS and editorial cron jobs are installed and independently verified.
--
-- This changes configuration only. It does NOT approve, convert, schedule or
-- publish any article. The separate guarded publishing job remains approval-gated.

begin;

do $$
declare
  v_rows integer;
begin
  update public.newsroom_automation_settings
     set automation_enabled = true,
         editorial_auto_enabled = true,
         publishing_mode = 'automatic',
         fetch_interval_minutes = greatest(15, least(1440, coalesce(fetch_interval_minutes, 60))),
         editorial_interval_minutes = greatest(15, least(1440, coalesce(editorial_interval_minutes, 60))),
         updated_at = now()
   where id = 1;

  get diagnostics v_rows = row_count;
  if v_rows <> 1 then
    raise exception 'Expected exactly one newsroom_automation_settings row with id=1; updated % rows. No configuration change should be committed.', v_rows;
  end if;
end
$$;

-- Confirm the selected configuration. No secret values are read or displayed.
select id, automation_enabled, editorial_auto_enabled, publishing_mode,
       fetch_interval_minutes, editorial_interval_minutes
from public.newsroom_automation_settings
where id = 1;

commit;
