begin;
select plan(11);

grant usage on schema extensions to qm_content;

select has_function('platform', 'call_job', array['text'], 'platform.call_job exists');

select set_eq(
  $$select jobname from cron.job where command like '%platform.call_job(%'$$,
  array['content-publish', 'billing-stripe', 'exam-autosubmit', 'queue-metrics', 'gdpr-tracker-check',
        'analytics-daily-aggregate', 'adaptive-reconcile', 'exams-symbolic', 'billing-complimentary',
        'planner-reminders', 'planner-daily-digest', 'streak-at-risk', 'exams-ai-requests', 'gdpr-exports', 'profile-inactivity'],
  'every student-app job is scheduled through call_job'
);
select is((select schedule from cron.job where jobname = 'exam-autosubmit'), '* * * * *', 'exam-autosubmit runs every minute');

select throws_ok($$select platform.call_job('../consumers/profile')$$, '22023', null, 'a job name cannot leave /api/internal/jobs');

delete from vault.secrets where name in ('qmath_app_base_url', 'qmath_consumer_secret');
select is(platform.call_job('exam-autosubmit'), null, 'without the Vault secrets nothing is called');

select vault.create_secret('https://app.test/', 'qmath_app_base_url');
select vault.create_secret('test-secret', 'qmath_consumer_secret');
select isnt(platform.call_job('exam-autosubmit'), null, 'with the secrets it queues a request');
select ok(
  exists (select 1 from net.http_request_queue
           where url = 'https://app.test/api/internal/jobs/exam-autosubmit'
             and headers ->> 'authorization' ~ '^Bearer v1\.[0-9]+\.[0-9a-f]{64}$'
             and headers ->> 'authorization' not like '%test-secret%'),
  'the request carries a signed, short-lived bearer, never the secret'
);

set local role authenticated;
select throws_ok($$select platform.call_job('exam-autosubmit')$$, '42501', null, 'students cannot call jobs');
reset role;
set local role qm_content;
select throws_ok($$select platform.call_job('exam-autosubmit')$$, '42501', null, 'module roles cannot call jobs directly');

select set_config('qm.actor', 'system', true);
select lives_ok($$select pgmq.send('content_publish', '{"jobId":"01JTESTJOB0000000000000000"}'::jsonb)$$,
  'content enqueues a publish as before');
reset role;
select ok(
  exists (select 1 from net.http_request_queue where url = 'https://app.test/api/internal/jobs/content-publish'),
  'an enqueued publish calls content-publish right away'
);

select * from finish();
rollback;
