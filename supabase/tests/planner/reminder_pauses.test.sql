begin;
select plan(13);

select has_table('planner', 'reminder_pauses', 'planner.reminder_pauses exists');
select ok((select relrowsecurity from pg_class where oid = 'planner.reminder_pauses'::regclass), 'RLS is on');
select ok(not has_function_privilege('qm_planner', 'planner.purge_retention()', 'execute'), 'only cron runs the purge');
select col_default_is('planner', 'reminder_pauses', 'cancelled', 'false', 'a pause is open unless it says otherwise');
select col_not_null('planner', 'reminder_pauses', 'event_at', 'a pause knows the time of its event');

insert into planner.reminder_pauses (user_id, erasure_request_id, cancelled, updated_at) values
  ('01J7P10S00000000000000000B', 'er_b', true, now() - interval '34 days'),
  ('01J7P10S00000000000000000C', 'er_c', true, now() - interval '36 days'),
  ('01J7P10S00000000000000000D', 'er_d', false, now() - interval '36 days');
select planner.purge_retention();
select is(
  (select array_agg(erasure_request_id order by erasure_request_id) from planner.reminder_pauses where erasure_request_id in ('er_b', 'er_c', 'er_d')),
  array['er_b', 'er_d'], 'a cancelled pause goes after 35 days, an open one stays'
);

grant usage on schema extensions to qm_planner, qm_notifications;

set local role qm_planner;
select set_config('qm.actor', 'system', true);
select lives_ok(
  $$insert into planner.reminder_pauses (user_id, erasure_request_id) values ('01J7P10S00000000000000000A', 'er_1')$$,
  'the consumer pauses a student as the system actor, also the version before cancelled and event_at'
);
select is(
  (select (cancelled, event_at)::text from planner.reminder_pauses where user_id = '01J7P10S00000000000000000A'),
  (select (false, now())::text), 'that pause is open and dated now'
);
select lives_ok(
  $$update planner.reminder_pauses set cancelled = true where user_id = '01J7P10S00000000000000000A'$$, 'the consumer marks a pause cancelled'
);
select lives_ok(
  $$delete from planner.reminder_pauses where user_id = '01J7P10S00000000000000000A' and erasure_request_id = 'er_1'$$,
  'the version before can still delete a pause'
);
insert into planner.reminder_pauses (user_id, erasure_request_id) values ('01J7P10S00000000000000000A', 'er_1');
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
