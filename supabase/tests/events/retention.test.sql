begin;
select plan(7);

grant usage on schema extensions to qm_exams;
select platform.enable_events('exams');
select platform.enable_events('analytics');

insert into exams.processed_events (event_id, processed_at) values
  ('01JTESTOLD0000000000000001', now() - interval '8 days'),
  ('01JTESTNEW0000000000000001', now() - interval '6 days');
insert into analytics.processed_events (event_id, processed_at) values
  ('01JTESTOLD0000000000000002', now() - interval '30 days');

select is(platform.purge_processed_events(), 2, 'rows older than 7 days are purged in every module');
select is((select count(*)::int from exams.processed_events where event_id like '01JTEST%'), 1, 'a 6-day-old row is kept');
select is((select count(*)::int from analytics.processed_events where event_id like '01JTEST%'), 0, 'analytics rows past 7 days are gone');
select throws_ok($$select platform.purge_processed_events(interval '1 day')$$, '22023', null, 'a window under 7 days is refused');
select is((select schedule from cron.job where jobname = 'processed-events-purge'), '15 3 * * *', 'the purge runs nightly');

set local role qm_exams;
select throws_ok($$select platform.purge_processed_events()$$, '42501', null, 'module roles cannot run the purge');
reset role;
select ok(not has_function_privilege('authenticated', 'platform.purge_processed_events(interval)', 'execute'), 'authenticated cannot run the purge');

select * from finish();
rollback;
