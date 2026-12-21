-- The admin event consumer and the admin queue metrics run in apps/web (D-01, prelaunch review A-05). They connect as
-- qm_admin_consumer, never qm_admin: qm_admin can set qm.actor = 'system' or admin claims and so read or write
-- admin.admins, the audit log, flags and maintenance. This role holds only what the consumer needs: drain
-- admin_events (read, archive, dead-letter), record processed events, check tombstones, read admin's own maintenance
-- row and count both queues. The admin policies all name qm_admin, so this role matches none of them, and it cannot
-- execute admin.is_admin. Its login role (qm_admin_consumer_login, NOINHERIT) is created per environment like the
-- module login roles.
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'qm_admin_consumer') then
    create role qm_admin_consumer nologin noinherit nocreatedb nocreaterole nobypassrls;
  end if;
end $$;
-- As for the module roles: migrations and tests may act as it, and postgres never inherits it.
grant qm_admin_consumer to postgres with inherit false, set true;

grant usage on schema admin to qm_admin_consumer;
grant execute on function admin.read_events(integer, integer, integer, text) to qm_admin_consumer;

grant select, insert on admin.processed_events to qm_admin_consumer;
create policy processed_events_consumer_read on admin.processed_events for select to qm_admin_consumer
  using (current_setting('qm.actor', true) = 'system');
create policy processed_events_consumer_insert on admin.processed_events for insert to qm_admin_consumer
  with check (current_setting('qm.actor', true) = 'system');

grant select on admin.tombstones to qm_admin_consumer;
create policy tombstones_consumer_read on admin.tombstones for select to qm_admin_consumer
  using (current_setting('qm.actor', true) = 'system');

-- The consumer's maintenance gate reads admin's own row; updated_by (an admin's qm:uid) is not granted.
grant select (module, enabled, until, message_en, message_sv, version, updated_at) on admin.maintenance to qm_admin_consumer;
create policy maintenance_consumer_read on admin.maintenance for select to qm_admin_consumer
  using (module = 'admin' and current_setting('qm.actor', true) = 'system');

-- Same queue grants qm_admin has (platform_events.sql): read and archive admin_events, send to its dead-letter queue.
grant usage on schema pgmq to qm_admin_consumer;
grant select, update, delete on pgmq.q_admin_events to qm_admin_consumer;
grant insert, select (msg_id) on pgmq.a_admin_events to qm_admin_consumer;
grant insert, select (msg_id) on pgmq.q_admin_events_dlq to qm_admin_consumer;
