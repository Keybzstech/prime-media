-- The Prime Media: scheduled RSS collection.
-- Run this in the Supabase SQL Editor AFTER:
--   1. Applying 20261127000100_newsroom_scheduled_rss_fetch.sql
--   2. Deploying news-automation with verify_jwt=false
--   3. Storing NEWSROOM_RSS_FUNCTION_URL and NEWSROOM_CRON_SECRET in Supabase Vault
--
-- Vault secret values are read at runtime. The cron.job command stores only
-- the Vault secret names, never the secret values.

create extension if not exists pg_cron;
create extension if not exists pg_net;

do $$
declare
  v_function_url text;
  v_cron_secret text;
  v_job_id bigint;
begin
  select decrypted_secret
    into v_function_url
  from vault.decrypted_secrets
  where name = 'NEWSROOM_RSS_FUNCTION_URL'
  limit 1;

  select decrypted_secret
    into v_cron_secret
  from vault.decrypted_secrets
  where name = 'NEWSROOM_CRON_SECRET'
  limit 1;

  if v_function_url is null
     or v_function_url !~ '^https://[^/]+/functions/v1/news-automation/?$' then
    raise exception 'Create a valid NEWSROOM_RSS_FUNCTION_URL Vault secret first.';
  end if;

  if v_cron_secret is null or length(v_cron_secret) < 32 then
    raise exception 'Create a NEWSROOM_CRON_SECRET Vault secret with at least 32 characters.';
  end if;

  -- Remove only this named job. Other publication or maintenance jobs are untouched.
  for v_job_id in
    select jobid
    from cron.job
    where jobname = 'prime-media-scheduled-rss-fetch'
  loop
    perform cron.unschedule(v_job_id);
  end loop;

  -- The job checks once per minute. The database claim RPC enforces the
  -- administrator-selected 15–1440 minute interval and prevents overlap.
  perform cron.schedule(
    'prime-media-scheduled-rss-fetch',
    '* * * * *',
    $job$
      select net.http_post(
        url := (
          select decrypted_secret
          from vault.decrypted_secrets
          where name = 'NEWSROOM_RSS_FUNCTION_URL'
          limit 1
        ),
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'x-newsroom-cron-secret', (
            select decrypted_secret
            from vault.decrypted_secrets
            where name = 'NEWSROOM_CRON_SECRET'
            limit 1
          )
        ),
        body := '{}'::jsonb
      );
    $job$
  );
end
$$;

-- Verify that the named schedule exists.
select jobid, jobname, schedule, active
from cron.job
where jobname = 'prime-media-scheduled-rss-fetch';
