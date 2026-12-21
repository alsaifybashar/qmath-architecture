begin;
select plan(10);

-- NTF-04a: the Resend webhook's dedup table. System actor only, insert and read; nobody else.
select has_table('notifications', 'resend_events', 'notifications.resend_events exists');
select ok((select relrowsecurity from pg_class where oid = 'notifications.resend_events'::regclass), 'RLS is on');

-- pgTAP lives in `extensions`; the grant is rolled back with the test.
grant usage on schema extensions to qm_notifications;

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

create function pg_temp.denied(p_role text, p_sql text) returns boolean language plpgsql as $$
begin
  execute format('set local role %I', p_role);
  begin
    execute p_sql;
  exception when insufficient_privilege then
    reset role;
    return true;
  end;
  reset role;
  return false;
end
$$;
select ok(
  bool_and(pg_temp.denied(r, 'select 1 from notifications.resend_events limit 1'))
    and bool_and(pg_temp.denied(r, $$insert into notifications.resend_events (resend_event_id) values ('msg_TESTresend03')$$)),
  'no other module role, authenticated or anon can read or write resend_events'
)
from unnest(array['qm_profile', 'qm_content', 'qm_exams', 'qm_tutor', 'qm_analytics', 'qm_adaptive', 'qm_planner',
                  'qm_gamification', 'qm_billing', 'qm_admin', 'authenticated', 'anon']) as r;

insert into notifications.resend_events (resend_event_id, created_at)
values ('msg_TESTresendOld', now() - interval '31 days'), ('msg_TESTresendNew', now() - interval '29 days');
select notifications.purge_retention();
select is((select array_agg(resend_event_id order by resend_event_id) from notifications.resend_events
           where resend_event_id like 'msg\_TESTresend%'),
  array['msg_TESTresend01', 'msg_TESTresendNew'], 'the purge deletes dedup rows older than 30 days only');

select * from finish();
rollback;
