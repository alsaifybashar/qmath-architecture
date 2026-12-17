begin;
select plan(7);

select ok(exists (select 1 from pgmq.list_queues() where queue_name = 'exams_ai_requests'), 'the AI request queue exists');
select ok(exists (select 1 from pgmq.list_queues() where queue_name = 'exams_ai_requests_dlq'), 'with its dead-letter queue');
select is((select schedule from cron.job where jobname = 'exams-ai-requests'), '30 seconds', 'the AI request job runs every 30 s');
select ok((select command from cron.job where jobname = 'exams-ai-requests') like '%platform.call_job(''exams-ai-requests'')%where exists%',
  'the AI request job is called only while the queue holds messages');

grant usage on schema extensions to qm_exams, qm_content;
set local role qm_exams;
select lives_ok($$select pgmq.send('exams_ai_requests', '{"attemptId": "01J7EXA1000000000000000001"}'::jsonb)$$, 'qm_exams queues an AI request');
select lives_ok($$select * from exams.read_events(1, 30, 5, 'exams_ai_requests')$$, 'the exams role drains exams_ai_requests');
reset role;

set local role qm_content;
select throws_ok($$select * from pgmq.q_exams_ai_requests$$, '42501', null, 'another module role cannot read the AI request queue');
reset role;

select * from finish();
rollback;
