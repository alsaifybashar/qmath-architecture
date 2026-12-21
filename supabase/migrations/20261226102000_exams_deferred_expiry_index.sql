-- F-10: the exams-symbolic job sets exercise checks still GRADING_DEFERRED after 7 days to NOT_GRADED. This partial
-- index keeps that check off a full scan of exams.exercise_attempts; it holds only the few deferred rows.
create index exercise_attempts_deferred on exams.exercise_attempts (created_at) where status = 'GRADING_DEFERRED';

-- The stuck rows exist because their message dead-lettered, so the queue is usually empty: the job is also called while
-- an expired deferred check waits. The interval matches DEFERRED_EXPIRY_MS in exams/symbolic/drain.ts.
select cron.schedule('exams-symbolic', '30 seconds',
  $$select platform.call_job('exams-symbolic') where exists (select 1 from pgmq.q_exams_symbolic)
      or exists (select 1 from exams.exercise_attempts where status = 'GRADING_DEFERRED' and created_at < now() - interval '7 days')$$);
