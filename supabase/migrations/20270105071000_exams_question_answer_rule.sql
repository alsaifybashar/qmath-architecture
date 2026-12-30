-- LRN-71 (ADR-0064): the exams copy of content.questions.answer_rule and typical_errors, by which exams grades. An attempt
-- keeps both with its question (params). Nullable: rows projected before this, and most questions, have neither.
alter table exams.question_bank
  add column answer_rule jsonb check (
    answer_rule is null or coalesce(answer_rule ->> 'kind', '') in ('antiderivative', 'matrix', 'basis')
  ),
  add column typical_errors jsonb check (
    typical_errors is null or (jsonb_typeof(typical_errors) = 'array' and jsonb_array_length(typical_errors) between 1 and 5)
  );
