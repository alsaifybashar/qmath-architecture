begin;
select plan(9);

-- events.md §2: dead letters are kept 14 days, archives 7 days; notifications keeps its own purge (D-08).
delete from pgmq.q_exams_events_dlq;
delete from pgmq.a_profile_events;
delete from pgmq.q_exams_symbolic_dlq;
select pgmq.send('exams_events_dlq', '{"k": "dlq-old"}'::jsonb), pgmq.send('exams_events_dlq', '{"k": "dlq-young"}'::jsonb);
update pgmq.q_exams_events_dlq set enqueued_at = now() - interval '15 days' where message ->> 'k' = 'dlq-old';
update pgmq.q_exams_events_dlq set enqueued_at = now() - interval '13 days' where message ->> 'k' = 'dlq-young';
insert into pgmq.a_profile_events (msg_id, read_ct, enqueued_at, archived_at, vt, message) values
  (900001, 1, now() - interval '9 days', now() - interval '8 days', now(), '{"k": "arch-old"}'),
  (900002, 1, now() - interval '7 days', now() - interval '6 days', now(), '{"k": "arch-young"}');
select pgmq.send('exams_symbolic_dlq', '{"k": "sym-old"}'::jsonb), pgmq.send('exams_symbolic_dlq', '{"k": "sym-young"}'::jsonb);
update pgmq.q_exams_symbolic_dlq set enqueued_at = now() - interval '15 days' where message ->> 'k' = 'sym-old';
update pgmq.q_exams_symbolic_dlq set enqueued_at = now() - interval '13 days' where message ->> 'k' = 'sym-young';
delete from pgmq.q_notifications_email_dlq;
select pgmq.send('notifications_email_dlq', '{"k": "email-20d"}'::jsonb);
update pgmq.q_notifications_email_dlq set enqueued_at = now() - interval '20 days';

select set_eq('select queue from platform.purge_event_queues()',
  array['adaptive_events', 'admin_events', 'analytics_events', 'billing_events', 'billing_stripe', 'content_events',
        'content_publish', 'exams_ai_requests', 'exams_events', 'exams_symbolic', 'gamification_events',
        'notifications_events', 'planner_events', 'profile_events', 'tutor_ai_grading', 'tutor_events'],
  'the purge covers every queue except notifications'' own email and feedback queues');
select is((select array_agg(message ->> 'k') from pgmq.q_exams_events_dlq), array['dlq-young'], 'dead letters past 14 days go, younger stay');
select is((select array_agg(message ->> 'k') from pgmq.a_profile_events), array['arch-young'], 'archive rows past 7 days go, younger stay');
select is((select array_agg(message ->> 'k') from pgmq.q_exams_symbolic_dlq), array['sym-young'], 'internal queues are purged too');
select is((select array_agg(message ->> 'k') from pgmq.q_notifications_email_dlq), array['email-20d'],
  'notifications_email_dlq keeps its own 30-day purge (D-08)');
select is((select schedule from cron.job where jobname = 'event-queues-purge'), '20 3 * * *', 'the purge runs nightly');
select ok(not exists (select 1 from pg_roles r where r.rolname like 'qm\_%'
                      and has_function_privilege(r.oid, 'platform.purge_event_queues()', 'execute')),
  'no module role can execute it');
select ok(not has_function_privilege('authenticated', 'platform.purge_event_queues()', 'execute'), 'nor can client sessions');
select ok(not has_function_privilege('anon', 'platform.purge_event_queues()', 'execute'), 'nor anonymous ones');

select * from finish();
rollback;
