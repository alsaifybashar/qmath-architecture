begin;
select plan(7);

select has_table('planner', 'reminder_pauses', 'planner.reminder_pauses exists');
select ok((select relrowsecurity from pg_class where oid = 'planner.reminder_pauses'::regclass), 'RLS is on');
select ok(not has_function_privilege('qm_planner', 'planner.purge_retention()', 'execute'), 'only cron runs the purge');

grant usage on schema extensions to qm_planner, qm_notifications;

set local role qm_planner;
select set_config('qm.actor', 'system', true);
select lives_ok(
  $$insert into planner.reminder_pauses (user_id, erasure_request_id) values ('01J7P10S00000000000000000A', 'er_1')$$,
  'the consumer pauses a student as the system actor'
);
select set_config('qm.actor', '', true);
select set_config('request.jwt.claims', '{"role": "authenticated", "qm:uid": "01J7P10S00000000000000000A"}', true);
select is((select count(*)::int from planner.reminder_pauses), 0, 'a student cannot read pauses, not even their own');
select throws_ok(
  $$insert into planner.reminder_pauses (user_id, erasure_request_id) values ('01J7P10S00000000000000000A', 'er_2')$$,
  '42501', null, 'a student cannot write a pause'
);
reset role;

set local role qm_notifications;
select throws_ok($$select 1 from planner.reminder_pauses$$, '42501', null, 'another module role is denied');
reset role;

select * from finish();
rollback;
