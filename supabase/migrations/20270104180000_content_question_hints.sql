-- LRN-05: up to three hints of a question, as [{en, sv}] (Markdown with LaTeX), which a student opens one at a time.
-- Only an exercise shows them: its item version carries them, and neither the grading pack nor exams has them.
-- Nullable: most questions have none.
alter table content.questions
  add column hints jsonb check (
    hints is null or (
      jsonb_typeof(hints) = 'array'
      and jsonb_array_length(hints) between 1 and 3
      and content.is_bilingual(hints -> 0)
      and (hints -> 1 is null or content.is_bilingual(hints -> 1))
      and (hints -> 2 is null or content.is_bilingual(hints -> 2))
    )
  );
