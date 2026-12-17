-- Planner jobs (README §5.7, §7) on the student app through platform.call_job. pg_cron runs in UTC; the digest and
-- streak-at-risk jobs run hourly and act only in their Europe/Stockholm hour, so daylight saving needs no reschedule.
-- planner-reminders runs only while a reminder is due (partial index reminders_due).
select cron.schedule('planner-reminders', '* * * * *',
  $$select platform.call_job('planner-reminders')
     where exists (select 1 from planner.reminders where fired_at is null and due_at <= now())$$);
select cron.schedule('planner-daily-digest', '30 * * * *', $$select platform.call_job('planner-daily-digest')$$);
select cron.schedule('streak-at-risk', '0 * * * *', $$select platform.call_job('streak-at-risk')$$);
