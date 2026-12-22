begin;
select plan(105);

grant usage on schema extensions to qm_admin, qm_profile;

-- Synthetic admins (qm:uid values) and a student.
insert into admin.admins (admin_id, user_id, roles) values
  ('01JTEST0ADM1N0000000000SVP', '01JTEST0VSERADMSVPER000000', array['admin-super']),
  ('01JTEST0ADM1N0000000000AVD', '01JTEST0VSERADMAVD1TVR0000', array['auditor']),
  ('01JTEST0ADM1N0000000000F1N', '01JTEST0VSERADMF1NANCE0000', array['admin-finance']),
  ('01JTEST0ADM1N0000000000VFF', '01JTEST0VSERADMD1SAB2ED000', array['admin-super']);
update admin.admins set disabled_at = now() where user_id = '01JTEST0VSERADMD1SAB2ED000';
insert into admin.flags (flag_id, key, enabled) values ('01JTEST0F2AG0000000000000A', 'beta.city', false);
insert into admin.maintenance (maintenance_id, module, enabled) values ('01JTEST0MA1NT000000000000A', 'tutor', false);
insert into admin.cost_snapshots (snapshot_id, period_date, source, amount_usd) values ('01JTEST0CVST000000000000A0', current_date, 'bedrock', 1.5);

-- Structure.
select has_table('admin', t, 'admin.' || t || ' exists')
from unnest(array['admins', 'audit_log', 'flags', 'maintenance', 'jobs', 'cost_snapshots', 'outbox', 'processed_events', 'tombstones']) t;
select is((select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'admin' and c.relkind = 'r' and not c.relrowsecurity), 0, 'every admin table has RLS enabled');
select is((select count(*)::int from pgmq.list_queues() where queue_name in ('admin_events', 'admin_events_dlq')), 2, 'admin queues exist');
select is((select schedule from cron.job where jobname = 'admin-retention'), '45 3 * * *', 'the retention purge runs nightly');
select is((select schedule from cron.job where jobname = 'admin-audit-outcome-sweep'), '*/5 * * * *', 'the outcome sweeper runs every 5 minutes');
select col_type_is('admin', 'admins', 'roles', 'text[]', 'roles are a text array');
select throws_ok($$insert into admin.admins (admin_id, user_id, roles) values ('01JTEST0ADM1N0000000000BAD', '01JTEST00VSERBAD0000000000', array['root'])$$,
  '23514', null, 'an unknown role is rejected');
select throws_ok($$insert into admin.admins (admin_id, user_id, roles) values ('01JTEST0ADM1N0000000000BAD', '01JTEST00VSERBAD0000000000', '{}')$$,
  '23514', null, 'an admin needs at least one role');
select throws_ok($$insert into admin.maintenance (maintenance_id, module) values ('01JTEST0MA1NT000000000000B', 'platform')$$,
  '23514', null, 'maintenance rows exist only for the 11 modules');
select ok(not has_table_privilege('qm_admin', 'admin.audit_log', 'update'), 'qm_admin has no UPDATE on the audit log');
select ok(not has_table_privilege('qm_admin', 'admin.audit_log', 'delete'), 'qm_admin has no DELETE on the audit log');
select ok(not has_table_privilege('qm_admin', 'admin.audit_log', 'truncate'), 'qm_admin has no TRUNCATE on the audit log');
select ok(has_table_privilege('qm_admin', 'admin.audit_log', 'insert'), 'qm_admin can INSERT into the audit log');

-- No claims and no system flag: nothing, whatever the role.
set local role qm_admin;
select is((select count(*)::int from admin.admins), 0, 'no claims and no system flag: no admins');
select is((select count(*)::int from admin.flags), 0, 'and no flags');
select throws_ok($$insert into admin.flags (flag_id, key) values ('01JTEST0F2AG0000000000000B', 'x.y')$$, '42501', null, 'and no writes');

-- A student session (not in admin.admins) sees and writes nothing.
select set_config('request.jwt.claims', '{"qm:uid": "01JTESTSTVDENT00000000000A", "aal": "aal2"}', true);
select is((select count(*)::int from admin.admins), 0, 'a student session sees no admins');
select is((select count(*)::int from admin.flags), 0, 'no flags');
select is((select count(*)::int from admin.maintenance), 0, 'no maintenance rows');
select throws_ok($$insert into admin.audit_log (audit_id, phase, request_id, actor_user_id, actor_roles, aal, action)
  values ('01JTEST0AVD1T00000000000S1', 'intent', 'r1', '01JTESTSTVDENT00000000000A', '{admin-super}', 'aal2', 'flag.set')$$,
  '42501', null, 'and cannot write an audit row');

-- A disabled admin gets nothing.
select set_config('request.jwt.claims', '{"qm:uid": "01JTEST0VSERADMD1SAB2ED000", "aal": "aal2"}', true);
select is((select count(*)::int from admin.flags), 0, 'a disabled admin sees no flags');

-- A valid admin below aal2 gets nothing except their own admins row.
select set_config('request.jwt.claims', '{"qm:uid": "01JTEST0VSERADMSVPER000000", "aal": "aal1"}', true);
select is((select count(*)::int from admin.flags), 0, 'an aal1 session sees no flags');
select is((select count(*)::int from admin.admins), 1, 'but can read its own admins row');
select throws_ok($$insert into admin.flags (flag_id, key) values ('01JTEST0F2AG0000000000000B', 'x.y')$$, '42501', null, 'and cannot write flags');

-- Admin-super at aal2.
select set_config('request.jwt.claims', '{"qm:uid": "01JTEST0VSERADMSVPER000000", "aal": "aal2"}', true);
select is((select count(*)::int from admin.admins), 4, 'admin-super at aal2 sees every admin');
select lives_ok($$update admin.flags set enabled = true where key = 'beta.city'$$, 'and can change a flag');
select is((select enabled from admin.flags where key = 'beta.city'), true, 'the flag changed');
with c as (update admin.flags set enabled = false where key in ('module.tutor', 'module.billing') returning 1)
  select is((select count(*)::int from c), 2, 'the module switches of the free launch exist and can be turned off');
select lives_ok($$insert into admin.maintenance (maintenance_id, module, enabled) values ('01JTEST0MA1NT000000000000C', 'exams', true)$$, 'and can set maintenance');
select lives_ok($$insert into admin.jobs (job_id, kind, requested_by, request_id) values ('01JTEST0J0B00000000000000A', 'replay', '01JTEST0VSERADMSVPER000000', 'r2')$$, 'and can create a job');
select lives_ok($$insert into admin.audit_log (audit_id, phase, request_id, actor_user_id, actor_roles, aal, action, target_type, target_id)
  values ('01JTEST0AVD1T00000000000A1', 'intent', 'req-1', '01JTEST0VSERADMSVPER000000', '{admin-super}', 'aal2', 'flag.set', 'flag', 'beta.city')$$,
  'and write an audit intent');
select throws_ok($$insert into admin.audit_log (audit_id, phase, request_id, actor_user_id, actor_roles, aal, action)
  values ('01JTEST0AVD1T00000000000A2', 'intent', 'req-2', '01JTEST0VSERADMAVD1TVR0000', '{admin-super}', 'aal2', 'flag.set')$$,
  '42501', null, 'but not an audit row in another admin''s name');
select throws_ok($$update admin.audit_log set reason = 'x'$$, '42501', null, 'the audit log cannot be updated');
select throws_ok($$delete from admin.audit_log$$, '42501', null, 'or deleted');
select throws_ok($$truncate admin.audit_log$$, '42501', null, 'or truncated');
select throws_ok($$insert into admin.audit_log (audit_id, phase, request_id, actor_user_id, actor_roles, aal, action, result)
  values ('01JTEST0AVD1T00000000000A3', 'intent', 'req-3', '01JTEST0VSERADMSVPER000000', '{admin-super}', 'aal2', 'flag.set', 'SUCCESS')$$,
  '23514', null, 'an intent row carries no result');
select is((select count(*)::int from admin.audit_log), 1, 'admin-super (implies auditor) reads the audit log');

-- Auditor: reads the audit log, cannot read or write flags.
select set_config('request.jwt.claims', '{"qm:uid": "01JTEST0VSERADMAVD1TVR0000", "aal": "aal2"}', true);
select is((select count(*)::int from admin.audit_log), 1, 'an auditor reads the audit log');
select is((select count(*)::int from admin.flags), 3, 'any active admin at aal2 reads flags');
select throws_ok($$insert into admin.flags (flag_id, key) values ('01JTEST0F2AG0000000000000C', 'x.z')$$, '42501', null, 'but only admin-super writes them');
with c as (update admin.flags set enabled = false returning 1) select is((select count(*)::int from c), 0, 'an auditor cannot change a flag');
select is((select count(*)::int from admin.jobs), 0, 'an auditor does not see another admin''s jobs');
select is((select count(*)::int from admin.cost_snapshots), 0, 'or cost snapshots');
select is((select count(*)::int from admin.admins), 1, 'and sees only its own admins row');

-- Finance: cost snapshots but no audit log.
select set_config('request.jwt.claims', '{"qm:uid": "01JTEST0VSERADMF1NANCE0000", "aal": "aal2"}', true);
select is((select count(*)::int from admin.cost_snapshots), 1, 'admin-finance reads cost snapshots');
select is((select count(*)::int from admin.audit_log), 0, 'but not the audit log');
select throws_ok($$insert into admin.cost_snapshots (snapshot_id, period_date, source, amount_usd) values ('01JTEST0CVST000000000000A1', current_date, 'vercel', 1)$$,
  '42501', null, 'and cannot write them');

-- System work.
select set_config('request.jwt.claims', '', true);
select set_config('qm.actor', 'system', true);
select is((select count(*)::int from admin.admins where user_id like '01JTEST%'), 4, 'system work sees every admin');
select lives_ok($$insert into admin.cost_snapshots (snapshot_id, period_date, source, amount_usd) values ('01JTEST0CVST000000000000A2', current_date, 'vercel', 2)$$, 'and writes cost snapshots');
select throws_ok($$delete from admin.audit_log$$, '42501', null, 'but still cannot delete audit rows');
select throws_ok($$insert into admin.flags (flag_id, key) values ('01JTEST0F1AG000000000000S1', 'x')$$,
  '42501', null, 'system work cannot write flags');
select throws_ok($$insert into admin.admins (admin_id, user_id, roles) values ('01JTEST0ADM1N0000000000SYS', '01JTEST0VSERADMSYSTEM00000', '{admin-super}')$$,
  '42501', null, 'or grant admin roles');
select throws_ok($$insert into admin.audit_log (audit_id, phase, request_id, actor_user_id, actor_roles, aal, action)
  values ('01JTEST0AVD1T00000000000S1', 'intent', 'r', '01JTEST0VSERADMSVPER000000', '{admin-super}', 'aal2', 'x')$$,
  '42501', null, 'or write audit rows in another admin''s name');
select is(admin.mark_audit_exported(0), 0, 'system work marks no row past the given seq');
select throws_ok($$select admin.purge_retention()$$, '42501', null, 'the module role cannot run the purge directly');
reset role;

-- Hash chain. The owner inserts here; the trigger still assigns seq and hashes.
insert into admin.audit_log (audit_id, phase, request_id, actor_user_id, actor_roles, aal, action, result, seq, prev_hash, row_hash)
values ('01JTEST0AVD1T00000000000A4', 'outcome', 'req-1', '01JTEST0VSERADMSVPER000000', '{admin-super}', 'aal2', 'flag.set', 'SUCCESS', 99, 'forged', 'forged');
select results_eq($$select seq::int, phase from admin.audit_log where audit_id like '01JTEST%' order by seq$$,
  $$values (1, 'intent'), (2, 'outcome')$$, 'the chain assigns sequence numbers itself');
select is((select prev_hash from admin.audit_log where seq = 1), repeat('0', 64), 'the first row links to the zero hash');
select is((select prev_hash from admin.audit_log where seq = 2), (select row_hash from admin.audit_log where seq = 1), 'each row links to the previous row hash');
select is((select row_hash from admin.audit_log where seq = 2), admin.audit_row_hash((select a from admin.audit_log a where seq = 2)), 'the stored hash matches the row content');
set local role qm_admin;
select is(admin.verify_audit_chain(), null, 'verification passes on an intact chain');
reset role;
alter table admin.audit_log disable trigger audit_log_chain;
update admin.audit_log set reason = 'tampered' where seq = 1;
alter table admin.audit_log enable trigger audit_log_chain;
set local role qm_admin;
select is(admin.verify_audit_chain(), '01JTEST0AVD1T00000000000A1', 'verification finds a tampered row');
reset role;
update admin.audit_log set reason = null where seq = 1;
select set_config('qm.actor', '', true);
set local role qm_admin;
select throws_ok($$select admin.verify_audit_chain()$$, '42501', null, 'verification needs an auditor or system work');
select throws_ok($$select admin.mark_audit_exported(10)$$, '42501', null, 'marking rows exported is system work');
select set_config('qm.actor', 'system', true);
select is((select count(*)::int from admin.audit_log where exported_at is null), 2, 'the export job reads the unexported rows');
select is(admin.mark_audit_exported(1), 1, 'the export job marks the rows it copied');
reset role;
select results_eq($$select seq::int, exported_at is not null from admin.audit_log where audit_id like '01JTEST%' order by seq$$,
  $$values (1, true), (2, false)$$, 'and only rows up to the given seq');
update admin.audit_log set exported_at = null where seq = 1;
select set_config('qm.actor', '', true);

-- Outcome sweeper: an old intent with no outcome gets UNKNOWN; an intent with an outcome does not.
insert into admin.audit_log (audit_id, phase, request_id, actor_user_id, actor_roles, aal, action)
values ('01JTEST0AVD1T00000000000B1', 'intent', 'req-old', '01JTEST0VSERADMSVPER000000', '{admin-super}', 'aal2', 'maintenance.set'),
       ('01JTEST0AVD1T00000000000B2', 'intent', 'req-new', '01JTEST0VSERADMSVPER000000', '{admin-super}', 'aal2', 'maintenance.set');
update admin.audit_log set ts = now() - interval '6 minutes' where audit_id = '01JTEST0AVD1T00000000000B1';
update admin.audit_log set ts = now() - interval '1 minute' where audit_id = '01JTEST0AVD1T00000000000B2';
select is(admin.sweep_audit_outcomes(), 1, 'the sweeper writes one outcome');
select is((select result from admin.audit_log where request_id = 'req-old' and phase = 'outcome'), 'UNKNOWN', 'with result UNKNOWN');
select is((select count(*)::int from admin.audit_log where request_id = 'req-new' and phase = 'outcome'), 0, 'recent intents are left alone');
select is(admin.sweep_audit_outcomes(), 0, 'and the sweeper is idempotent');

-- Retention.
select set_config('qm.actor', 'system', true);
insert into admin.audit_log (audit_id, phase, request_id, actor_user_id, actor_roles, aal, action)
values ('01JTEST0AVD1T00000000000C1', 'intent', 'req-exp', '01JTEST0VSERADMSVPER000000', '{admin-super}', 'aal2', 'x'),
       ('01JTEST0AVD1T00000000000C2', 'intent', 'req-keep', '01JTEST0VSERADMSVPER000000', '{admin-super}', 'aal2', 'x');
update admin.audit_log set retain_until = now() - interval '1 day', exported_at = now() - interval '2 days' where audit_id = '01JTEST0AVD1T00000000000C1';
update admin.audit_log set retain_until = now() - interval '1 day' where audit_id = '01JTEST0AVD1T00000000000C2';
insert into admin.jobs (job_id, kind, status, requested_by, request_id, expires_at) values
  ('01JTEST0J0B00000000000000C', 'replay', 'SUCCEEDED', '01JTEST0VSERADMSVPER000000', 'r', now() - interval '1 day'),
  ('01JTEST0J0B00000000000000D', 'replay', 'RUNNING', '01JTEST0VSERADMSVPER000000', 'r', now() - interval '1 day');
insert into admin.cost_snapshots (snapshot_id, period_date, source, amount_usd, expires_at) values
  ('01JTEST0CVST000000000000B1', current_date - 800, 'bedrock', 1, now() - interval '1 day');
select admin.purge_retention();
select is((select count(*)::int from admin.audit_log where audit_id in ('01JTEST0AVD1T00000000000C1', '01JTEST0AVD1T00000000000C2')), 1, 'only exported audit rows past retention are purged');
select is((select audit_id from admin.audit_log where audit_id in ('01JTEST0AVD1T00000000000C1', '01JTEST0AVD1T00000000000C2')), '01JTEST0AVD1T00000000000C2', 'unexported rows are kept');
select results_eq($$select job_id from admin.jobs where job_id in ('01JTEST0J0B00000000000000C', '01JTEST0J0B00000000000000D')$$,
  $$values ('01JTEST0J0B00000000000000D')$$, 'finished jobs past expiry are purged, running ones are not');
select is((select count(*)::int from admin.cost_snapshots where snapshot_id = '01JTEST0CVST000000000000B1'), 0, 'old cost snapshots are purged');

-- A caller cannot set the timestamp, export mark, retention date or roles of an audit row.
select set_config('qm.actor', '', true);
select set_config('request.jwt.claims', '{"qm:uid": "01JTEST0VSERADMF1NANCE0000", "aal": "aal2"}', true);
set local role qm_admin;
insert into admin.audit_log (audit_id, phase, request_id, actor_user_id, actor_roles, aal, action, ts, exported_at, retain_until, auth_time)
values ('01JTEST0AVD1T00000000000D1', 'intent', 'req-forge', '01JTEST0VSERADMF1NANCE0000', '{admin-super}', 'aal3', 'refund',
        now() - interval '3 years', now(), now() - interval '1 year', now());
reset role;
select is((select exported_at from admin.audit_log where audit_id = '01JTEST0AVD1T00000000000D1'), null, 'a caller cannot mark its row exported');
select ok((select retain_until > now() + interval '1 year 364 days' from admin.audit_log where audit_id = '01JTEST0AVD1T00000000000D1'), 'a caller cannot set the retention date');
select ok((select ts > now() - interval '1 minute' from admin.audit_log where audit_id = '01JTEST0AVD1T00000000000D1'), 'a caller cannot backdate a row');
select is((select actor_roles from admin.audit_log where audit_id = '01JTEST0AVD1T00000000000D1'), array['admin-finance'], 'the roles come from admin.admins');
select is((select aal from admin.audit_log where audit_id = '01JTEST0AVD1T00000000000D1'), 'aal2', 'the aal comes from the token');
select is((select auth_time from admin.audit_log where audit_id = '01JTEST0AVD1T00000000000D1'), null, 'and so does auth_time (no amr here)');
select admin.purge_retention();
select is((select count(*)::int from admin.audit_log where audit_id = '01JTEST0AVD1T00000000000D1'), 1, 'and the row survives the purge and is picked up by the export');
select is((select count(*)::int from admin.audit_log where audit_id = '01JTEST0AVD1T00000000000D1' and exported_at is null), 1, 'it is still waiting for the off-site copy');
select is(admin.audit_row_hash((select a from admin.audit_log a where audit_id = '01JTEST0AVD1T00000000000D1')),
  (select row_hash from admin.audit_log where audit_id = '01JTEST0AVD1T00000000000D1'), 'its hash matches');
update admin.audit_log set ip_truncated = '10.0.0.0' where audit_id = '01JTEST0AVD1T00000000000D1';
select isnt(admin.audit_row_hash((select a from admin.audit_log a where audit_id = '01JTEST0AVD1T00000000000D1')),
  (select row_hash from admin.audit_log where audit_id = '01JTEST0AVD1T00000000000D1'), 'the hash covers ip_truncated');
update admin.audit_log set ip_truncated = null, tenant_id = 'other' where audit_id = '01JTEST0AVD1T00000000000D1';
select isnt(admin.audit_row_hash((select a from admin.audit_log a where audit_id = '01JTEST0AVD1T00000000000D1')),
  (select row_hash from admin.audit_log where audit_id = '01JTEST0AVD1T00000000000D1'), 'and tenant_id');
update admin.audit_log set tenant_id = 'b2c', auth_time = now() where audit_id = '01JTEST0AVD1T00000000000D1';
select isnt(admin.audit_row_hash((select a from admin.audit_log a where audit_id = '01JTEST0AVD1T00000000000D1')),
  (select row_hash from admin.audit_log where audit_id = '01JTEST0AVD1T00000000000D1'), 'and auth_time');

-- Event tables are registered for the platform purge (30 / 7 / 35 days).
select ok(exists (select 1 from platform.event_modules where module = 'admin'), 'admin is registered for the event-table retention purge');
select is((select schedule from cron.job where jobname = 'event-tables-purge'), '15 3 * * *', 'which runs nightly');

-- Other roles.
select set_config('qm.actor', '', true);
set local role qm_profile;
select throws_ok($$select * from admin.admins$$, '42501', null, 'another module role cannot read admin rows');
select throws_ok($$insert into admin.flags (flag_id, key) values ('01JTEST0F2AG0000000000000D', 'x.w')$$, '42501', null, 'or write them');
select throws_ok($$select * from admin.audit_log$$, '42501', null, 'or the audit log');
reset role;
set local role authenticated;
select throws_ok($$select * from admin.admins$$, '42501', null, 'a client session cannot reach the admin schema');
reset role;
select ok(not has_function_privilege('qm_profile', 'admin.is_admin(text[])', 'execute'), 'another module role cannot call the admin helpers');
select ok(not has_function_privilege('authenticated', 'admin.verify_audit_chain()', 'execute'), 'nor can client sessions');
select ok(not has_function_privilege('authenticated', 'admin.mark_audit_exported(bigint)', 'execute'), 'client sessions cannot mark audit rows exported');
select ok(not has_function_privilege('service_role', 'admin.mark_audit_exported(bigint)', 'execute'), 'nor can service_role');
select ok(not has_function_privilege('qm_profile', 'admin.mark_audit_exported(bigint)', 'execute'), 'nor can another module role');

select * from finish();
rollback;
