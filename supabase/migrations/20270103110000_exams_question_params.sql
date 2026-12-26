-- LRN-04a: the exams copy of content.questions.variables. An attempt draws the numbers when it starts and keeps the
-- question as drawn (stem, key, solution) in exams.attempt_items.params, which has been '{}' until now.
alter table exams.question_bank
  add column variables jsonb check (variables is null or jsonb_typeof(variables) = 'array');

-- The items from before that. The first version of a question with variables copies the fixed question to them
-- (exams/templates/projection.ts); new items never enter this index.
create index attempt_items_no_params on exams.attempt_items (question_id) where params = '{}'::jsonb;
