begin;
select plan(13);

create function pg_temp.credit(p_entry text, p_user text, p_day date, p_points integer) returns void language sql as $$
  insert into gamification.ledger (entry_id, user_id, source_event_id, source, points, earned_on)
  values (p_entry, p_user, p_entry, 'lesson.completed', p_points, p_day)
$$;
create function pg_temp.islands(p_user text) returns text language sql as $$
  select string_agg(format('%s %s %s/%s', week_start, biome, xp, xp_per_level), ', ' order by week_start)
  from gamification.islands where user_id = p_user
$$;

select is(
  (select filter from platform.subscriptions where detail_type = 'city.level.changed' and queue = 'notifications_events'),
  '{"data": {"level": 7}}'::jsonb, 'notifications hears only about level 7');
select is(
  (select filter from platform.subscriptions where detail_type = 'city.level.changed' and queue = 'analytics_events'),
  null, 'analytics still hears about every level');
select ok(not has_function_privilege('qm_gamification', 'gamification.rebuild_islands()', 'execute'), 'only the owner rebuilds islands');

-- A: only older code wrote rows. Sunday 2027-01-03 and Monday 2027-01-04 are two weeks, also over the change of year.
select pg_temp.credit('01J7GM0R0000000000000000A1', '01J7GM0S00000000000000000A', '2026-12-28', 10);
select pg_temp.credit('01J7GM0R0000000000000000A2', '01J7GM0S00000000000000000A', '2027-01-03', 20);
select pg_temp.credit('01J7GM0R0000000000000000A3', '01J7GM0S00000000000000000A', '2027-01-04', 3);
-- Work above the daily cap gives a row without XP. A week of only such rows has no island.
select pg_temp.credit('01J7GM0R0000000000000000A4', '01J7GM0S00000000000000000A', '2027-01-11', 0);
-- B: newer code wrote the island and its rows. It has its own goal and is reviewed.
select pg_temp.credit('01J7GM0R0000000000000000B1', '01J7GM0S00000000000000000B', '2027-01-05', 60);
insert into gamification.islands (user_id, week_start, biome, xp, xp_per_level, reviewed_at)
values ('01J7GM0S00000000000000000B', '2027-01-04', 'autumn', 60, 20, '2027-01-11T08:00:00Z');
-- C: older code wrote the first row of the week, newer code the second and an island with only that one.
select pg_temp.credit('01J7GM0R0000000000000000C1', '01J7GM0S00000000000000000C', '2027-01-04', 30);
select pg_temp.credit('01J7GM0R0000000000000000C2', '01J7GM0S00000000000000000C', '2027-01-06', 50);
insert into gamification.islands (user_id, week_start, biome, xp, xp_per_level)
values ('01J7GM0S00000000000000000C', '2027-01-04', 'winter', 50, 70);
-- D: an island with more than its rows add up to.
select pg_temp.credit('01J7GM0R0000000000000000D1', '01J7GM0S00000000000000000D', '2027-01-04', 10);
insert into gamification.islands (user_id, week_start, biome, xp, xp_per_level)
values ('01J7GM0S00000000000000000D', '2027-01-04', 'winter', 280, 40);
-- E: has a goal, and older code wrote the first row of the week.
select pg_temp.credit('01J7GM0R0000000000000000E1', '01J7GM0S00000000000000000E', '2027-01-04', 10);
insert into gamification.goals (user_id, daily_xp) values ('01J7GM0S00000000000000000E', 70);

-- `updated_at` tells which islands the rebuild writes.
alter table gamification.islands disable trigger islands_updated_at;
update gamification.islands set updated_at = '2027-01-10T00:00:00Z';
alter table gamification.islands enable trigger islands_updated_at;

select lives_ok($$select gamification.rebuild_islands()$$, 'the rebuild runs');
-- The biomes are what biomeOf gives for this student and week (packages/modules/src/gamification/domain/island.ts).
select is(pg_temp.islands('01J7GM0S00000000000000000A'), '2026-12-28 crystal 30/40, 2027-01-04 mountain 3/40',
  'rows without an island get one for each week with XP, with the goal 40');
select is(
  (select xp_per_level::integer from gamification.islands where user_id = '01J7GM0S00000000000000000E'), 70, 'or with the goal of the student');
select is(pg_temp.islands('01J7GM0S00000000000000000B'), '2027-01-04 autumn 60/20', 'an island that was right is not counted twice');
select is((select reviewed_at from gamification.islands where user_id = '01J7GM0S00000000000000000B'), '2027-01-11T08:00:00Z'::timestamptz, 'and stays reviewed');
select is(pg_temp.islands('01J7GM0S00000000000000000C'), '2027-01-04 winter 80/70', 'a half island gets its missing XP and keeps its goal and biome');
select is(pg_temp.islands('01J7GM0S00000000000000000D'), '2027-01-04 winter 280/40', 'no island gets less XP');
select is((select count(*)::integer from gamification.islands where updated_at = '2027-01-10T00:00:00Z'), 2, 'islands that need nothing are not written');

create temp table once as select user_id, week_start, biome, xp, xp_per_level, reviewed_at from gamification.islands;
select gamification.rebuild_islands();
select set_eq('select user_id, week_start, biome, xp, xp_per_level, reviewed_at from gamification.islands', 'select * from once', 'a second run changes nothing');

-- The lock is held until the transaction ends, so an award that arrives in between waits and is then added to the new XP.
select ok(
  exists (select 1 from pg_locks where relation = 'gamification.ledger'::regclass and mode = 'ShareRowExclusiveLock' and pid = pg_backend_pid() and granted),
  'the rebuild locks the ledger for writers');

select * from finish();
rollback;
