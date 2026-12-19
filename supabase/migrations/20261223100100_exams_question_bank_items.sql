-- ADR-0049: one question may back an exercise and an exam question, so the projection of published questions is keyed by
-- item ID. It keeps the item type, so exam templates draw only exam questions, and the exercise's lesson for
-- exercise.attempted. Grading stays keyed by question ID and version, the same for both items.
--
-- Destructive by the deploy check (label destructive-migration): the primary key moves from question_id to item_id. No
-- row is dropped; the new key is backfilled from question_id, which is the item ID of every exam question projected so
-- far. Until the new release is promoted, the previous release's projection upsert fails and content.published retries.

alter table exams.question_bank
  add column item_id text check (item_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  add column item_type text not null default 'examQuestion' check (item_type in ('exercise', 'examQuestion')),
  add column lesson_id text check (lesson_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$');

update exams.question_bank set item_id = question_id where item_id is null;

alter table exams.question_bank
  alter column item_id set not null,
  drop constraint question_bank_pkey,
  add primary key (item_id);

-- Content allows one item of each type per question; exam joins rely on it.
create unique index question_bank_question on exams.question_bank (question_id, item_type);
