begin;
select plan(16);

select has_table('planner', 'reminder_pauses', 'planner.reminder_pauses exists');
select ok((select relrowsecurity from pg_class where oid = 'planner.reminder_pauses'::regclass), 'RLS is on');
select ok(not has_function_privilege('qm_planner', 'planner.purge_retention()', 'execute'), 'only cron runs the purge');

-- Cancellations, kept so that a late request cannot pause the student again.
select has_table('planner', 'erasure_cancellations', 'planner.erasure_cancellations exists');
select ok((select relrowsecurity from pg_class where oid = 'planner.erasure_cancellations'::regclass), 'RLS is on for cancellations');
select has_column('planner', 'reminder_pauses', 'event_at', 'a pause knows the time of its request');
insert into planner.erasure_cancellations (user_id, erasure_request_id, event_at, created_at) values
  ('01J7P10S00000000000000000B', 'er_b', now(), now() - interval '34 days'),
  ('01J7P10S00000000000000000C', 'er_c', now(), now() - interval '36 days'),
  ('01J7P10S00000000000000000D', 'er_d', now(), now()),
  ('01J7P10S00000000000000000E', 'er_e', now(), now());
insert into planner.reminder_pauses (user_id, erasure_request_id) values
  ('01J7P10S00000000000000000B', 'er_b2'), ('01J7P10S00000000000000000C', 'er_c');
insert into planner.tombstones (user_id) values ('01J7P10S00000000000000000D');
select planner.purge_retention();
select is(
  (select array_agg(erasure_request_id order by erasure_request_id) from planner.erasure_cancellations where user_id like '01J7P10S%'),
  array['er_b', 'er_e'], 'a cancellation goes after 35 days, or at once for an erased student'
);
select is(
  (select array_agg(erasure_request_id) from planner.reminder_pauses where user_id like '01J7P10S%'),
  array['er_b2'], 'the purge ends the pause of a cancelled request, and no other'
);

grant usage on schema extensions to qm_planner, qm_notifications;

set local role qm_planner;
select set_config('qm.actor', 'system', true);
select lives_ok(
  $$insert into planner.reminder_pauses (user_id, erasure_request_id) values ('01J7P10S00000000000000000A', 'er_1')$$,
  'the consumer pauses a student as the system actor, also the version before event_at'
);
select lives_ok(
  $$insert into planner.erasure_cancellations (user_id, erasure_request_id, event_at) values ('01J7P10S00000000000000000A', 'er_0', now())$$,
  'the consumer stores a cancellation as the system actor'
);
select set_config('qm.actor', '', true);
select set_config('request.jwt.claims', '{"role": "authenticated", "qm:uid": "01J7P10S00000000000000000A"}', true);
select is((select count(*)::int from planner.reminder_pauses), 0, 'a student cannot read pauses, not even their own');
select throws_ok(
  $$insert into planner.reminder_pauses (user_id, erasure_request_id) values ('01J7P10S00000000000000000A', 'er_2')$$,
  '42501', null, 'a student cannot write a pause'
);
select is((select count(*)::int from planner.erasure_cancellations), 0, 'a student cannot read cancellations, not even their own');
select throws_ok(
  $$insert into planner.erasure_cancellations (user_id, erasure_request_id, event_at) values ('01J7P10S00000000000000000A', 'er_2', now())$$,
  '42501', null, 'a student cannot write a cancellation'
);
reset role;

set local role qm_notifications;
select throws_ok($$select 1 from planner.reminder_pauses$$, '42501', null, 'another module role is denied');
select throws_ok($$select 1 from planner.erasure_cancellations$$, '42501', null, 'another module role is denied the cancellations');
reset role;

select * from finish();
rollback;
