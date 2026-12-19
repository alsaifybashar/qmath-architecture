begin;
select plan(2);

select has_index('exams', 'question_bank', 'question_bank_lesson', array['lesson_id', 'item_id'], 'a lesson''s exercises are found by index');
select is(
  (select pg_get_expr(indpred, indrelid) from pg_index where indexrelid = 'exams.question_bank_lesson'::regclass),
  '((item_type = ''exercise''::text) AND (unpublished_at IS NULL))',
  'and only published exercises are indexed'
);

select * from finish();
rollback;
