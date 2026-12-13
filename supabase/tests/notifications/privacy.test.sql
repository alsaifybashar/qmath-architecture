begin;
select plan(4);

grant usage on schema extensions to qm_notifications, qm_planner;
select pgmq.send('notifications_email', '{"key": "k1", "userId": "01J7NT0S00000000000000002A"}'::jsonb);
select pgmq.send('notifications_email_dlq', '{"key": "k2", "userId": "01J7NT0S00000000000000002A"}'::jsonb);
select pgmq.send('notifications_email_dlq', '{"key": "k3", "userId": "01J7NT0S00000000000000002B"}'::jsonb);

set local role qm_notifications;
select set_config('qm.actor', 'system', true);
select is(
  (select count(*)::int from (select 1 from pgmq.q_notifications_email where message ->> 'userId' = '01J7NT0S00000000000000002A') x),
  1, 'the module finds a user''s queued email jobs'
);
with gone as (
  delete from pgmq.q_notifications_email_dlq where message ->> 'userId' = '01J7NT0S00000000000000002A' returning 1
)
select is((select count(*)::int from gone), 1, 'erasure deletes the user''s dead-lettered email jobs');
select is((select count(*)::int from pgmq.q_notifications_email_dlq), 1, 'other users'' dead letters stay');
reset role;

set local role qm_planner;
select throws_ok($$delete from pgmq.q_notifications_email_dlq$$, '42501', null, 'another module cannot touch the dead letters');
reset role;

select * from finish();
rollback;
