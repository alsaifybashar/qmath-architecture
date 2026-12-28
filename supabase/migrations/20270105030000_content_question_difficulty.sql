-- LRN-57: the level of an exercise: easy, medium or hard. Nullable: a question without one counts as medium, nothing is migrated.
-- Only the content.published event of an exercise carries it; no student route or bundle does.
alter table content.questions
  add column difficulty text check (difficulty in ('easy', 'medium', 'hard'));
