-- D-08 (prelaunch review F-04): dead-lettered emails and provider feedback (bounces, complaints) are kept 30 days, like
-- the outbox, instead of 14, so an operator back from a break can still re-drive them (RB-07); a lost bounce leaves an
-- address unsuppressed. Only those two intervals change from 20261225101000.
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
  delete from pgmq.q_notifications_email_dlq where enqueued_at < now() - interval '30 days';
  delete from pgmq.a_notifications_feedback where archived_at < now() - interval '7 days';
  delete from pgmq.q_notifications_feedback_dlq where enqueued_at < now() - interval '30 days';
  delete from notifications.resend_events where created_at < now() - interval '30 days';
end
$$;
revoke all on function notifications.purge_retention() from public, anon, authenticated, service_role, qm_notifications;
