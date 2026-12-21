-- F-08: the exams copy of a multiple-choice question carries its options (content.questions.options), so an attempt
-- can show them. Nullable: only mc questions have options, and rows projected before this stay valid.
alter table exams.question_bank
  add column options jsonb check (options is null or jsonb_typeof(options) = 'array');
