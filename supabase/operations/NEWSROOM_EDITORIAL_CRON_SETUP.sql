-- Run after migrations 20261127000300, 20261127000400 and 20261127000500,
-- deployment of newsroom-automation-worker, and creation of the URL Vault secret.
-- NEWSROOM_CRON_SECRET must exist in Vault and match the Edge Function secret.

create extension if not exists pg_cron;
create extension if not exists pg_net;

do $$
declare
  v_function_url text;
  v_cron_secret text;
  v_job_id bigint;
begin
  select decrypted_secret into v_function_url
  from vault.decrypted_secrets
  where name = 'NEWSROOM_EDITORIAL_FUNCTION_URL'
  limit 1;

  select decrypted_secret into v_cron_secret
  from vault.decrypted_secrets
  where name = 'NEWSROOM_CRON_SECRET'
  limit 1;

  if v_function_url is null
     or v_function_url !~ '^https://[^/]+/functions/v1/newsroom-automation-worker/?$' then
    raise exception 'Create a valid NEWSROOM_EDITORIAL_FUNCTION_URL Vault secret first.';
  end if;
  if v_cron_secret is null or length(v_cron_secret) < 32 then
    raise exception 'NEWSROOM_CRON_SECRET is missing or too short. Reuse the existing RSS cron secret; do not rotate it here.';
  end if;

  for v_job_id in select jobid from cron.job where jobname = 'prime-media-scheduled-editorial-preparation' loop
    perform cron.unschedule(v_job_id);
  end loop;

  perform cron.schedule(
    'prime-media-scheduled-editorial-preparation',
    '* * * * *',
    $job$
      select net.http_post(
        url := (select decrypted_secret from vault.decrypted_secrets where name = 'NEWSROOM_EDITORIAL_FUNCTION_URL' limit 1),
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'x-newsroom-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'NEWSROOM_CRON_SECRET' limit 1)
        ),
        body := '{}'::jsonb
      );
    $job$
  );
end
$$;

select jobid, jobname, schedule, active
from cron.job
where jobname = 'prime-media-scheduled-editorial-preparation';
