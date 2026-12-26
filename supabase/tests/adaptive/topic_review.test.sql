begin;
select plan(7);

select has_column('adaptive', 'mastery', 'review_days', 'a topic has a review interval');
select ok((select relrowsecurity from pg_class where oid = 'adaptive.mastery'::regclass), 'RLS is on');

grant usage on schema extensions to qm_adaptive, qm_exams;
set local role qm_adaptive;
select set_config('qm.actor', 'system', true);
insert into adaptive.mastery (user_id, topic_id, course_id, mastery, source_event_at)
values ('01J7AD0S00000000000000000A', '01J7AD0T00000000000000000A', '01J7AD0C00000000000000000A', 0.9, now()),
       ('01J7AD0S00000000000000000B', '01J7AD0T00000000000000000A', '01J7AD0C00000000000000000A', 0.9, now());
update adaptive.mastery set review_days = 14 where user_id = '01J7AD0S00000000000000000B';
select throws_ok('update adaptive.mastery set review_days = 61', '23514', null, 'an interval is at most 60 days');

select set_config('qm.actor', '', true);
select set_config('request.jwt.claims', '{"role": "authenticated", "qm:uid": "01J7AD0S00000000000000000A"}', true);
select results_eq('select user_id, review_days::int from adaptive.mastery', $$values ('01J7AD0S00000000000000000A', 1)$$,
  'a student reads only their own interval, 1 day by default');
update adaptive.mastery set review_days = 60;
select results_eq('select review_days::int from adaptive.mastery', array[1], 'a student cannot put their own review off');
select set_config('request.jwt.claims', '{"role": "authenticated", "qm:uid": "01J7AD0S00000000000000000B"}', true);
select results_eq('select review_days::int from adaptive.mastery', array[14], 'the module stores an interval');
reset role;

set local role qm_exams;
select throws_ok('select review_days from adaptive.mastery', '42501', null, 'another module role cannot read it');
reset role;

select * from finish();
rollback;
