-- LRN-71 (ADR-0064): when an answer to a symbolic question equals the key, and up to five wrong answers the author
-- expects, as [{answer, feedback: {en, sv}}]. The publish check (content/domain/answer-rule.ts) validates them with the
-- question. As secret as the key. Nullable: most questions have neither.
alter table content.questions
  add column answer_rule jsonb check (
    answer_rule is null or coalesce(answer_rule ->> 'kind', '') in ('antiderivative', 'matrix', 'basis')
  ),
  add column typical_errors jsonb check (
    typical_errors is null or (jsonb_typeof(typical_errors) = 'array' and jsonb_array_length(typical_errors) between 1 and 5)
  );
