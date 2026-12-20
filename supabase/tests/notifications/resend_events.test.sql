begin;
select plan(9);

-- NTF-04a: the Resend webhook's dedup table. System actor only, insert and read; nobody else.
select has_table('notifications', 'resend_events', 'notifications.resend_events exists');
select ok((select relrowsecurity from pg_class where oid = 'notifications.resend_events'::regclass), 'RLS is on');

-- pgTAP lives in `extensions`; the grant is rolled back with the test.
grant usage on schema extensions to qm_notifications, qm_billing;

set local role qm_notifications;
select set_config('qm.actor', 'system', true);
select lives_ok($$insert into notifications.resend_events (resend_event_id) values ('msg_TESTresend01')$$, 'the webhook records an event ID');
select is((select count(*)::int from notifications.resend_events where resend_event_id = 'msg_TESTresend01'), 1, 'and reads it back');
select throws_ok($$insert into notifications.resend_events (resend_event_id) values ('msg_TESTresend01')$$, '23505', null,
  'a redelivered event ID is refused');
select throws_ok($$delete from notifications.resend_events$$, '42501', null, 'the module role cannot delete dedup rows');
select set_config('qm.actor', '', true);
select throws_ok($$insert into notifications.resend_events (resend_event_id) values ('msg_TESTresend02')$$, '42501', null,
  'a request without the system actor cannot insert');
select is((select count(*)::int from notifications.resend_events), 0, 'and sees nothing');
reset role;

set local role qm_billing;
select throws_ok($$select * from notifications.resend_events$$, '42501', null, 'another module role is denied');
reset role;

select * from finish();
rollback;
