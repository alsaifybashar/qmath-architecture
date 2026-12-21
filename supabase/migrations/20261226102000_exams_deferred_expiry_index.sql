-- F-10: the exams-symbolic job sets exercise checks still GRADING_DEFERRED after a day to NOT_GRADED every 30 s. This
-- partial index keeps that update off a full scan of exams.exercise_attempts; it holds only the few deferred rows.
create index exercise_attempts_deferred on exams.exercise_attempts (created_at) where status = 'GRADING_DEFERRED';
