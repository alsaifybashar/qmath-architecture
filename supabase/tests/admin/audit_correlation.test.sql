begin;
select plan(5);

grant usage on schema extensions to qm_admin;

insert into admin.admins (admin_id, user_id, roles) values
  ('01JTEST0ADM1N0000000000C0R', '01JTEST0VSERADMC0RRE100000', array['admin-super']);

set local role qm_admin;
select set_config('request.jwt.claims', '{"qm:uid": "01JTEST0VSERADMC0RRE100000", "aal": "aal2"}', true);
select lives_ok($$insert into admin.audit_log (audit_id, phase, request_id, actor_user_id, actor_roles, aal, action)
  values ('01JTEST0AVD1TC0RRE1000000A', 'intent', '01JTEST0REQC0RRE100000000A', '01JTEST0VSERADMC0RRE100000', '{admin-super}', 'aal2', 'audit.query')$$,
  'a row without a correlation id is still accepted');
select lives_ok($$insert into admin.audit_log (audit_id, phase, request_id, actor_user_id, actor_roles, aal, action, correlation_id)
  values ('01JTEST0AVD1TC0RRE1000000B', 'intent', '01JTEST0REQC0RRE100000000B', '01JTEST0VSERADMC0RRE100000', '{admin-super}', 'aal2', 'audit.query', 'corr-0001-abc')$$,
  'a row stores the request correlation id');
select throws_ok($$insert into admin.audit_log (audit_id, phase, request_id, actor_user_id, actor_roles, aal, action, correlation_id)
  values ('01JTEST0AVD1TC0RRE1000000C', 'intent', '01JTEST0REQC0RRE100000000C', '01JTEST0VSERADMC0RRE100000', '{admin-super}', 'aal2', 'audit.query', 'bad id with spaces')$$,
  '23514', null, 'a malformed correlation id is rejected');
select is(admin.verify_audit_chain(), null, 'the chain verifies with and without correlation ids');
reset role;

alter table admin.audit_log disable trigger audit_log_chain;
update admin.audit_log set correlation_id = 'corr-0001-xyz' where audit_id = '01JTEST0AVD1TC0RRE1000000B';
alter table admin.audit_log enable trigger audit_log_chain;
select set_config('qm.actor', 'system', true);
select is(admin.verify_audit_chain(), '01JTEST0AVD1TC0RRE1000000B', 'changing the correlation id breaks the chain');

select * from finish();
rollback;
