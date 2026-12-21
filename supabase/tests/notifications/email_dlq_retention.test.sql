begin;
select plan(2);

-- D-08: the purge keeps dead-lettered emails 30 days.
delete from pgmq.q_notifications_email_dlq;
select pgmq.send('notifications_email_dlq', '{"key": "dlq-old"}'::jsonb);
select pgmq.send('notifications_email_dlq', '{"key": "dlq-kept"}'::jsonb);
update pgmq.q_notifications_email_dlq set enqueued_at = now() - interval '31 days' where message ->> 'key' = 'dlq-old';
update pgmq.q_notifications_email_dlq set enqueued_at = now() - interval '20 days' where message ->> 'key' = 'dlq-kept';
select lives_ok($$select notifications.purge_retention()$$, 'the purge runs');
select is((select array_agg(message ->> 'key') from pgmq.q_notifications_email_dlq), array['dlq-kept'],
  'it deletes dead-lettered emails older than 30 days only');

select * from finish();
rollback;
