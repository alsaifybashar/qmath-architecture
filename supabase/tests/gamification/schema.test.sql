begin;
select plan(50);

create function pg_temp.affected(p_sql text) returns integer language plpgsql as $$
declare n integer;
begin
  execute p_sql;
  get diagnostics n = row_count;
  return n;
end
$$;

-- Tables, RLS, columns.
select has_table('gamification', t, format('gamification.%s exists', t))
from unnest(array['cities', 'placements', 'achievements', 'ledger', 'islands', 'focus_sessions', 'goals', 'outbox', 'processed_events', 'tombstones']) as t;
select is(
  (select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'gamification' and c.relkind in ('r', 'p') and not c.relrowsecurity),
  0, 'no table in the gamification schema lacks RLS'
);
select is(
  (select count(*)::int from unnest(array['cities', 'placements', 'achievements', 'ledger', 'islands', 'focus_sessions', 'goals']) as t
   where not exists (select 1 from information_schema.columns where table_schema = 'gamification' and table_name = t and column_name = 'tenant_id')
      or not exists (select 1 from information_schema.columns where table_schema = 'gamification' and table_name = t and column_name = 'created_at')
      or not exists (select 1 from information_schema.columns where table_schema = 'gamification' and table_name = t and column_name = 'updated_at')),
  0, 'every gamification table carries tenant_id, created_at and updated_at'
);
select has_column('gamification', 'cities', 'version', 'cities carry a version for compare-and-set');

-- Queues and jobs.
select ok(exists (select 1 from pgmq.list_queues() where queue_name = q), format('queue %s exists', q))
from unnest(array['gamification_events', 'gamification_events_dlq']) as q;
select is((select schedule from cron.job where jobname = 'gamification-retention'), '0 5 * * *', 'the retention purge runs nightly');
select ok(not has_function_privilege('qm_gamification', 'gamification.purge_retention()', 'execute'), 'only cron runs the purge');

-- Fixtures for student B, as the module's system actor.
select set_config('qm.actor', 'system', true);
insert into gamification.cities (user_id, build_points) values ('01J7GM0S00000000000000000B', 10);
insert into gamification.placements (placement_id, user_id, building_type, x, y)
values ('01J7GM0P00000000000000000B', '01J7GM0S00000000000000000B', 'library', 2, 3);
insert into gamification.achievements (user_id, achievement_id, progress)
values ('01J7GM0S00000000000000000B', '01J7GM0A00000000000000000A', 3);
insert into gamification.ledger (entry_id, user_id, source_event_id, source, points)
values ('01J7GM0R00000000000000000B', '01J7GM0S00000000000000000B', '01J7GM0E00000000000000000B', 'lesson.completed', 10);

select throws_ok(
  $$insert into gamification.ledger (entry_id, user_id, source_event_id, source, points)
    values ('01J7GM0R00000000000000000Z', '01J7GM0S00000000000000000B', '01J7GM0E00000000000000000B', 'lesson.completed', 10)$$,
  '23505', null, 'an event awards points once'
);
select throws_ok(
  $$insert into gamification.placements (placement_id, user_id, building_type, x, y)
    values ('01J7GM0P00000000000000000Z', '01J7GM0S00000000000000000B', 'park', 2, 3)$$,
  '23505', null, 'one building per grid cell'
);
select throws_ok($$update gamification.cities set build_points = -1$$, '23514', null, 'build points never go negative');

-- Islands (ADR-0059).
insert into gamification.goals (user_id, daily_xp) values ('01J7GM0S00000000000000000B', 70);
insert into gamification.islands (user_id, week_start, biome, xp_per_level) values ('01J7GM0S00000000000000000B', '2027-01-04', 'winter', 70);
insert into gamification.focus_sessions (session_id, user_id, started_at, ends_at)
values ('01J7GM0F00000000000000000B', '01J7GM0S00000000000000000B', now(), now() + interval '25 minutes');
select throws_ok($$insert into gamification.islands (user_id, week_start, biome, xp_per_level)
  values ('01J7GM0S00000000000000000B', '2027-01-05', 'winter', 70)$$, '23514', null, 'an island starts on a Monday');
select throws_ok($$insert into gamification.focus_sessions (session_id, user_id, started_at, ends_at)
  values ('01J7GM0F00000000000000000C', '01J7GM0S00000000000000000B', now(), now() + interval '25 minutes')$$,
  '23505', null, 'one open focus session per student');
select throws_ok($$insert into gamification.focus_sessions (session_id, user_id, started_at, ends_at)
  values ('01J7GM0F00000000000000000C', '01J7GM0S00000000000000000A', now(), now() + interval '91 minutes')$$,
  '23514', null, 'a focus session lasts at most 90 minutes');
select ok(exists (select 1 from platform.subscriptions where detail_type = 'profile.mastery.updated' and queue = 'gamification_events'),
  'gamification hears about strong topics');
select set_config('qm.actor', '', true);

grant usage on schema extensions to qm_profile, qm_content, qm_exams, qm_tutor, qm_analytics, qm_adaptive, qm_planner,
  qm_notifications, qm_gamification, qm_billing, qm_admin;

-- No other module role can read or write the gamification schema.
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
  bool_and(pg_temp.denied(r, 'select 1 from gamification.cities limit 1'))
    and bool_and(pg_temp.denied(r, 'select 1 from gamification.ledger limit 1'))
    and bool_and(pg_temp.denied(r, 'select 1 from gamification.focus_sessions limit 1'))
    and bool_and(pg_temp.denied(r, 'select 1 from gamification.islands limit 1'))
    and bool_and(pg_temp.denied(r, 'select 1 from gamification.goals limit 1'))
    and bool_and(pg_temp.denied(r, $$insert into gamification.cities (user_id) values ('01J7GM0S00000000000000000C')$$))
    and bool_and(pg_temp.denied(r, 'delete from gamification.achievements')),
  'no other module role can read or write gamification tables'
)
from unnest(array['qm_profile', 'qm_content', 'qm_exams', 'qm_tutor', 'qm_analytics', 'qm_adaptive', 'qm_planner',
                  'qm_notifications', 'qm_billing', 'qm_admin', 'authenticated', 'anon']) as r;

-- Student A, then B, through the gamification module role.
set local role qm_gamification;
select set_config('request.jwt.claims', '{"role": "authenticated", "qm:uid": "01J7GM0S00000000000000000A"}', true);
select is((select count(*)::int from gamification.cities), 0, 'student A sees no city of student B');
select is((select count(*)::int from gamification.placements), 0, 'student A sees no building of student B');
select is((select count(*)::int from gamification.achievements), 0, 'student A sees no achievement of student B');
select is((select count(*)::int from gamification.ledger), 0, 'student A sees no points of student B');
select is((select count(*)::int from gamification.islands) + (select count(*)::int from gamification.focus_sessions)
  + (select count(*)::int from gamification.goals), 0, 'student A sees no island, focus session or goal of student B');
select throws_ok($$insert into gamification.islands (user_id, week_start, biome, xp, xp_per_level)
  values ('01J7GM0S00000000000000000A', '2027-01-04', 'winter', 9999, 1)$$, '42501', null, 'student A cannot create an island with XP');
select throws_ok($$insert into gamification.focus_sessions (session_id, user_id, started_at, ends_at)
  values ('01J7GM0F00000000000000000D', '01J7GM0S00000000000000000A', now(), now() + interval '15 minutes')$$,
  '42501', null, 'student A cannot write a focus session directly');
select throws_ok($$insert into gamification.cities (user_id, build_points) values ('01J7GM0S00000000000000000A', 9999)$$,
  '42501', null, 'student A cannot create a city with points');
select throws_ok(
  $$insert into gamification.ledger (entry_id, user_id, source_event_id, source, points)
    values ('01J7GM0R00000000000000000A', '01J7GM0S00000000000000000A', '01J7GM0E00000000000000000A', 'lesson.completed', 500)$$,
  '42501', null, 'student A cannot award themselves points'
);
select throws_ok($$insert into gamification.tombstones (user_id) values ('01J7GM0S00000000000000000B')$$, '42501', null,
  'student A cannot tombstone another user (the purge deletes by tombstone)');

select set_config('request.jwt.claims', '{"role": "authenticated", "qm:uid": "01J7GM0S00000000000000000B"}', true);
select is((select count(*)::int from gamification.islands), 1, 'student B reads their own island');
select is(pg_temp.affected($$update gamification.islands set xp = 9999$$), 0, 'student B cannot raise their own XP');
select is((select build_points from gamification.cities), 10, 'student B reads their own city');
select is(pg_temp.affected($$update gamification.cities set build_points = 9999$$), 0, 'student B cannot raise their own points');
select throws_ok(
  $$insert into gamification.placements (placement_id, user_id, building_type, x, y)
    values ('01J7GM0P00000000000000000C', '01J7GM0S00000000000000000B', 'tower', 0, 0)$$,
  '42501', null, 'student B cannot place a building without the module''s checks'
);
select is(pg_temp.affected($$delete from gamification.placements$$), 0, 'student B cannot delete their buildings directly');

-- The module (system actor).
select set_config('request.jwt.claims', '', true);
select set_config('qm.actor', 'system', true);
select lives_ok(
  $$insert into gamification.ledger (entry_id, user_id, source_event_id, source, points)
    values ('01J7GM0R00000000000000000C', '01J7GM0S00000000000000000B', '01J7GM0E00000000000000000C', 'exam.graded', 20)$$,
  'the module awards points through its own role'
);
select is(pg_temp.affected($$update gamification.cities set build_points = build_points - 5, version = version + 1
  where user_id = '01J7GM0S00000000000000000B' and version = 1$$), 1, 'a placement spends points with compare-and-set');
select is(pg_temp.affected($$update gamification.cities set build_points = 0, version = version + 1
  where user_id = '01J7GM0S00000000000000000B' and version = 1$$), 0, 'a stale version changes nothing');
select throws_ok($$update gamification.ledger set points = 999$$, '42501', null, 'awards are never edited');
select lives_ok($$select count(*) from gamification.read_events(1, 30, 5)$$, 'qm_gamification reads its event queue');
reset role;

-- Retention purge.
insert into gamification.cities (user_id) values ('01J7GM0S00000000000000000A');
insert into gamification.tombstones (user_id) values ('01J7GM0S00000000000000000B');
select lives_ok($$select gamification.purge_retention()$$, 'the purge runs');
select is((select count(*)::int from gamification.cities where user_id = '01J7GM0S00000000000000000B')
          + (select count(*)::int from gamification.placements)
          + (select count(*)::int from gamification.achievements)
          + (select count(*)::int from gamification.islands)
          + (select count(*)::int from gamification.focus_sessions)
          + (select count(*)::int from gamification.goals)
          + (select count(*)::int from gamification.ledger), 0, 'a tombstoned user''s city, buildings, achievements, islands and points are gone');
select has_index('gamification', 'focus_sessions', 'focus_sessions_open', 'the open-session index exists');
select is((select count(*)::int from gamification.cities where user_id = '01J7GM0S00000000000000000A'), 1,
  'other users keep their city');

select * from finish();
rollback;
