begin;
select plan(2);

-- F-10: the expiry sweep of deferred exercise checks has a partial index on the deferred rows.
select has_index('exams', 'exercise_attempts', 'exercise_attempts_deferred', array['created_at'], 'deferred checks are indexed by age');
select is((select pg_get_expr(i.indpred, i.indrelid) from pg_index i where i.indexrelid = 'exams.exercise_attempts_deferred'::regclass),
  '(status = ''GRADING_DEFERRED''::text)', 'and only the deferred rows');

select * from finish();
rollback;
