-- LRN-04a: the exams copy of content.questions.variables. An attempt draws the numbers when it starts and keeps the
-- question as drawn (stem, key, solution) in exams.attempt_items.params, which has been '{}' until now.
alter table exams.question_bank
  add column variables jsonb check (variables is null or jsonb_typeof(variables) = 'array');
