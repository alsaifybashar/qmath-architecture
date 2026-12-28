-- What the sweep does is tested in retention/schedule.test.sql.
begin;
select plan(10);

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
select is(
  (select array_agg(r) from unnest(array['anon', 'authenticated', 'service_role', 'qm_profile']) r
   where has_function_privilege(r, 'profile.inactivity_job()', 'execute')),
  null, 'no module role can run the job function');
select ok(has_table_privilege('qm_profile', 'profile.inactivity_runs', 'select') and not has_table_privilege('qm_profile', 'profile.inactivity_runs', 'insert') and not has_table_privilege('qm_profile', 'profile.inactivity_runs', 'update')
  and not has_table_privilege('qm_profile', 'profile.inactivity_runs', 'delete')
  and not has_table_privilege('anon', 'profile.inactivity_runs', 'select'), 'the profile role can read the last counts, not write them');
select ok((select relrowsecurity from pg_class where oid = 'profile.inactivity_runs'::regclass), 'the counts table has row-level security');
select ok(position('platform.call_job(''profile-inactivity'')' in (select command from cron.job where jobname = 'profile-inactivity')) > 0, 'the app is called through call_job when a failure was counted');
select ok(exists (select 1 from platform.event_producers where module = 'profile' and detail_type = 'user.inactivity.warned'), 'profile may publish the warning');
select is((select array_agg(queue) from platform.subscriptions where detail_type = 'user.inactivity.warned'), array['notifications_events'],
  'only notifications hears of the warning');

select * from finish();
rollback;
