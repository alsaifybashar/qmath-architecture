-- AI grading requests (README §5.4): exam submits and AI-graded exercise attempts commit only to Postgres and queue
-- the attempt here, so a Storage outage cannot block them. POST /api/internal/jobs/exams-ai-requests writes the answers
-- to exam-artifacts/{userId}/{attemptId}/{questionId}.json, then emits ai.grading.requested through exams.outbox.
-- Messages carry IDs only; the user.deleted handler deletes a user's waiting messages.
select pgmq.create('exams_ai_requests');
select pgmq.create('exams_ai_requests_dlq');
grant select, insert, update, delete on pgmq.q_exams_ai_requests to qm_exams;
grant insert, select (msg_id) on pgmq.a_exams_ai_requests to qm_exams;
grant insert, select (msg_id) on pgmq.q_exams_ai_requests_dlq to qm_exams;

-- Runs only while the queue holds messages; one run stays under the 30 s interval, so runs do not overlap.
select cron.schedule('exams-ai-requests', '30 seconds',
  $$select platform.call_job('exams-ai-requests') where exists (select 1 from pgmq.q_exams_ai_requests)$$);
