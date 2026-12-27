-- profile.inactivity_sweep: who may run it, and where it is scheduled. What it does is tested in retention/schedule.test.sql.
begin;
select plan(4);

select is((select schedule from cron.job where jobname = 'profile-inactivity'), '10 3 * * *', 'the sweep runs daily, after erasure-execute');
select is(
  (select array_agg(r) from unnest(array['anon', 'authenticated', 'service_role', 'qm_profile', 'qm_admin']) r
   where has_function_privilege(r, 'profile.inactivity_sweep(integer)', 'execute')),
  null, 'only the job (the owner) can run the sweep');
select ok(exists (select 1 from platform.event_producers where module = 'profile' and detail_type = 'user.inactivity.warned'), 'profile may publish the warning');
select is((select array_agg(queue) from platform.subscriptions where detail_type = 'user.inactivity.warned'), array['notifications_events'],
  'only notifications hears of the warning');

select * from finish();
rollback;
