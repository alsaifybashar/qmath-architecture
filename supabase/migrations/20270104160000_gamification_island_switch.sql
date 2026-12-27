-- The switch from the city to the islands (ADR-0059 point 10, README §5.9). `city.level.changed` now has the level of
-- the island of this week, and a student is told only about the highest one.
update platform.subscriptions set filter = '{"data": {"level": 7}}'
where detail_type = 'city.level.changed' and queue = 'notifications_events';

-- Rows that older code wrote to the ledger have a day but no island. This sets the XP of each week to the sum of its
-- ledger rows, so it can run again, and it never lowers an island. The lock lets writers finish and makes later ones
-- wait, or the sum could miss an award that is on its way. Every writer takes the ledger before the islands.
create function gamification.rebuild_islands()
returns void
language plpgsql
set search_path = pg_catalog
as $$
begin
  lock table gamification.ledger in share row exclusive mode;
  insert into gamification.islands as i (user_id, week_start, biome, xp_per_level, xp)
  select w.user_id, w.week,
         -- As `biomeOf` in packages/modules/src/gamification/domain/island.ts.
         (array['tropical', 'winter', 'volcano', 'crystal', 'mountain', 'autumn'])[
           1 + ((w.week - date '1970-01-01') / 7 + (select sum(ascii(c)) from regexp_split_to_table(w.user_id, '') as c)) % 6],
         coalesce((select g.daily_xp from gamification.goals as g where g.user_id = w.user_id), 40), w.xp
  from (
    select user_id, earned_on - (extract(isodow from earned_on)::integer - 1) as week, sum(points)::integer as xp
    from gamification.ledger group by 1, 2 having sum(points) > 0
  ) as w
  on conflict (user_id, week_start) do update set xp = excluded.xp where i.xp < excluded.xp;
end
$$;
revoke all on function gamification.rebuild_islands() from public, anon, authenticated, service_role, qm_gamification;

select gamification.rebuild_islands();
