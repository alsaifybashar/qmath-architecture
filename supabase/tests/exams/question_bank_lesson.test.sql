begin;
select plan(4);
grant usage on schema extensions to qm_exams;

select has_index('exams', 'question_bank', 'question_bank_lesson', array['lesson_id', 'item_id'], 'a lesson''s exercises are found by index');
select is(
  (select pg_get_expr(indpred, indrelid) from pg_index where indexrelid = 'exams.question_bank_lesson'::regclass),
  '((item_type = ''exercise''::text) AND (unpublished_at IS NULL))',
  'and only published exercises are indexed'
);

-- Student B's attempt at an exercise of the lesson (synthetic IDs), written as the module's system actor would.
select set_config('qm.actor', 'system', true);
insert into exams.question_bank (item_id, item_type, question_id, lesson_id, version, type, stem, answer_key, published_at)
values ('01J7EXQN00000000000000000X', 'exercise', '01J7EXQN00000000000000000Q', '01J7EXQN00000000000000000C', 1, 'tf', '{"en": "Q", "sv": "Q"}', 'true', now());
insert into exams.exercise_attempts (attempt_id, user_id, exercise_id, question_version, answer, status)
values ('01J7EXQN00000000000000000T', '01J7EXQN00000000000000000B', '01J7EXQN00000000000000000X', 1, 'true', 'GRADED');
select set_config('qm.actor', '', true);

-- The latest-attempts query of exams-repo latestLessonAttempts, for the student ID in `uid`.
create function pg_temp.latest(uid text) returns integer language sql as $$
  select count(*)::int from exams.question_bank q
   cross join lateral (select * from exams.exercise_attempts a where a.user_id = uid and a.exercise_id = q.item_id
                        order by a.attempt_id desc limit 1) x
   where q.lesson_id = '01J7EXQN00000000000000000C' and q.item_type = 'exercise' and q.unpublished_at is null
$$;

set local role qm_exams;
select set_config('request.jwt.claims', '{"role": "authenticated", "qm:uid": "01J7EXQN00000000000000000B"}', true);
select is(pg_temp.latest('01J7EXQN00000000000000000B'), 1, 'student B gets their latest attempt at the lesson');
select set_config('request.jwt.claims', '{"role": "authenticated", "qm:uid": "01J7EXQN00000000000000000A"}', true);
select is(pg_temp.latest('01J7EXQN00000000000000000B'), 0, 'student A gets none of B''s, even asking for B''s ID');
reset role;

select * from finish();
rollback;
