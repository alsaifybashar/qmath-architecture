begin;
select plan(9);

select has_column('exams', 'templates', 'pass_ratio', 'exams.templates carries the template pass ratio');
select ok((select relrowsecurity from pg_class where oid = 'exams.templates'::regclass), 'exams.templates keeps RLS');
select is((select schedule from cron.job where jobname = 'exams-symbolic'), '30 seconds', 'the symbolic drainer runs every 30 s');
select ok((select command from cron.job where jobname = 'exams-symbolic') like '%platform.call_job(''exams-symbolic'')%where exists%',
  'the symbolic drainer is called while the queue holds messages (or a deferred check expired, deferred_expiry.test.sql)');

select set_config('qm.actor', 'system', true);
select throws_ok(
  $$insert into exams.templates (template_id, course_id, version, title, duration_sec, question_count, pass_ratio)
    values ('01J7EXPR000000000000000001', '01J7EXPC000000000000000001', 1, '{"en":"T","sv":"T"}', 600, 1, 0)$$,
  '23514', null, 'a pass ratio of 0 is refused'
);
select throws_ok(
  $$insert into exams.templates (template_id, course_id, version, title, duration_sec, question_count, pass_ratio)
    values ('01J7EXPR000000000000000001', '01J7EXPC000000000000000001', 1, '{"en":"T","sv":"T"}', 600, 1, 1.01)$$,
  '23514', null, 'a pass ratio above 1 is refused'
);

grant usage on schema extensions to qm_exams, qm_content;
set local role qm_exams;
select lives_ok(
  $$insert into exams.templates (template_id, course_id, version, title, duration_sec, question_count, pass_ratio)
    values ('01J7EXPR000000000000000001', '01J7EXPC000000000000000001', 1, '{"en":"T","sv":"T"}', 600, 1, 0.8)$$,
  'the exams system actor projects a template with its pass ratio'
);
select lives_ok($$select * from exams.read_events(1, 30, 5, 'exams_symbolic')$$, 'the exams role drains exams_symbolic');
reset role;

set local role qm_content;
select throws_ok($$select pass_ratio from exams.templates$$, '42501', null, 'another module role cannot read exams templates');
reset role;

select * from finish();
rollback;
