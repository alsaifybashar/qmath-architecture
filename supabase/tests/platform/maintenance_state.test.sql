begin;
select plan(6);

grant usage on schema extensions to qm_profile, qm_content;

select is((select count(*)::int from platform.subscriptions where detail_type = 'config.deployed'), 11,
  'every module with student routes, plus analytics and admin, receives config.deployed');
select is((select count(*)::int from pg_tables where tablename = 'maintenance_state' and rowsecurity), 10,
  'ten module schemas keep their own maintenance copy with RLS on');

set local role qm_profile;
select set_config('qm.actor', 'system', true);
select lives_ok($$insert into profile.maintenance_state (module, enabled, version, event_time) values ('profile', true, '1', now())$$,
  'the module consumer writes its copy');
select throws_ok($$insert into profile.maintenance_state (module, enabled, version, event_time) values ('content', true, '1', now())$$,
  '23514', null, 'only for its own module');
select set_config('qm.actor', '', true);
select is((select count(*)::int from profile.maintenance_state), 0, 'nothing without the system flag');
select throws_ok($$select * from content.maintenance_state$$, '42501', null, 'another module''s copy is out of reach');
reset role;

select * from finish();
rollback;
