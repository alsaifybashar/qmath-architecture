-- ADR-0049: the question that backs an exercise or exam question item. Expand only: a nullable column, its backfill for
-- existing exam questions (their item ID is the question ID) and an index that allows one item of each type per question.

alter table content.items
  add column question_id text check (question_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  add constraint items_question_graded check (question_id is null or item_type in ('exercise', 'examQuestion'));

update content.items set question_id = id where item_type = 'examQuestion' and question_id is null;

create unique index items_question_type on content.items (question_id, item_type) where question_id is not null;
