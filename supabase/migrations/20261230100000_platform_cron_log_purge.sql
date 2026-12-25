-- pg_cron never trims its own run log, and the jobs add about 30,000 rows (7.5 MB) a day.
select cron.schedule('cron-log-purge', '25 3 * * *',
  $$delete from cron.job_run_details where start_time < now() - interval '3 days'$$);
