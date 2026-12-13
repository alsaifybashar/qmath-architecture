begin;
select plan(6);

select has_column('exams', 'attempt_items', 'ai_request_id', 'attempt_items.ai_request_id exists');
select has_column('exams', 'attempt_items', 'ai_feedback_key', 'attempt_items.ai_feedback_key exists');

select set_config('qm.actor', 'system', true);
insert into exams.attempts (attempt_id, user_id, mode, status, seed, deadline, submitted_at)
  values ('01J7EXA1000000000000000001', '01J7EXA1000000000000000V01', 'timed', 'SUBMITTED', 1, now(), now());
insert into exams.attempt_items (attempt_id, question_id, user_id, question_version, position, status)
  values ('01J7EXA1000000000000000001', '01J7EXA1000000000000000Q01', '01J7EXA1000000000000000V01', 1, 0, 'GRADING_AI');
select set_config('qm.actor', '', true);

grant usage on schema extensions to qm_exams;
set local role qm_exams;
select set_config('qm.actor', 'system', true);
select lives_ok(
  $$update exams.attempt_items set ai_request_id = '01J7EXA1000000000000000R01', ai_feedback_key = 'u/a/q.json'
     where attempt_id = '01J7EXA1000000000000000001'$$,
  'the module records the AI request and feedback key'
);
select throws_ok(
  $$update exams.attempt_items set ai_request_id = 'not-a-ulid' where attempt_id = '01J7EXA1000000000000000001'$$,
  '23514', null, 'ai_request_id must be a ULID'
);
select set_config('qm.actor', '', true);
select set_config('request.jwt.claims', '{"role": "authenticated", "qm:uid": "01J7EXA1000000000000000V01"}', true);
select throws_ok(
  $$update exams.attempt_items set ai_request_id = '01J7EXA1000000000000000R02' where attempt_id = '01J7EXA1000000000000000001'$$,
  '42501', null, 'a student cannot set the AI request on their own item'
);
select set_config('request.jwt.claims', '', true);
reset role;

create function pg_temp.tutor_denied() returns boolean language plpgsql as $$
begin
  set local role qm_tutor;
  begin
    perform ai_request_id from exams.attempt_items limit 1;
  exception when insufficient_privilege then
    reset role;
    return true;
  end;
  reset role;
  return false;
end
$$;
select ok(pg_temp.tutor_denied(), 'another module role cannot read it');

select * from finish();
rollback;
