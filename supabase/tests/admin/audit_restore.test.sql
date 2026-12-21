begin;
select plan(7);

-- RB-01 (ops/db/restore.sh) loads module data with session_replication_role = replica, so admin.audit_log_chain does
-- not fire and a restored audit row keeps its original time, export mark, retention, sequence and hashes. Outside a
-- restore the trigger still chains every insert onto the newest row.
create temporary table restored(seq bigint) on commit drop;
insert into restored select coalesce(max(seq), 0) + 1000 from admin.audit_log;

set local session_replication_role = replica;
insert into admin.audit_log (audit_id, seq, ts, phase, request_id, actor_user_id, actor_roles, aal, action, prev_hash,
                             row_hash, exported_at, retain_until)
select '01JTESTRESTR0000000000R001', r.seq, '2025-03-01T10:00:00Z', 'intent', 'req-restore-1', '01JTESTRESTR0000000000S001',
       '{admin-super}', 'aal2', 'flags.update', repeat('a', 64), repeat('b', 64), '2025-03-02T03:00:00Z', '2027-03-01T10:00:00Z'
from restored r;
set local session_replication_role = origin;

select is((select ts from admin.audit_log where audit_id = '01JTESTRESTR0000000000R001'), '2025-03-01T10:00:00Z'::timestamptz,
  'a restored row keeps its time');
select is((select exported_at from admin.audit_log where audit_id = '01JTESTRESTR0000000000R001'), '2025-03-02T03:00:00Z'::timestamptz,
  'a restored row keeps its export mark, so it is not exported again');
select is((select retain_until from admin.audit_log where audit_id = '01JTESTRESTR0000000000R001'), '2027-03-01T10:00:00Z'::timestamptz,
  'a restored row keeps its retention date');
select is((select seq || ':' || prev_hash || ':' || row_hash from admin.audit_log where audit_id = '01JTESTRESTR0000000000R001'),
  (select seq || ':' || repeat('a', 64) || ':' || repeat('b', 64) from restored), 'a restored row keeps its sequence and hashes');

insert into admin.audit_log (audit_id, seq, ts, phase, request_id, actor_user_id, actor_roles, aal, action, prev_hash,
                             row_hash, exported_at, retain_until)
values ('01JTESTRESTR0000000000N001', 1, '2000-01-01T00:00:00Z', 'intent', 'req-restore-2', '01JTESTRESTR0000000000S001',
        '{admin-super}', 'aal2', 'flags.update', 'x', 'x', '2000-01-02T00:00:00Z', '2000-01-03T00:00:00Z');
select is((select seq from admin.audit_log where audit_id = '01JTESTRESTR0000000000N001'), (select seq + 1 from restored),
  'a normal insert takes the next sequence after the restored row');
select is((select prev_hash from admin.audit_log where audit_id = '01JTESTRESTR0000000000N001'), repeat('b', 64),
  'and chains onto the restored row''s hash');
select ok((select exported_at is null and ts = now() and retain_until = now() + interval '2 years'
                  and row_hash = admin.audit_row_hash(a)
           from admin.audit_log a where audit_id = '01JTESTRESTR0000000000N001'),
  'a normal insert still gets the trigger''s time, export mark, retention and hash, whatever the caller sent');

select * from finish();
rollback;
