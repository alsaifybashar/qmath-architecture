-- Notifications dispatcher (NTF-03, README §5.8). Expand only.
-- dedupe_key: one inbox row per key and user. It is the event ID, except where the notification is about something
-- that several events can report, such as a regraded exam attempt (exam.graded:<attemptId>), which must notify once.
alter table notifications.inbox add column dedupe_key text check (char_length(dedupe_key) <= 100);
create unique index inbox_dedupe on notifications.inbox (user_id, dedupe_key) where dedupe_key is not null;

-- Email jobs, written in the consumer transaction and sent by the email sender in the same consumer route, so an email
-- provider outage or a missing recipient never blocks the inbox. Messages hold IDs and the event data only (for
-- planner.reminder.due, its 120-char title); the address is looked up at send time and never stored.
select pgmq.create('notifications_email');
select pgmq.create('notifications_email_dlq');
grant select, insert, update, delete on pgmq.q_notifications_email to qm_notifications;
grant insert, select (msg_id) on pgmq.a_notifications_email to qm_notifications;
grant insert, select (msg_id) on pgmq.q_notifications_email_dlq to qm_notifications;

-- The email sender and the feedback worker delete handled messages; only read_events' dead-letter path archives one.
-- Email jobs carry personal data (a reminder title) and feedback messages an address hash, so archives and dead-letter
-- queues are purged too: archive 7 days, dead letters 14 days (events.md §2).
create or replace function notifications.purge_retention()
returns void
language plpgsql
security definer
set search_path = pg_catalog
as $$
begin
  delete from notifications.inbox where expires_at < now();
  -- Backstop for erasure (events.md §6): anything left for a tombstoned user. Suppressions stay (README §11.4).
  delete from notifications.inbox i using notifications.tombstones t where i.user_id = t.user_id;
  delete from notifications.preferences p using notifications.tombstones t where p.user_id = t.user_id;
  delete from pgmq.a_notifications_email where archived_at < now() - interval '7 days';
  delete from pgmq.q_notifications_email_dlq where enqueued_at < now() - interval '14 days';
  delete from pgmq.a_notifications_feedback where archived_at < now() - interval '7 days';
  delete from pgmq.q_notifications_feedback_dlq where enqueued_at < now() - interval '14 days';
end
$$;
revoke all on function notifications.purge_retention() from public, anon, authenticated, service_role, qm_notifications;
