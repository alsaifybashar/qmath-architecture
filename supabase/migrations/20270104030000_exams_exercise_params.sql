-- LRN-04c: an exercise attempt keeps its question as the student had it, like exams.attempt_items.params. It holds the
-- key, so only the module's role reads it. '{}' is an attempt from before this, which reads exams.question_bank.
-- `draw` counts the student's draws of an exercise with random numbers; null for an exercise without them.
alter table exams.exercise_attempts
  add column params jsonb not null default '{}'::jsonb,
  add column draw integer check (draw > 0);

-- The attempts from before that. The first version of an exercise with variables copies the fixed question to them
-- (exams/templates/projection.ts); new attempts never enter this index.
create index exercise_attempts_no_params on exams.exercise_attempts (exercise_id) where params = '{}'::jsonb;
