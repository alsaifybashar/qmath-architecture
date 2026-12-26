-- The erasure events of a student arrive in any order (events.md §6.1). They are kept here, so that no mail says that
-- the account will be deleted after the erasure was cancelled, or that it stays while a newer request is open. The
-- email sender reads them just before it sends.
create table notifications.erasure_events (
  user_id text not null check (user_id ~ '^[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text not null default 'b2c',
  erasure_request_id text not null check (char_length(erasure_request_id) between 1 and 128),
  kind text not null check (kind in ('requested', 'cancelled')),
  event_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, erasure_request_id, kind)
);
alter table notifications.erasure_events enable row level security;
create trigger erasure_events_updated_at before update on notifications.erasure_events
  for each row execute function notifications.set_updated_at();
-- Written and read only by the event consumer and the email sender: system actor only, no student access.
create policy erasure_events_system on notifications.erasure_events for all to qm_notifications
  using (current_setting('qm.actor', true) = 'system') with check (current_setting('qm.actor', true) = 'system');

-- The app version before this one has no handler for the event: it archives the message and sends nothing.
insert into platform.subscriptions (detail_type, queue) values ('user.deletion.cancelled', 'notifications_events')
on conflict do nothing;

create or replace function notifications.purge_retention()
returns void
language plpgsql
security definer
set search_path = pg_catalog
as $$
begin
  delete from notifications.inbox where expires_at < now();
  -- They outlive every outbox row and dead-lettered email (30 days) that could still bring an erasure mail back.
  delete from notifications.erasure_events where created_at < now() - interval '35 days';
  -- Backstop for erasure (events.md §6): anything left for a tombstoned user. Suppressions stay (README §11.4).
  delete from notifications.inbox i using notifications.tombstones t where i.user_id = t.user_id;
  delete from notifications.preferences p using notifications.tombstones t where p.user_id = t.user_id;
  delete from notifications.erasure_events e using notifications.tombstones t where e.user_id = t.user_id;
  delete from pgmq.a_notifications_email where archived_at < now() - interval '7 days';
  delete from pgmq.q_notifications_email_dlq where enqueued_at < now() - interval '30 days';
  delete from pgmq.a_notifications_feedback where archived_at < now() - interval '7 days';
  delete from pgmq.q_notifications_feedback_dlq where enqueued_at < now() - interval '30 days';
  delete from notifications.resend_events where created_at < now() - interval '30 days';
end
$$;
revoke all on function notifications.purge_retention() from public, anon, authenticated, service_role, qm_notifications;
