begin;
select plan(15);

select has_table('notifications', 'erasure_events', 'notifications.erasure_events exists');
select ok((select relrowsecurity from pg_class where oid = 'notifications.erasure_events'::regclass), 'RLS is on');
select ok(
  exists (select 1 from platform.subscriptions where detail_type = 'user.deletion.cancelled' and queue = 'notifications_events' and filter is null),
  'notifications receives user.deletion.cancelled (events.md §3)'
);
select ok(not has_function_privilege('qm_notifications', 'notifications.purge_retention()', 'execute'), 'only cron runs the purge');

grant usage on schema extensions to qm_notifications, qm_planner;

set local role qm_notifications;
select set_config('qm.actor', 'system', true);
select lives_ok(
  $$insert into notifications.erasure_events (user_id, erasure_request_id, kind, event_at) values
      ('01J7NT1S00000000000000000A', 'er_a', 'requested', now()), ('01J7NT1S00000000000000000A', 'er_a', 'cancelled', now())$$,
  'the consumer stores a request and its cancellation as the system actor'
);
select throws_ok(
  $$insert into notifications.erasure_events (user_id, erasure_request_id, kind, event_at) values ('01J7NT1S00000000000000000A', 'er_a', 'other', now())$$,
  '23514', null, 'no other kind is stored'
);
select set_config('qm.actor', '', true);
select set_config('request.jwt.claims', '{"role": "authenticated", "qm:uid": "01J7NT1S00000000000000000A"}', true);
select is((select count(*)::int from notifications.erasure_events), 0, 'a student cannot read the events, not even their own');
select throws_ok(
  $$insert into notifications.erasure_events (user_id, erasure_request_id, kind, event_at) values ('01J7NT1S00000000000000000A', 'er_x', 'cancelled', now())$$,
  '42501', null, 'a student cannot write one'
);
select set_config('request.jwt.claims', '{"role": "authenticated", "qm:uid": "01J7NT1S00000000000000000B"}', true);
select is((select count(*)::int from notifications.erasure_events), 0, 'another student cannot read them');
reset role;

set local role qm_planner;
select throws_ok($$select 1 from notifications.erasure_events$$, '42501', null, 'another module role is denied');
reset role;
set local role authenticated;
select throws_ok($$select 1 from notifications.erasure_events$$, '42501', null, 'the API role is denied');
reset role;

-- Retention, through the job's own command.
insert into notifications.erasure_events (user_id, erasure_request_id, kind, event_at, created_at) values
  ('01J7NT1S00000000000000000B', 'er_b', 'cancelled', now(), now() - interval '35 days' + interval '1 minute'),
  ('01J7NT1S00000000000000000C', 'er_c', 'cancelled', now(), now() - interval '35 days' - interval '1 minute'),
  ('01J7NT1S00000000000000000C', 'er_c', 'requested', now(), now() - interval '36 days'),
  ('01J7NT1S00000000000000000D', 'er_d', 'cancelled', now(), now());
insert into notifications.tombstones (user_id) values ('01J7NT1S00000000000000000D');
select is((select command from cron.job where jobname = 'notifications-retention' and active), 'select notifications.purge_retention()', 'the nightly job runs the purge');
select lives_ok('select notifications.purge_retention()', 'the purge runs');
select is(
  (select array_agg(erasure_request_id order by erasure_request_id, kind) from notifications.erasure_events where user_id like '01J7NT1S%'),
  array['er_a', 'er_a', 'er_b'], 'an event goes after 35 days, or at once for an erased student'
);
select is(
  (select count(*)::int from information_schema.columns where table_schema = 'notifications' and table_name = 'erasure_events' and column_name in ('tenant_id', 'created_at', 'updated_at')),
  3, 'the table carries tenant_id, created_at and updated_at'
);

select * from finish();
rollback;
