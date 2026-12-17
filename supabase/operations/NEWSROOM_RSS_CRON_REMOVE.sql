-- Remove only the Prime Media scheduled RSS collection job.
select cron.unschedule(jobid)
from cron.job
where jobname = 'prime-media-scheduled-rss-fetch';
