-- AI grading dispatch (EXM-06d, ADR-0036). ai_request_id marks an exam item whose answer went to exam-artifacts and whose
-- ai.grading.requested was written; ai_feedback_key is the Storage key of the tutor's feedback from ai.grading.completed.
-- Both are module-written: exams.guard_student_writes lets a student change only answer columns. Retention follows the
-- attempt (account lifetime); erasure deletes the rows and exam-artifacts/{userId}/*.
alter table exams.attempt_items
  add column ai_request_id text check (ai_request_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  add column ai_feedback_key text check (char_length(ai_feedback_key) between 1 and 512);

-- The dispatcher scans AI items not yet requested; the completion handler finds items by request.
create index attempt_items_ai_dispatch on exams.attempt_items (attempt_id) where status = 'GRADING_AI' and ai_request_id is null;
create index attempt_items_ai_request on exams.attempt_items (ai_request_id) where ai_request_id is not null;
