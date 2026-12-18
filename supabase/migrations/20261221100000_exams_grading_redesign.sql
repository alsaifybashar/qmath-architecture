-- ADR-0047: final answer first, AI grades final, no human review (README §5.3).
-- Expand only: NEEDS_REVIEW, `provisional` and exams.review_requests stay until a later contract migration, so the
-- deployment that is still running keeps working while this one rolls out.

-- The step-by-step solution {en, sv} from content's ExamContentSource, shown after every exercise attempt and on review.
alter table exams.question_bank add column solution jsonb check (solution is null or jsonb_typeof(solution) = 'object');

-- The AI's step feedback {feedback, steps[]}, copied from the grader's feedback file. Erased with the rows; never exported.
alter table exams.attempt_items add column ai_feedback jsonb check (ai_feedback is null or jsonb_typeof(ai_feedback) = 'object');
alter table exams.exercise_attempts add column ai_feedback jsonb check (ai_feedback is null or jsonb_typeof(ai_feedback) = 'object');

-- The ai.grading.requested an exam item went out in: a result without items (PENDING_AI, QUOTA_EXCEEDED, FAILED)
-- applies to that request's items only.
alter table exams.attempt_items add column ai_request_id text check (ai_request_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$');

-- NOT_GRADED: the AI could not grade the answer within its retry window. The checks are widened, not narrowed.
alter table exams.attempt_items drop constraint attempt_items_status_check;
alter table exams.attempt_items add constraint attempt_items_status_check
  check (status in ('GRADED', 'PENDING_SYMBOLIC', 'GRADING_AI', 'PENDING_AI', 'NEEDS_REVIEW', 'NOT_GRADED', 'UNDETERMINED'));
alter table exams.exercise_attempts drop constraint exercise_attempts_status_check;
alter table exams.exercise_attempts add constraint exercise_attempts_status_check
  check (status in ('GRADED', 'GRADING_DEFERRED', 'GRADING_AI', 'NEEDS_REVIEW', 'NOT_GRADED', 'UNDETERMINED'));
