-- Per-template pass mark (ADR-0045 §3): exams copy passRatio into their template projection. Nullable (expand): a
-- template projected before content sends a ratio cannot start an attempt until it is republished with one.
alter table exams.templates add column pass_ratio numeric check (pass_ratio > 0 and pass_ratio <= 1);

-- The exams_symbolic drainer (ADR-0032): POST /api/internal/jobs/exams-symbolic grades queued symbolic items through
-- the SymPy grader. It runs only while the queue holds messages; one run stays under the 30 s interval, so runs do not
-- overlap and grader concurrency stays at the batch size (20).
select cron.schedule('exams-symbolic', '30 seconds',
  $$select platform.call_job('exams-symbolic') where exists (select 1 from pgmq.q_exams_symbolic)$$);
