-- What the sweep does is tested in retention/schedule.test.sql.
begin;
select plan(6);

select is((select schedule from cron.job where jobname = 'profile-inactivity'), '10 3 * * *', 'the sweep runs daily, after erasure-execute');
select is(
  (select array_agg(r) from unnest(array['anon', 'authenticated', 'service_role', 'qm_profile', 'qm_content', 'qm_exams', 'qm_tutor', 'qm_analytics',
     'qm_adaptive', 'qm_planner', 'qm_notifications', 'qm_gamification', 'qm_billing', 'qm_admin', 'qm_content_premium_reader', 'qm_admin_consumer']) r
   where has_function_privilege(r, 'profile.inactivity_sweep(integer)', 'execute')),
  null, 'only the job (the owner) can run the sweep');
select is(
  (select array_agg(r) from unnest(array['anon', 'authenticated', 'service_role', 'qm_profile', 'qm_content', 'qm_exams', 'qm_tutor', 'qm_analytics',
     'qm_adaptive', 'qm_planner', 'qm_notifications', 'qm_gamification', 'qm_billing', 'qm_admin', 'qm_content_premium_reader', 'qm_admin_consumer']) r
   where has_function_privilege(r, 'profile.active_since(text, timestamptz)', 'execute')),
  null, 'no role can ask when a student was last active');
select is(
  (select array_agg(r) from unnest(array['anon', 'authenticated', 'service_role', 'qm_profile', 'qm_content', 'qm_exams', 'qm_tutor', 'qm_analytics',
     'qm_adaptive', 'qm_planner', 'qm_notifications', 'qm_gamification', 'qm_billing', 'qm_admin', 'qm_content_premium_reader', 'qm_admin_consumer']) r
   where has_function_privilege(r, 'profile.inactivity_run(integer)', 'execute')),
  null, 'only the job (the owner) can run the sweep that counts failures');
select ok(exists (select 1 from platform.event_producers where module = 'profile' and detail_type = 'user.inactivity.warned'), 'profile may publish the warning');
select is((select array_agg(queue) from platform.subscriptions where detail_type = 'user.inactivity.warned'), array['notifications_events'],
  'only notifications hears of the warning');

select * from finish();
rollback;
