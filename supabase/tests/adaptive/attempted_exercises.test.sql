begin;
select plan(19);

select has_table('adaptive', 'attempted_exercises', 'adaptive.attempted_exercises exists');
select has_column('adaptive', 'attempted_exercises', c, format('it has %s', c))
from unnest(array['tenant_id', 'class_id', 'created_at', 'updated_at']) as c;
select col_type_is('adaptive', 'attempted_exercises', c, 'timestamp with time zone', format('%s is a time', c))
from unnest(array['last_wrong_at', 'last_right_at']) as c;
select col_is_null('adaptive', 'attempted_exercises', c, format('%s can be empty, as for answers from before it', c))
from unnest(array['last_wrong_at', 'last_right_at']) as c;
select has_column('adaptive', 'recommendations', 'topic_id', 'a recommendation can name its topic');
select policies_are('adaptive', 'attempted_exercises', array['attempted_exercises_system', 'attempted_exercises_own_read']);
select ok((select relrowsecurity from pg_class where oid = 'adaptive.attempted_exercises'::regclass), 'RLS is on');

grant usage on schema extensions to qm_adaptive, qm_exams;
set local role qm_adaptive;
select set_config('qm.actor', 'system', true);
insert into adaptive.attempted_exercises (user_id, exercise_id)
values ('01J7AD0S00000000000000000A', '01J7AD0Y00000000000000000A'), ('01J7AD0S00000000000000000B', '01J7AD0Y00000000000000000B');

update adaptive.attempted_exercises set last_wrong_at = '2026-12-01T12:00:00Z', last_right_at = '2026-12-02T12:00:00Z' where user_id = '01J7AD0S00000000000000000A';

select set_config('qm.actor', '', true);
select set_config('request.jwt.claims', '{"role": "authenticated", "qm:uid": "01J7AD0S00000000000000000A"}', true);
select results_eq('select user_id from adaptive.attempted_exercises', array['01J7AD0S00000000000000000A'], 'a student reads only their own rows');
select results_eq('select last_right_at > last_wrong_at from adaptive.attempted_exercises', array[true], 'and the times in them');
select throws_ok(
  $$insert into adaptive.attempted_exercises (user_id, exercise_id) values ('01J7AD0S00000000000000000A', '01J7AD0Y00000000000000000B')$$,
  '42501', null, 'a student cannot write their own rows'
);
reset role;

set local role qm_exams;
select throws_ok('select 1 from adaptive.attempted_exercises', '42501', null, 'another module role cannot read it');
reset role;

insert into adaptive.tombstones (user_id) values ('01J7AD0S00000000000000000B');
select lives_ok('select adaptive.purge_retention()', 'the purge runs');
select results_eq('select user_id from adaptive.attempted_exercises', array['01J7AD0S00000000000000000A'], 'the purge deletes the rows of a tombstoned user only');
select ok(not has_function_privilege('qm_adaptive', 'adaptive.purge_retention()', 'execute'), 'still only cron runs the purge');

select * from finish();
rollback;
