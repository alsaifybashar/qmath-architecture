begin;
select plan(8);
grant usage on schema extensions to qm_exams, qm_content;

select col_is_pk('exams', 'question_bank', 'item_id', 'the question bank projection is keyed by item');
select has_column('exams', 'question_bank', 'lesson_id', 'and keeps the lesson of an exercise');

set local role qm_exams;
select set_config('qm.actor', 'system', true);
select lives_ok($$insert into exams.question_bank (item_id, item_type, question_id, lesson_id, version, type, stem, answer_key, published_at) values
  ('01J7EXQB00000000000000000A', 'examQuestion', '01J7EXQB00000000000000000A', null, 1, 'tf', '{"en": "Q", "sv": "Q"}', 'true', now()),
  ('01J7EXQB00000000000000000B', 'exercise', '01J7EXQB00000000000000000A', '01J7EXQB00000000000000000C', 1, 'tf', '{"en": "Q", "sv": "Q"}', 'true', now())$$,
  'one question backs an exam question and an exercise');
select throws_ok($$insert into exams.question_bank (item_id, question_id, version, type, stem, answer_key, published_at)
  values ('01J7EXQB00000000000000000B', '01J7EXQB00000000000000000D', 1, 'tf', '{"en": "Q", "sv": "Q"}', 'true', now())$$,
  '23505', null, 'an item is projected once');
select throws_ok($$insert into exams.question_bank (item_id, item_type, question_id, version, type, stem, answer_key, published_at)
  values ('01J7EXQB00000000000000000F', 'exercise', '01J7EXQB00000000000000000A', 1, 'tf', '{"en": "Q", "sv": "Q"}', 'true', now())$$,
  '23505', null, 'and a question backs one item of each type');
select throws_ok($$insert into exams.question_bank (item_id, item_type, question_id, version, type, stem, answer_key, published_at)
  values ('01J7EXQB00000000000000000E', 'lesson', '01J7EXQB00000000000000000E', 1, 'tf', '{"en": "Q", "sv": "Q"}', 'true', now())$$,
  '23514', null, 'only exercises and exam questions are projected');
select is((select item_type from exams.question_bank where item_id = '01J7EXQB00000000000000000A'), 'examQuestion', 'an exam question is the default type');
reset role;

set local role qm_content;
select throws_ok($$select item_id from exams.question_bank$$, '42501', null, 'another module cannot read the projection');
reset role;

select * from finish();
rollback;
