begin;
select plan(3);

-- F-10: the expiry sweep of deferred exercise checks has a partial index on the deferred rows.
select has_index('exams', 'exercise_attempts', 'exercise_attempts_deferred', array['created_at'], 'deferred checks are indexed by age');
select is((select pg_get_expr(i.indpred, i.indrelid) from pg_index i where i.indexrelid = 'exams.exercise_attempts_deferred'::regclass),
  '(status = ''GRADING_DEFERRED''::text)', 'and only the deferred rows');
select ok((select command from cron.job where jobname = 'exams-symbolic')
            like '%or exists (select 1 from exams.exercise_attempts where status = ''GRADING_DEFERRED'' and created_at < now() - interval ''7 days'')%',
  'the drainer is also called while a deferred check is past its 7-day expiry');

select * from finish();
rollback;
