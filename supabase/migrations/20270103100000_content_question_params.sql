-- LRN-04a: the random numbers of a numeric or symbolic question, as [{name, min, max, step, exclude?}]. The publish
-- check (content/domain/variables.ts) validates them with the texts and the key. Nullable: most questions have none.
alter table content.questions
  add column variables jsonb check (variables is null or jsonb_typeof(variables) = 'array');
