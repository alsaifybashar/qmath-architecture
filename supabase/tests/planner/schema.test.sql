begin;
select plan(42);

create function pg_temp.affected(p_sql text) returns integer language plpgsql as $$
declare n integer;
begin
  execute p_sql;
  get diagnostics n = row_count;
  return n;
end
$$;

-- Tables, RLS, columns.
select has_table('planner', t, format('planner.%s exists', t))
from unnest(array['items', 'reminders', 'habit_days', 'streaks', 'ical_tokens', 'outbox', 'processed_events',
                  'tombstones']) as t;
select is(
  (select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'planner' and c.relkind in ('r', 'p') and not c.relrowsecurity),
  0, 'no table in the planner schema lacks RLS'
);
select is(
  (select count(*)::int from unnest(array['items', 'reminders', 'habit_days', 'streaks', 'ical_tokens']) as t
   where not exists (select 1 from information_schema.columns where table_schema = 'planner' and table_name = t and column_name = 'tenant_id')
      or not exists (select 1 from information_schema.columns where table_schema = 'planner' and table_name = t and column_name = 'created_at')
      or not exists (select 1 from information_schema.columns where table_schema = 'planner' and table_name = t and column_name = 'updated_at')),
  0, 'every planner table carries tenant_id, created_at and updated_at'
);
select has_column('planner', 'reminders', 'due_at', 'reminders carry due_at for the planner-reminders job');
select has_column('planner', 'ical_tokens', 'token_sha256', 'only the token hash is stored');

-- Queues and jobs.
select ok(exists (select 1 from pgmq.list_queues() where queue_name = q), format('queue %s exists', q))
from unnest(array['planner_events', 'planner_events_dlq']) as q;
select is((select schedule from cron.job where jobname = 'planner-retention'), '30 4 * * *', 'the retention purge runs nightly');
select ok(not has_function_privilege('qm_planner', 'planner.purge_retention()', 'execute'), 'only cron runs the purge');

-- Fixtures for student B, as the module's system actor.
select set_config('qm.actor', 'system', true);
insert into planner.items (item_id, user_id, type, title, due_at)
values ('01J7TV0J00000000000000000B', '01J7TV0S00000000000000000B', 'deadline', 'B inlämning', now() + interval '2 days');
insert into planner.reminders (reminder_id, item_id, user_id, offset_min, channels, due_at)
values ('01J7TV0R00000000000000000B', '01J7TV0J00000000000000000B', '01J7TV0S00000000000000000B', 60, '{email}', now() + interval '1 day');
insert into planner.habit_days (user_id, day) values ('01J7TV0S00000000000000000B', current_date);
insert into planner.streaks (user_id, current_days, longest_days, last_active_day)
values ('01J7TV0S00000000000000000B', 1, 4, current_date);
insert into planner.ical_tokens (token_id, user_id, token_sha256)
values ('01J7TV0K00000000000000000B', '01J7TV0S00000000000000000B', sha256('b-token'));
select set_config('qm.actor', '', true);

select throws_ok(
  $$insert into planner.reminders (reminder_id, item_id, user_id, offset_min, channels, due_at)
    values ('01J7TV0R00000000000000000Z', '01J7TV0J00000000000000000B', '01J7TV0S00000000000000000B', 0, '{sms}', now())$$,
  '23514', null, 'reminder channels are email or inapp'
);
select throws_ok(
  $$insert into planner.ical_tokens (token_id, user_id, token_sha256)
    values ('01J7TV0K00000000000000000Z', '01J7TV0S00000000000000000B', sha256('second'))$$,
  '23505', null, 'a student has at most one live feed token'
);

grant usage on schema extensions to qm_profile, qm_content, qm_exams, qm_tutor, qm_analytics, qm_adaptive, qm_planner,
  qm_notifications, qm_gamification, qm_billing, qm_admin;

-- No other module role can read or write the planner schema.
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
  bool_and(pg_temp.denied(r, 'select 1 from planner.items limit 1'))
    and bool_and(pg_temp.denied(r, 'select 1 from planner.ical_tokens limit 1'))
    and bool_and(pg_temp.denied(r, $$insert into planner.items (item_id, user_id, type, title, due_at)
      values ('01J7TV0J00000000000000000Z', '01J7TV0S00000000000000000B', 'task', 'x', now())$$))
    and bool_and(pg_temp.denied(r, 'delete from planner.streaks')),
  'no other module role can read or write planner tables'
)
from unnest(array['qm_profile', 'qm_content', 'qm_exams', 'qm_tutor', 'qm_analytics', 'qm_adaptive', 'qm_notifications',
                  'qm_gamification', 'qm_billing', 'qm_admin', 'authenticated', 'anon']) as r;

-- Student A through the planner module role.
set local role qm_planner;
select set_config('request.jwt.claims', '{"role": "authenticated", "qm:uid": "01J7TV0S00000000000000000A"}', true);
select is((select count(*)::int from planner.items), 0, 'student A sees no item of student B');
select is((select count(*)::int from planner.reminders), 0, 'student A sees no reminder of student B');
select is((select count(*)::int from planner.habit_days), 0, 'student A sees no habit day of student B');
select is((select count(*)::int from planner.streaks), 0, 'student A sees no streak of student B');
select is((select count(*)::int from planner.ical_tokens), 0, 'student A sees no feed token of student B');
select lives_ok(
  $$insert into planner.items (item_id, user_id, type, title, due_at)
    values ('01J7TV0J00000000000000000A', '01J7TV0S00000000000000000A', 'examDate', 'Tentamen', now() + interval '7 days')$$,
  'student A creates their own item'
);
select lives_ok(
  $$insert into planner.reminders (reminder_id, item_id, user_id, offset_min, channels, due_at)
    values ('01J7TV0R00000000000000000A', '01J7TV0J00000000000000000A', '01J7TV0S00000000000000000A', 1440, '{email,inapp}', now() + interval '6 days')$$,
  'student A sets a reminder on their own item'
);
select throws_ok(
  $$insert into planner.items (item_id, user_id, type, title, due_at)
    values ('01J7TV0J00000000000000000C', '01J7TV0S00000000000000000B', 'task', 'x', now())$$,
  '42501', null, 'student A cannot create an item for student B'
);
select throws_ok(
  $$insert into planner.reminders (reminder_id, item_id, user_id, offset_min, channels, due_at)
    values ('01J7TV0R00000000000000000C', '01J7TV0J00000000000000000B', '01J7TV0S00000000000000000A', 0, '{email}', now())$$,
  '23503', null, 'student A cannot attach a reminder to student B''s item'
);
select is(pg_temp.affected($$update planner.items set title = 'Tentamen, sal 3'$$), 1, 'student A updates only their own item');
select is(pg_temp.affected($$delete from planner.reminders where user_id = '01J7TV0S00000000000000000B'$$), 0,
  'student A cannot delete student B''s reminders');
select throws_ok(
  $$insert into planner.streaks (user_id, current_days, longest_days) values ('01J7TV0S00000000000000000A', 99, 99)$$,
  '42501', null, 'student A cannot write their own streak'
);
select throws_ok(
  $$insert into planner.habit_days (user_id, day) values ('01J7TV0S00000000000000000A', current_date)$$,
  '42501', null, 'student A cannot write their own habit days'
);
select lives_ok(
  $$insert into planner.ical_tokens (token_id, user_id, token_sha256) values ('01J7TV0K00000000000000000A', '01J7TV0S00000000000000000A', sha256('a-token'))$$,
  'student A creates their own feed token'
);
select throws_ok($$insert into planner.tombstones (user_id) values ('01J7TV0S00000000000000000B')$$, '42501', null,
  'student A cannot tombstone another user (the purge deletes by tombstone)');

-- The ical route has no student session: it resolves the token hash as the system actor.
select set_config('request.jwt.claims', '', true);
select set_config('qm.actor', 'system', true);
select is((select user_id from planner.ical_tokens where token_sha256 = sha256('b-token') and revoked_at is null),
  '01J7TV0S00000000000000000B', 'the system actor resolves a feed token by its hash');
select lives_ok($$select count(*) from planner.read_events(1, 30, 5)$$, 'qm_planner reads its event queue');
reset role;

-- Retention purge.
update planner.items set completed_at = now() - interval '13 months' where item_id = '01J7TV0J00000000000000000B';
update planner.ical_tokens set revoked_at = now() - interval '31 days' where token_id = '01J7TV0K00000000000000000B';
insert into planner.tombstones (user_id) values ('01J7TV0S00000000000000000A');
select lives_ok($$select planner.purge_retention()$$, 'the purge runs');
select is((select count(*)::int from planner.items where item_id = '01J7TV0J00000000000000000B'), 0,
  'items completed over 12 months ago are purged');
select is((select count(*)::int from planner.reminders where item_id = '01J7TV0J00000000000000000B'), 0,
  'and their reminders with them');
select is((select count(*)::int from planner.items where user_id = '01J7TV0S00000000000000000A'), 0,
  'a tombstoned user''s items are gone');
select is((select count(*)::int from planner.ical_tokens where token_id = '01J7TV0K00000000000000000B'), 0,
  'feed tokens revoked over 30 days ago are purged');
select is((select count(*)::int from planner.streaks where user_id = '01J7TV0S00000000000000000B'), 1,
  'other users keep their streaks');

select * from finish();
rollback;
