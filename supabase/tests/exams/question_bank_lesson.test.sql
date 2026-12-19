begin;
select plan(3);
grant usage on schema extensions to qm_content;

select has_index('exams', 'question_bank', 'question_bank_lesson', array['lesson_id', 'item_id'], 'a lesson''s exercises are found by index');
select is(
  (select pg_get_expr(indpred, indrelid) from pg_index where indexrelid = 'exams.question_bank_lesson'::regclass),
  '((item_type = ''exercise''::text) AND (unpublished_at IS NULL))',
  'and only published exercises are indexed'
);

set local role qm_content;
select throws_ok($$select item_id from exams.question_bank where lesson_id = '01J7EXQB00000000000000000C'$$, '42501', null, 'another module cannot read through it');
reset role;

select * from finish();
rollback;
