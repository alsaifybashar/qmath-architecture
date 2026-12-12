begin;
select plan(44);

create function pg_temp.affected(p_sql text) returns integer language plpgsql as $$
declare n integer;
begin
  execute p_sql;
  get diagnostics n = row_count;
  return n;
end
$$;

-- Tables, RLS, columns.
select has_table('notifications', t, format('notifications.%s exists', t))
from unnest(array['inbox', 'preferences', 'suppressions', 'outbox', 'processed_events', 'tombstones']) as t;
select is(
  (select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'notifications' and c.relkind in ('r', 'p') and not c.relrowsecurity),
  0, 'no table in the notifications schema lacks RLS'
);
select is(
  (select count(*)::int from unnest(array['inbox', 'preferences', 'suppressions']) as t
   where not exists (select 1 from information_schema.columns where table_schema = 'notifications' and table_name = t and column_name = 'tenant_id')
      or not exists (select 1 from information_schema.columns where table_schema = 'notifications' and table_name = t and column_name = 'created_at')
      or not exists (select 1 from information_schema.columns where table_schema = 'notifications' and table_name = t and column_name = 'updated_at')),
  0, 'every notifications table carries tenant_id, created_at and updated_at'
);
select has_column('notifications', 'inbox', 'expires_at', 'the inbox has a retention column');
select hasnt_column('notifications', 'suppressions', 'user_id', 'suppressions are not tied to a user');

-- Queues and jobs.
select ok(exists (select 1 from pgmq.list_queues() where queue_name = q), format('queue %s exists', q))
from unnest(array['notifications_events', 'notifications_events_dlq', 'notifications_feedback', 'notifications_feedback_dlq']) as q;
select is((select schedule from cron.job where jobname = 'notifications-retention'), '45 4 * * *', 'the retention purge runs nightly');
select ok(not has_function_privilege('qm_notifications', 'notifications.purge_retention()', 'execute'), 'only cron runs the purge');

-- Fixtures for student B, as the module's system actor.
select set_config('qm.actor', 'system', true);
insert into notifications.inbox (notification_id, user_id, kind, title, body)
values ('01J7NT0N00000000000000000B', '01J7NT0S00000000000000000B', 'examResults',
        '{"en": "Exam graded", "sv": "Tentan rättad"}', '{"en": "See your result", "sv": "Se ditt resultat"}');
insert into notifications.preferences (user_id, marketing_consent) values ('01J7NT0S00000000000000000B', true);
insert into notifications.suppressions (suppression_id, address_sha256, reason)
values ('01J7NT0X00000000000000000B', sha256('b@example.test'), 'bounce');
select set_config('qm.actor', '', true);

select throws_ok(
  $$insert into notifications.inbox (notification_id, user_id, kind, title, body)
    values ('01J7NT0N00000000000000000Z', '01J7NT0S00000000000000000B', 'product', '{"en": "x"}', '{"en": "x", "sv": "x"}')$$,
  '23514', null, 'titles are bilingual'
);
select throws_ok(
  $$insert into notifications.inbox (notification_id, user_id, kind, title, body, expires_at)
    values ('01J7NT0N00000000000000000Y', '01J7NT0S00000000000000000B', 'product', '{"en": "x", "sv": "x"}',
            '{"en": "x", "sv": "x"}', 'infinity')$$,
  '23514', null, 'a notification cannot be kept past 90 days'
);
select throws_ok(
  $$insert into notifications.inbox (notification_id, user_id, kind, title, body, link)
    values ('01J7NT0N00000000000000000X', '01J7NT0S00000000000000000B', 'product', '{"en": "x", "sv": "x"}',
            '{"en": "x", "sv": "x"}', 'https://evil.example')$$,
  '23514', null, 'links are in-app paths only'
);

grant usage on schema extensions to qm_profile, qm_content, qm_exams, qm_tutor, qm_analytics, qm_adaptive, qm_planner,
  qm_notifications, qm_gamification, qm_billing, qm_admin;

-- No other module role can read or write the notifications schema.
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
  bool_and(pg_temp.denied(r, 'select 1 from notifications.inbox limit 1'))
    and bool_and(pg_temp.denied(r, 'select 1 from notifications.suppressions limit 1'))
    and bool_and(pg_temp.denied(r, $$insert into notifications.preferences (user_id) values ('01J7NT0S00000000000000000C')$$))
    and bool_and(pg_temp.denied(r, $$select pgmq.send('notifications_feedback', '{}'::jsonb)$$)),
  'no other module role can read or write notifications tables or its feedback queue'
)
from unnest(array['qm_profile', 'qm_content', 'qm_exams', 'qm_tutor', 'qm_analytics', 'qm_adaptive', 'qm_planner',
                  'qm_gamification', 'qm_billing', 'qm_admin', 'authenticated', 'anon']) as r;

-- Student A through the notifications module role.
set local role qm_notifications;
select set_config('request.jwt.claims', '{"role": "authenticated", "qm:uid": "01J7NT0S00000000000000000A"}', true);
select is((select count(*)::int from notifications.inbox), 0, 'student A sees no notification of student B');
select is((select count(*)::int from notifications.preferences), 0, 'student A sees no preferences of student B');
select is((select count(*)::int from notifications.suppressions), 0, 'a student transaction does not see suppressions');
select is(pg_temp.affected($$update notifications.inbox set read_at = now()$$), 0, 'student A cannot mark student B''s inbox read');
select is(pg_temp.affected($$update notifications.preferences set product = true$$), 0, 'student A cannot change student B''s preferences');
select lives_ok($$insert into notifications.preferences (user_id, product) values ('01J7NT0S00000000000000000A', true)$$,
  'student A sets their own preferences');
select throws_ok($$update notifications.preferences set marketing_consent = true$$, '42501', null,
  'student A cannot grant themselves marketing consent');
select throws_ok($$update notifications.preferences set tenant_id = 'other'$$, '42501', null,
  'student A cannot move their preferences to another tenant');
select throws_ok(
  $$insert into notifications.preferences (user_id) values ('01J7NT0S00000000000000000C')$$,
  '42501', null, 'student A cannot create preferences for another student'
);
select throws_ok(
  $$insert into notifications.inbox (notification_id, user_id, kind, title, body)
    values ('01J7NT0N00000000000000000A', '01J7NT0S00000000000000000A', 'product', '{"en": "x", "sv": "x"}', '{"en": "x", "sv": "x"}')$$,
  '42501', null, 'student A cannot write their own inbox'
);
select throws_ok(
  $$insert into notifications.suppressions (suppression_id, address_sha256, reason)
    values ('01J7NT0X00000000000000000A', sha256('a@example.test'), 'complaint')$$,
  '42501', null, 'student A cannot write suppressions'
);
select throws_ok($$insert into notifications.tombstones (user_id) values ('01J7NT0S00000000000000000B')$$, '42501', null,
  'student A cannot tombstone another user (the purge deletes by tombstone)');

-- The module (system actor): delivery, consent copy and webhook feedback.
select set_config('request.jwt.claims', '', true);
select set_config('qm.actor', 'system', true);
select lives_ok(
  $$insert into notifications.inbox (notification_id, user_id, kind, title, body, link)
    values ('01J7NT0N00000000000000000A', '01J7NT0S00000000000000000A', 'reminders', '{"en": "Due", "sv": "Snart"}',
            '{"en": "Tomorrow", "sv": "Imorgon"}', '/planner')$$,
  'the dispatcher writes student A''s inbox'
);
select lives_ok($$update notifications.preferences set marketing_consent = true, marketing_consent_at = now() where user_id = '01J7NT0S00000000000000000A'$$,
  'the consent consumer updates the consent copy');
select throws_ok(
  $$insert into notifications.suppressions (suppression_id, address_sha256, reason)
    values ('01J7NT0X00000000000000000C', sha256('b@example.test'), 'complaint')$$,
  '23505', null, 'an address is suppressed once'
);
select lives_ok($$select pgmq.send('notifications_feedback', '{"type": "bounce"}'::jsonb)$$, 'the webhook enqueues feedback');
select lives_ok($$select count(*) from notifications.read_events(1, 30, 5)$$, 'qm_notifications reads its event queue');

select set_config('qm.actor', '', true);
select set_config('request.jwt.claims', '{"role": "authenticated", "qm:uid": "01J7NT0S00000000000000000A"}', true);
select is(pg_temp.affected($$update notifications.inbox set read_at = now() where read_at is null$$), 1,
  'student A marks their own notification read');
select throws_ok($$update notifications.inbox set expires_at = now() + interval '50 years', created_at = now() + interval '50 years'$$,
  '42501', null, 'student A cannot extend a notification''s retention');
select throws_ok($$update notifications.inbox set title = '{"en": "x", "sv": "x"}'$$, '42501', null,
  'student A cannot rewrite a notification');
reset role;

-- Retention purge.
select set_config('qm.actor', 'system', true);
update notifications.inbox set created_at = now() - interval '91 days', expires_at = now() - interval '1 day'
where notification_id = '01J7NT0N00000000000000000B';
insert into notifications.tombstones (user_id) values ('01J7NT0S00000000000000000A');
select lives_ok($$select notifications.purge_retention()$$, 'the purge runs');
select is((select count(*)::int from notifications.inbox where notification_id = '01J7NT0N00000000000000000B'), 0,
  'notifications are purged after 90 days');
select is((select count(*)::int from notifications.inbox where user_id = '01J7NT0S00000000000000000A')
          + (select count(*)::int from notifications.preferences where user_id = '01J7NT0S00000000000000000A'), 0,
  'a tombstoned user''s inbox and preferences are gone');
select is((select count(*)::int from notifications.suppressions), 1, 'suppression hashes stay');

select * from finish();
rollback;
