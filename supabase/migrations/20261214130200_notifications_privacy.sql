-- Erasure (events.md §6.1) deletes a user's email jobs wherever they sit, because they may hold a reminder title: the
-- queue (NTF-03 grant), the dead-letter queue and the archive (read_events and the sender archive a dead-lettered job).
grant select, delete on pgmq.q_notifications_email_dlq to qm_notifications;
grant select, delete on pgmq.a_notifications_email to qm_notifications;
