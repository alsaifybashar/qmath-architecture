begin;
select plan(13);

select has_table('adaptive', 'practice_days', 'adaptive.practice_days exists');
select has_column('adaptive', 'practice_days', c, format('it has %s', c))
from unnest(array['tenant_id', 'class_id', 'created_at', 'updated_at']) as c;
select policies_are('adaptive', 'practice_days', array['practice_days_system', 'practice_days_own_read']);
select ok((select relrowsecurity from pg_class where oid = 'adaptive.practice_days'::regclass), 'RLS is on');

grant usage on schema extensions to qm_adaptive, qm_exams;
set local role qm_adaptive;
select set_config('qm.actor', 'system', true);
insert into adaptive.practice_days (user_id, topic_id, day, failed)
values ('01J7AD0S00000000000000000A', '01J7AD0T00000000000000000A', '2026-12-01', true), ('01J7AD0S00000000000000000B', '01J7AD0T00000000000000000A', '2026-12-01', false);
select throws_ok(
  $$insert into adaptive.practice_days (user_id, topic_id, day, failed) values ('01J7AD0S00000000000000000A', '01J7AD0T00000000000000000A', '2026-12-01', false)$$,
  '23505', null, 'a topic has one row per date'
);

select set_config('qm.actor', '', true);
select set_config('request.jwt.claims', '{"role": "authenticated", "qm:uid": "01J7AD0S00000000000000000A"}', true);
update adaptive.practice_days set failed = false;
select results_eq('select user_id, failed from adaptive.practice_days', $$values ('01J7AD0S00000000000000000A', true)$$,
  'a student reads only their own practice and cannot change it');
select throws_ok(
  $$insert into adaptive.practice_days (user_id, topic_id, day, failed) values ('01J7AD0S00000000000000000A', '01J7AD0T00000000000000000B', '2026-12-01', false)$$,
  '42501', null, 'a student cannot write their own rows'
);
reset role;

set local role qm_exams;
select throws_ok('select 1 from adaptive.practice_days', '42501', null, 'another module role cannot read it');
reset role;

insert into adaptive.tombstones (user_id) values ('01J7AD0S00000000000000000B');
select adaptive.purge_retention();
select results_eq('select user_id from adaptive.practice_days', array['01J7AD0S00000000000000000A'], 'the purge deletes the rows of a tombstoned user only');
select ok(not has_function_privilege('qm_adaptive', 'adaptive.purge_retention()', 'execute'), 'still only cron runs the purge');

select * from finish();
rollback;
