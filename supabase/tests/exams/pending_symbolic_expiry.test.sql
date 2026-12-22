begin;
select plan(7);

-- The job's condition, run as the scheduler runs it, with the HTTP call replaced by a plain value.
select set_config('qm.actor', 'system', true);
delete from pgmq.q_exams_symbolic;
delete from exams.exercise_attempts where status = 'GRADING_DEFERRED';
delete from exams.attempt_items where status = 'PENDING_SYMBOLIC';
create function pg_temp.job_called() returns boolean language plpgsql as $$
declare
  called boolean;
begin
  execute replace((select command from cron.job where jobname = 'exams-symbolic'), 'platform.call_job(''exams-symbolic'')', 'true') into called;
  return coalesce(called, false);
end
$$;

select is((select count(*)::int from cron.job where jobname = 'exams-symbolic'), 1, 'exams-symbolic is scheduled once');
select is((select schedule from cron.job where jobname = 'exams-symbolic'), '30 seconds', 'and still every 30 seconds');
select ok(not pg_temp.job_called(), 'nothing waits: not called');

insert into exams.attempts (attempt_id, user_id, mode, status, seed, deadline, submitted_at, created_at) values
  ('01J7EXPA000000000000000001', '01J7EXPS000000000000000001', 'timed', 'SUBMITTED', 1, now(), now() - interval '6 days', now() - interval '9 days');
insert into exams.attempt_items (attempt_id, question_id, user_id, question_version, position, status) values
  ('01J7EXPA000000000000000001', '01J7EXPQ000000000000000001', '01J7EXPS000000000000000001', 1, 0, 'PENDING_SYMBOLIC');
select ok(not pg_temp.job_called(), 'an item submitted 6 days ago, in an attempt started 9 days ago: not called');

update exams.attempts set submitted_at = now() - interval '8 days' where attempt_id = '01J7EXPA000000000000000001';
select ok(pg_temp.job_called(), 'an item pending 8 days after submit: called');

update exams.attempt_items set status = 'NOT_GRADED' where attempt_id = '01J7EXPA000000000000000001';
select ok(not pg_temp.job_called(), 'once it is settled: not called');

select pgmq.send('exams_symbolic', '{}'::jsonb);
select ok(pg_temp.job_called(), 'a queued message: called as before');

select * from finish();
rollback;
