begin;
select plan(6);

select has_column('exams', 'exercise_attempts', 'duration_sec', 'an exercise attempt keeps the seconds');
select has_column('exams', 'exercise_attempts', 'hints_used', 'an exercise attempt keeps the hints');

select set_config('qm.actor', 'system', true);
set local role qm_exams;
select lives_ok($$insert into exams.exercise_attempts (attempt_id, user_id, exercise_id, question_version, answer)
  values ('01J7EX0Q0000000000000000B1', '01J7EX0Q0000000000000000V1', '01J7EX0Q0000000000000000E1', 1, '1')$$, 'the release before this one still writes attempts');
select results_eq($$select duration_sec, hints_used from exams.exercise_attempts where attempt_id = '01J7EX0Q0000000000000000B1'$$,
  $$values (0, 0)$$, 'such an attempt is not measured');
select throws_ok($$insert into exams.exercise_attempts (attempt_id, user_id, exercise_id, question_version, answer, duration_sec)
  values ('01J7EX0Q0000000000000000B2', '01J7EX0Q0000000000000000V1', '01J7EX0Q0000000000000000E1', 1, '1', 3601)$$, '23514', null, 'at most an hour');
select throws_ok($$insert into exams.exercise_attempts (attempt_id, user_id, exercise_id, question_version, answer, hints_used)
  values ('01J7EX0Q0000000000000000B3', '01J7EX0Q0000000000000000V1', '01J7EX0Q0000000000000000E1', 1, '1', 4)$$, '23514', null, 'at most 3 hints');
reset role;

select * from finish();
rollback;
