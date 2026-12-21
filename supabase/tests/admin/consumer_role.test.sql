begin;
select plan(28);

-- D-01: qm_admin_consumer runs the admin consumer and queue metrics in apps/web, and nothing else.
insert into admin.admins (admin_id, user_id, roles) values ('01JTESTC0NSVMER0000000A001', '01JTESTC0NSVMER0000000S001', '{admin-super}');
insert into admin.maintenance (maintenance_id, module, enabled, updated_by)
values ('01JTESTC0NSVMER0000000M001', 'admin', false, '01JTESTC0NSVMER0000000S001')
on conflict (module) do nothing;
insert into admin.tombstones (user_id) values ('01JTESTC0NSVMER0000000T001');
select pgmq.send('admin_events', '{"test": "consumer-role"}'::jsonb);

-- Runs one statement as qm_admin_consumer with everything a caller could set: the system flag and an admin-super's
-- claims at aal2. Returns 'ok' or the SQLSTATE.
create function pg_temp.as_consumer(stmt text, system boolean default true) returns text language plpgsql as $$
declare
  result text;
begin
  perform set_config('request.jwt.claims',
    json_build_object('qm:uid', '01JTESTC0NSVMER0000000S001', 'aal', 'aal2', 'role', 'authenticated')::text, true);
  perform set_config('qm.actor', case when system then 'system' else '' end, true);
  set local role qm_admin_consumer;
  begin
    execute stmt;
    result := 'ok';
  exception when others then
    result := sqlstate;
  end;
  reset role;
  perform set_config('request.jwt.claims', '', true), set_config('qm.actor', '', true);
  return result;
end
$$;

create function pg_temp.count_as_consumer(stmt text, system boolean default true) returns int language plpgsql as $$
declare
  n int;
begin
  perform set_config('qm.actor', case when system then 'system' else '' end, true);
  set local role qm_admin_consumer;
  execute stmt into n;
  reset role;
  perform set_config('qm.actor', '', true);
  return n;
end
$$;

select has_role('qm_admin_consumer');
select is((select rolcanlogin or rolsuper or rolbypassrls or rolcreaterole or rolcreatedb or rolinherit
           from pg_roles where rolname = 'qm_admin_consumer'), false, 'qm_admin_consumer is a plain NOLOGIN NOINHERIT role');
select is((select count(*)::int from pg_auth_members m join pg_roles r on r.oid = m.member
           where r.rolname = 'qm_admin_consumer'), 0, 'qm_admin_consumer is a member of no role');

-- What the consumer does (drain.ts, admin/ops).
select is(pg_temp.as_consumer($$select count(*) from admin.read_events(10, 0, 5, 'admin_events')$$), 'ok', 'reads admin_events');
select is(pg_temp.as_consumer($$select pgmq.archive('admin_events', (select max(msg_id) from pgmq.q_admin_events))$$), 'ok',
  'archives a message');
select is(pg_temp.as_consumer($$select pgmq.send('admin_events_dlq', '{}'::jsonb, '{"dlq-reason": "test"}'::jsonb)$$), 'ok',
  'sends to the dead-letter queue');
select is(pg_temp.as_consumer($$insert into admin.processed_events (event_id) values ('01JTESTC0NSVMER0000000E001')
  on conflict do nothing returning event_id$$), 'ok', 'records a processed event');
select is(pg_temp.count_as_consumer($$select count(*)::int from admin.tombstones where user_id = '01JTESTC0NSVMER0000000T001'$$), 1,
  'sees tombstones as the system actor');
select is(pg_temp.count_as_consumer($$select count(*)::int from (select module, enabled, until, message_en, message_sv, version, updated_at
  from admin.maintenance where module = 'admin') m$$), 1, 'reads admin''s own maintenance row as the system actor');
select is(pg_temp.as_consumer($$select (select count(*) from pgmq.q_admin_events), (select count(msg_id) from pgmq.q_admin_events_dlq)$$),
  'ok', 'counts both queues for the metrics job');

-- Fail closed without the system flag.
select is(pg_temp.count_as_consumer($$select count(*)::int from admin.maintenance$$, false), 0, 'no maintenance row without qm.actor');
select is(pg_temp.count_as_consumer($$select count(*)::int from admin.tombstones$$, false), 0, 'no tombstone without qm.actor');

-- Nothing else, even with qm.actor = system and an admin-super's aal2 claims.
select is(pg_temp.as_consumer('select * from admin.admins'), '42501', 'cannot read admin.admins');
select is(pg_temp.as_consumer($$insert into admin.admins (admin_id, user_id, roles)
  values ('01JTESTC0NSVMER0000000A002', '01JTESTC0NSVMER0000000S002', '{admin-super}')$$), '42501', 'cannot insert into admin.admins');
select is(pg_temp.as_consumer('select admin.is_admin()'), '42501', 'cannot call admin.is_admin');
select is(pg_temp.as_consumer('select * from admin.audit_log'), '42501', 'cannot read admin.audit_log');
select is(pg_temp.as_consumer($$insert into admin.audit_log (audit_id, phase, request_id, actor_user_id, actor_roles, aal, action, prev_hash, row_hash, seq)
  values ('01JTESTC0NSVMER0000000L001', 'intent', 'r', '01JTESTC0NSVMER0000000S001', '{admin-super}', 'aal2', 'x', '', '', 0)$$),
  '42501', 'cannot write admin.audit_log');
select is(pg_temp.as_consumer($$update admin.flags set enabled = true$$), '42501', 'cannot change flags');
select is(pg_temp.as_consumer($$update admin.maintenance set enabled = true where module = 'admin'$$), '42501', 'cannot change maintenance');
select is(pg_temp.as_consumer($$select updated_by from admin.maintenance$$), '42501', 'cannot read who changed maintenance');
-- SET ROLE checks the session user, which here is postgres, so check the membership instead.
select is(pg_has_role('qm_admin_consumer', 'qm_admin', 'SET') or pg_has_role('qm_admin_consumer', 'qm_admin', 'USAGE'), false,
  'cannot switch to or use qm_admin');
select is(pg_temp.as_consumer($$delete from admin.processed_events$$), '42501', 'cannot delete processed events');
select is(pg_temp.as_consumer($$select count(*) from admin.read_events(10, 0, 5, 'profile_events')$$), '42501',
  'cannot read another module''s queue through read_events');
select is(pg_temp.as_consumer($$select * from pgmq.read('profile_events', 0, 1)$$), '42501', 'cannot read another module''s queue');
select is(pg_temp.as_consumer($$select * from pgmq.q_admin_events_dlq$$), '42501', 'cannot read dead-lettered messages');

-- The exact grants.
select set_eq(
  $$select c.oid::regclass::text || ':' || a.privilege_type
    from pg_class c, aclexplode(c.relacl) a where a.grantee = 'qm_admin_consumer'::regrole$$,
  array['admin.processed_events:SELECT', 'admin.processed_events:INSERT', 'admin.tombstones:SELECT',
        'pgmq.q_admin_events:SELECT', 'pgmq.q_admin_events:UPDATE', 'pgmq.q_admin_events:DELETE',
        'pgmq.a_admin_events:INSERT', 'pgmq.q_admin_events_dlq:INSERT'],
  'qm_admin_consumer holds exactly these table privileges');
select set_eq(
  $$select c.oid::regclass::text || '.' || t.attname || ':' || a.privilege_type
    from pg_attribute t join pg_class c on c.oid = t.attrelid, aclexplode(t.attacl) a where a.grantee = 'qm_admin_consumer'::regrole$$,
  array['admin.maintenance.module:SELECT', 'admin.maintenance.enabled:SELECT', 'admin.maintenance.until:SELECT',
        'admin.maintenance.message_en:SELECT', 'admin.maintenance.message_sv:SELECT', 'admin.maintenance.version:SELECT',
        'admin.maintenance.updated_at:SELECT', 'pgmq.a_admin_events.msg_id:SELECT', 'pgmq.q_admin_events_dlq.msg_id:SELECT'],
  'qm_admin_consumer holds exactly these column privileges');
select set_eq(
  $$select p.oid::regprocedure::text from pg_proc p, aclexplode(p.proacl) a where a.grantee = 'qm_admin_consumer'::regrole$$,
  array['admin.read_events(integer,integer,integer,text)', 'admin.complete_publish_job(text,integer)'],
  'qm_admin_consumer can execute only admin.read_events and admin.complete_publish_job by grant');

select * from finish();
rollback;
