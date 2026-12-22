-- The exams-symbolic job also sets exam items still PENDING_SYMBOLIC 7 days after submit to NOT_GRADED and finalises
-- the attempt. Their message dead-lettered, so the queue is usually empty: the job is also called while such an item
-- waits. attempt_items_pending already indexes the pending items. The interval matches DEFERRED_EXPIRY_MS in
-- exams/symbolic/drain.ts.
select cron.schedule('exams-symbolic', '30 seconds',
  $$select platform.call_job('exams-symbolic') where exists (select 1 from pgmq.q_exams_symbolic)
      or exists (select 1 from exams.exercise_attempts where status = 'GRADING_DEFERRED' and created_at < now() - interval '7 days')
      or exists (select 1 from exams.attempt_items i join exams.attempts a on a.attempt_id = i.attempt_id
                  where i.status = 'PENDING_SYMBOLIC' and a.status = 'SUBMITTED' and a.submitted_at < now() - interval '7 days')$$);
