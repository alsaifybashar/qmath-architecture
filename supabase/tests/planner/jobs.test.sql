begin;
select plan(6);

select is((select schedule from cron.job where jobname = 'planner-reminders'), '* * * * *', 'planner-reminders runs every minute');
select is((select schedule from cron.job where jobname = 'planner-daily-digest'), '30 * * * *',
  'planner-daily-digest runs hourly at :30 and acts in the 06 Stockholm hour');
select is((select schedule from cron.job where jobname = 'streak-at-risk'), '2 * * * *',
  'streak-at-risk runs hourly and acts in the 19 Stockholm hour');

delete from vault.secrets where name in ('qmath_app_base_url', 'qmath_consumer_secret');
select vault.create_secret('https://app.test/', 'qmath_app_base_url');
select vault.create_secret('test-secret', 'qmath_consumer_secret');
delete from planner.reminders where fired_at is null and due_at <= now();

create temp table reminders_cmd as select command from cron.job where jobname = 'planner-reminders';
create function pg_temp.run_reminders_cron() returns void language plpgsql as $$
begin
  execute (select command from reminders_cmd);
end $$;
create function pg_temp.reminders_calls() returns bigint language sql as $$
  select count(*) from net.http_request_queue where url = 'https://app.test/api/internal/jobs/planner-reminders'
$$;

select pg_temp.run_reminders_cron();
select is(pg_temp.reminders_calls(), 0::bigint, 'no due reminder: planner-reminders is not called');

insert into planner.items (item_id, user_id, type, title, due_at)
values ('01J7P10J0B00000000000000XT', '01J7P10J0B00000000000000XS', 'task', 'Synthetic item', now() + interval '1 hour');
insert into planner.reminders (reminder_id, item_id, user_id, offset_min, channels, due_at)
values ('01J7P10J0B00000000000000RA', '01J7P10J0B00000000000000XT', '01J7P10J0B00000000000000XS', 60, array['inapp'],
        now() + interval '5 minutes');
select pg_temp.run_reminders_cron();
select is(pg_temp.reminders_calls(), 0::bigint, 'a reminder due later does not call the job');

update planner.reminders set due_at = now() - interval '1 second' where reminder_id = '01J7P10J0B00000000000000RA';
select pg_temp.run_reminders_cron();
select is(pg_temp.reminders_calls(), 1::bigint, 'a due reminder calls planner-reminders');

select * from finish();
rollback;
