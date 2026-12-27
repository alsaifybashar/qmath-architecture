begin;
select plan(11);

grant usage on schema extensions to qm_exams, qm_content, authenticated;

select has_column('exams', 'exercise_attempts', 'params', 'an exercise attempt keeps its question');
select has_column('exams', 'exercise_attempts', 'draw', 'an exercise attempt has the number of its draw');
select has_index('exams', 'exercise_attempts', 'exercise_attempts_no_params', array['exercise_id'], 'old attempts are found by exercise');
select ok((select relrowsecurity from pg_class where oid = 'exams.exercise_attempts'::regclass), 'row level security stays on');

select set_config('qm.actor', 'system', true);
set local role qm_exams;
select lives_ok($$insert into exams.exercise_attempts (attempt_id, user_id, exercise_id, question_version, answer)
  values ('01J7EX0Q0000000000000000A1', '01J7EX0Q0000000000000000V1', '01J7EX0Q0000000000000000E1', 1, '1')$$, 'the release before this one still writes attempts');
select results_eq($$select params, draw from exams.exercise_attempts where attempt_id = '01J7EX0Q0000000000000000A1'$$,
  $$values ('{}'::jsonb, null::integer)$$, 'such an attempt has no question and no draw');
select lives_ok($$insert into exams.exercise_attempts (attempt_id, user_id, exercise_id, question_version, answer, params, draw)
  values ('01J7EX0Q0000000000000000A2', '01J7EX0Q0000000000000000V1', '01J7EX0Q0000000000000000E1', 1, '1', '{"answer_key": 1}', 1)$$, 'the module stores the question and the draw');
select throws_ok($$insert into exams.exercise_attempts (attempt_id, user_id, exercise_id, question_version, answer, draw)
  values ('01J7EX0Q0000000000000000A3', '01J7EX0Q0000000000000000V1', '01J7EX0Q0000000000000000E1', 1, '1', 0)$$, '23514', null, 'draws count from 1');

select set_config('qm.actor', 'student', true);
select set_config('request.jwt.claims', '{"qm:uid":"01J7EX0Q0000000000000000V2"}', true);
select is_empty($$select params from exams.exercise_attempts where user_id = '01J7EX0Q0000000000000000V1'$$, 'another student has no access');
reset role;

set local role qm_content;
select throws_ok($$select params from exams.exercise_attempts$$, '42501', null, 'another module cannot read it');
reset role;

set local role authenticated;
select throws_ok($$select params from exams.exercise_attempts$$, '42501', null, 'a student cannot read the key');
reset role;

select * from finish();
rollback;
