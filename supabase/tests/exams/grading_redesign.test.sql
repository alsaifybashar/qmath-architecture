begin;
select plan(11);

select has_column('exams', 'question_bank', 'solution', 'exams.question_bank carries the step-by-step solution');
select has_column('exams', 'attempt_items', 'ai_feedback', 'exam items carry the AI step feedback');
select has_column('exams', 'exercise_attempts', 'ai_feedback', 'exercise attempts carry the AI step feedback');
select has_column('exams', 'attempt_items', 'ai_request_id', 'exam items carry their AI request ID');

select set_config('qm.actor', 'system', true);
grant usage on schema extensions to qm_exams, qm_content;
set local role qm_exams;
insert into exams.attempts (attempt_id, user_id, mode, seed, deadline)
  values ('01J7EXGR000000000000000001', '01J7EXGS000000000000000001', 'timed', 1, now());
select lives_ok(
  $$insert into exams.attempt_items (attempt_id, question_id, user_id, question_version, position, status, ai_request_id, ai_feedback)
    values ('01J7EXGR000000000000000001', '01J7EXGQ000000000000000001', '01J7EXGS000000000000000001', 1, 0, 'NOT_GRADED',
            '01J7EXGA000000000000000001', '{"feedback": "f", "steps": []}')$$,
  'an exam item can be NOT_GRADED, with its request ID and feedback'
);
select lives_ok(
  $$insert into exams.exercise_attempts (attempt_id, user_id, exercise_id, question_version, answer, status)
    values ('01J7EXGE000000000000000001', '01J7EXGS000000000000000001', '01J7EXGQ000000000000000001', 1, '"x"', 'NOT_GRADED')$$,
  'an exercise attempt can be NOT_GRADED'
);
select throws_ok(
  $$update exams.attempt_items set status = 'LOST' where attempt_id = '01J7EXGR000000000000000001'$$,
  '23514', null, 'an unknown item status is still refused'
);
select throws_ok(
  $$update exams.attempt_items set ai_request_id = 'nope' where attempt_id = '01J7EXGR000000000000000001'$$,
  '23514', null, 'the AI request ID is a ULID'
);
select throws_ok(
  $$update exams.attempt_items set ai_feedback = '[]' where attempt_id = '01J7EXGR000000000000000001'$$,
  '23514', null, 'the AI feedback is an object'
);
select throws_ok(
  $$insert into exams.question_bank (question_id, version, type, stem, answer_key, solution, published_at)
    values ('01J7EXGQ000000000000000002', 1, 'tf', '{"en":"Q","sv":"Q"}', 'true', '"text"', now())$$,
  '23514', null, 'the solution is a bilingual object'
);
reset role;

set local role qm_content;
select throws_ok($$select ai_feedback from exams.attempt_items$$, '42501', null, 'another module role cannot read the AI feedback');
reset role;

select * from finish();
rollback;
