begin;
select plan(3);

-- D-08: the purge keeps dead-lettered emails and provider feedback 30 days.
delete from pgmq.q_notifications_email_dlq;
delete from pgmq.q_notifications_feedback_dlq;
select pgmq.send('notifications_feedback_dlq', '{"key": "fb-old"}'::jsonb);
select pgmq.send('notifications_feedback_dlq', '{"key": "fb-kept"}'::jsonb);
update pgmq.q_notifications_feedback_dlq set enqueued_at = now() - interval '31 days' where message ->> 'key' = 'fb-old';
update pgmq.q_notifications_feedback_dlq set enqueued_at = now() - interval '20 days' where message ->> 'key' = 'fb-kept';
select pgmq.send('notifications_email_dlq', '{"key": "dlq-old"}'::jsonb);
select pgmq.send('notifications_email_dlq', '{"key": "dlq-kept"}'::jsonb);
update pgmq.q_notifications_email_dlq set enqueued_at = now() - interval '31 days' where message ->> 'key' = 'dlq-old';
update pgmq.q_notifications_email_dlq set enqueued_at = now() - interval '20 days' where message ->> 'key' = 'dlq-kept';
select lives_ok($$select notifications.purge_retention()$$, 'the purge runs');
select is((select array_agg(message ->> 'key') from pgmq.q_notifications_email_dlq), array['dlq-kept'],
  'it deletes dead-lettered emails older than 30 days only');
select is((select array_agg(message ->> 'key') from pgmq.q_notifications_feedback_dlq), array['fb-kept'],
  'and dead-lettered provider feedback older than 30 days only');

select * from finish();
rollback;
