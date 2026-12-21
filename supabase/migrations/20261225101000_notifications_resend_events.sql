-- Resend webhook dedup (NTF-04a, api.md §4.8). POST /api/notifications/v1/webhooks/resend inserts the provider event ID
-- (the Svix message ID) here and enqueues on notifications_feedback only when the row is new, so a redelivery is
-- answered 200 without a second message. IDs only, no address. Kept 30 days, longer than the provider retries.
create table notifications.resend_events (
  resend_event_id text primary key check (resend_event_id ~ '^[A-Za-z0-9_-]{1,128}$'),
  tenant_id text not null default 'b2c',
  created_at timestamptz not null default now()
);
alter table notifications.resend_events enable row level security;
create index resend_events_created on notifications.resend_events (created_at);
revoke update, delete, truncate on notifications.resend_events from qm_notifications;
-- The webhook has no student session: system actor only, and it only inserts.
create policy resend_events_system_insert on notifications.resend_events for insert to qm_notifications
  with check (current_setting('qm.actor', true) = 'system');
create policy resend_events_system_read on notifications.resend_events for select to qm_notifications
  using (current_setting('qm.actor', true) = 'system');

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
  delete from notifications.resend_events where created_at < now() - interval '30 days';
end
$$;
revoke all on function notifications.purge_retention() from public, anon, authenticated, service_role, qm_notifications;
