-- Erasure (events.md §6.1) deletes a user's email jobs from the dead-letter queue too: they may hold a reminder title.
-- The module could already delete from notifications_email (NTF-03); this lets it find and delete its own dead letters.
grant select, delete on pgmq.q_notifications_email_dlq to qm_notifications;
