-- Removes only scheduled AI editorial preparation. RSS and article publication jobs are untouched.
do $$
declare v_job_id bigint;
begin
  for v_job_id in select jobid from cron.job where jobname = 'prime-media-scheduled-editorial-preparation' loop
    perform cron.unschedule(v_job_id);
  end loop;
end
$$;
