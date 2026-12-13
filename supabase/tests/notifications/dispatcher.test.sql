begin;
select plan(13);

select has_column('notifications', 'inbox', 'dedupe_key', 'the inbox has a dedupe key');
select ok(exists (select 1 from pgmq.list_queues() where queue_name = q), format('queue %s exists', q))
from unnest(array['notifications_email', 'notifications_email_dlq']) as q;

grant usage on schema extensions to qm_notifications, qm_planner;

-- The dispatcher as the module's system actor: one inbox row per (user, dedupe key), and the email job in the same
-- transaction.
set local role qm_notifications;
select set_config('qm.actor', 'system', true);
select lives_ok(
  $$insert into notifications.inbox (notification_id, user_id, kind, title, body, dedupe_key)
    values ('01J7NT0N00000000000000001A', '01J7NT0S00000000000000001A', 'examResults', '{"en": "x", "sv": "x"}',
            '{"en": "x", "sv": "x"}', 'exam.graded:att_1')$$,
  'the dispatcher writes an inbox row with a dedupe key'
);
with again as (
  insert into notifications.inbox (notification_id, user_id, kind, title, body, dedupe_key)
  values ('01J7NT0N00000000000000001B', '01J7NT0S00000000000000001A', 'examResults', '{"en": "y", "sv": "y"}',
          '{"en": "y", "sv": "y"}', 'exam.graded:att_1')
  on conflict (user_id, dedupe_key) where dedupe_key is not null do nothing returning 1
)
select is((select count(*)::int from again), 0, 'a regrade of the same attempt adds no second row');
select lives_ok(
  $$insert into notifications.inbox (notification_id, user_id, kind, title, body, dedupe_key)
    values ('01J7NT0N00000000000000001C', '01J7NT0S00000000000000001B', 'examResults', '{"en": "x", "sv": "x"}',
            '{"en": "x", "sv": "x"}', 'exam.graded:att_1')$$,
  'the key is per user'
);
select lives_ok($$select pgmq.send('notifications_email', '{"key": "k"}'::jsonb)$$, 'the module queues an email job');
select is(
  (select count(*)::int from notifications.read_events(10, 0, 5, 'notifications_email')), 1,
  'the module reads its email queue through read_events'
);
select lives_ok(
  $$select pgmq.delete('notifications_email', (select max(msg_id) from pgmq.q_notifications_email))$$,
  'the sender deletes a sent job'
);
select set_config('qm.actor', '', true);

-- Student A cannot see student B's rows, nor write inbox rows to probe B's dedupe keys.
select set_config('request.jwt.claims', '{"role": "authenticated", "qm:uid": "01J7NT0S00000000000000001B"}', true);
select is((select count(*)::int from notifications.inbox where user_id = '01J7NT0S00000000000000001A'), 0,
  'a student sees no other student''s notifications');
select throws_ok(
  $$insert into notifications.inbox (notification_id, user_id, kind, title, body, dedupe_key)
    values ('01J7NT0N00000000000000001D', '01J7NT0S00000000000000001B', 'examResults', '{"en": "x", "sv": "x"}',
            '{"en": "x", "sv": "x"}', 'exam.graded:att_1')$$,
  '42501', null, 'a student cannot write inbox rows'
);
reset role;

set local role qm_planner;
select throws_ok($$select pgmq.send('notifications_email', '{}'::jsonb)$$, '42501', null, 'another module cannot queue notification email');
reset role;

select ok(not has_function_privilege('qm_notifications', 'notifications.purge_retention()', 'execute'), 'only cron runs the purge');

select * from finish();
rollback;
