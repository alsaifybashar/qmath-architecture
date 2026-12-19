-- The lesson page reads the caller's latest attempt at each exercise of a lesson after render (api.md §4.3). The lesson's
-- published exercises come from this index, each latest attempt from exercise_attempts_user.
create index question_bank_lesson on exams.question_bank (lesson_id, item_id) where item_type = 'exercise' and unpublished_at is null;
