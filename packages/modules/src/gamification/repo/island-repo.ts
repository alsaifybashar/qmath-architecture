import type { Sql } from '@qmath/events';
import type { FocusRow, IslandRow, IslandTopic, Progress } from '../domain/island.js';

const ISLAND = `to_char(i.week_start, 'YYYY-MM-DD') as week_start, i.biome, i.xp, i.xp_per_level`;
const FOCUS = 'session_id, topic_id, started_at, ends_at';
/** What students report themselves; capped per day (ADR-0059). */
const SELF_REPORTED = `('focus.session', 'planner.item.completed')`;

/** Consumer, focus routes and the daily cap take turns per student. */
export const lock = (tx: Sql, userId: string) => tx.query(`select pg_advisory_xact_lock(hashtextextended('gamification-island:' || $1, 0))`, [userId]);

export async function goal(tx: Sql, userId: string): Promise<number | undefined> {
  return (await tx.query<{ daily_xp: number }>('select daily_xp from gamification.goals where user_id = $1', [userId])).rows[0]?.daily_xp;
}

export const setGoal = (tx: Sql, userId: string, tenantId: string, dailyXp: number) =>
  tx.query(
    `insert into gamification.goals (user_id, tenant_id, daily_xp) values ($1, $2, $3)
     on conflict (user_id) do update set daily_xp = excluded.daily_xp`,
    [userId, tenantId, dailyXp],
  );

export async function island(tx: Sql, userId: string, week: string): Promise<IslandRow | undefined> {
  return (await tx.query<IslandRow>(`select ${ISLAND} from gamification.islands i where i.user_id = $1 and i.week_start = $2::date`, [userId, week])).rows[0];
}

export const grow = (tx: Sql, userId: string, week: string, biome: string, xpPerLevel: number, xp: number) =>
  tx.query(
    `insert into gamification.islands as i (user_id, week_start, biome, xp_per_level, xp) values ($1, $2::date, $3, $4, $5)
     on conflict (user_id, week_start) do update set xp = i.xp + excluded.xp`,
    [userId, week, biome, xpPerLevel, xp],
  );

export async function dayXp(tx: Sql, userId: string, day: string): Promise<{ xp: number; self_reported: number; focus_min: number }> {
  const { rows } = await tx.query<{ xp: number; self_reported: number; focus_min: number }>(
    `select coalesce(sum(points), 0)::int as xp, coalesce(sum(points) filter (where source in ${SELF_REPORTED}), 0)::int as self_reported,
            (select coalesce(sum(minutes), 0)::int from gamification.focus_sessions where user_id = $1 and earned_on = $2::date) as focus_min
       from gamification.ledger where user_id = $1 and earned_on = $2::date`,
    [userId, day],
  );
  return rows[0] ?? { xp: 0, self_reported: 0, focus_min: 0 };
}

/** XP per topic of one week, most first. An award with several topics counts for each of them. */
export async function topics(tx: Sql, userId: string, week: string): Promise<IslandTopic[]> {
  const { rows } = await tx.query<IslandTopic>(
    `select t.topic as "topicId", sum(l.points)::int as xp,
            exists (select 1 from gamification.ledger m
                     where m.user_id = $1 and m.source = 'profile.mastery.updated' and t.topic = any(m.topic_ids)) as strong
       from gamification.ledger l cross join lateral unnest(l.topic_ids) as t(topic)
      where l.user_id = $1 and l.earned_on >= $2::date and l.earned_on < $2::date + 7
      group by t.topic order by xp desc, t.topic`,
    [userId, week],
  );
  return rows;
}

const FOCUS_MIN = `(select coalesce(sum(f.minutes), 0)::int from gamification.focus_sessions f
   where f.user_id = i.user_id and f.earned_on >= i.week_start and f.earned_on < i.week_start + 7) as focus_min`;

/** Islands of weeks before `before`, newest first. */
export async function islandsBefore(tx: Sql, userId: string, before: string, limit: number): Promise<(IslandRow & { focus_min: number })[]> {
  const { rows } = await tx.query<IslandRow & { focus_min: number }>(
    `select ${ISLAND}, ${FOCUS_MIN} from gamification.islands i where i.user_id = $1 and i.week_start < $2::date order by i.week_start desc limit $3`,
    [userId, before, limit],
  );
  return rows;
}

export async function islandWithFocus(tx: Sql, userId: string, week: string): Promise<(IslandRow & { focus_min: number }) | undefined> {
  const { rows } = await tx.query<IslandRow & { focus_min: number }>(
    `select ${ISLAND}, ${FOCUS_MIN} from gamification.islands i where i.user_id = $1 and i.week_start = $2::date`,
    [userId, week],
  );
  return rows[0];
}

export async function weekBySource(tx: Sql, userId: string, week: string): Promise<{ source: string; count: number; xp: number }[]> {
  const { rows } = await tx.query<{ source: string; count: number; xp: number }>(
    `select source, count(*)::int as count, sum(points)::int as xp from gamification.ledger
      where user_id = $1 and earned_on >= $2::date and earned_on < $2::date + 7 group by source order by xp desc, source`,
    [userId, week],
  );
  return rows;
}

export async function weekToReview(tx: Sql, userId: string, currentWeek: string): Promise<string | undefined> {
  const { rows } = await tx.query<{ week: string; reviewed: boolean }>(
    `select to_char(week_start, 'YYYY-MM-DD') as week, reviewed_at is not null as reviewed from gamification.islands
      where user_id = $1 and week_start < $2::date order by week_start desc limit 1`,
    [userId, currentWeek],
  );
  return rows[0]?.reviewed === false ? rows[0].week : undefined;
}

/** False when that week has no finished island. */
export async function markReviewed(tx: Sql, userId: string, week: string, currentWeek: string, at: string): Promise<boolean> {
  const { rows } = await tx.query(
    `update gamification.islands set reviewed_at = coalesce(reviewed_at, $4)
      where user_id = $1 and week_start = $2::date and week_start < $3::date returning 1`,
    [userId, week, currentWeek, at],
  );
  return rows.length > 0;
}

export async function openFocus(tx: Sql, userId: string): Promise<FocusRow | undefined> {
  return (await tx.query<FocusRow>(`select ${FOCUS} from gamification.focus_sessions where user_id = $1 and ended_at is null`, [userId])).rows[0];
}

export async function insertFocus(
  tx: Sql,
  f: { sessionId: string; userId: string; tenantId: string; topicId: string | undefined; startedAt: string; endsAt: string },
): Promise<FocusRow> {
  const { rows } = await tx.query<FocusRow>(
    `insert into gamification.focus_sessions (session_id, user_id, tenant_id, topic_id, started_at, ends_at)
     values ($1, $2, $3, $4, $5, $6) returning ${FOCUS}`,
    [f.sessionId, f.userId, f.tenantId, f.topicId ?? null, f.startedAt, f.endsAt],
  );
  return rows[0] as FocusRow;
}

export const closeFocus = (tx: Sql, sessionId: string, endedAt: string, minutes: number, day: string) =>
  tx.query('update gamification.focus_sessions set ended_at = $2, minutes = $3, earned_on = $4::date where session_id = $1 and ended_at is null', [
    sessionId,
    endedAt,
    minutes,
    day,
  ]);

/** A settled session of the student and what it gave. */
export async function settledFocus(tx: Sql, userId: string, sessionId: string): Promise<{ minutes: number; xp: number } | undefined> {
  const { rows } = await tx.query<{ minutes: number; xp: number }>(
    `select f.minutes, coalesce((select l.points from gamification.ledger l where l.source_event_id = 'focus:' || f.session_id), 0) as xp
       from gamification.focus_sessions f where f.user_id = $1 and f.session_id = $2 and f.ended_at is not null`,
    [userId, sessionId],
  );
  return rows[0];
}

export async function progressDays(tx: Sql, userId: string, from: string): Promise<Progress['days']> {
  const { rows } = await tx.query<Progress['days'][number]>(
    `select to_char(day, 'YYYY-MM-DD') as date, sum(xp)::int as xp, sum(focus_min)::int as "focusMin"
       from (select earned_on as day, points as xp, 0 as focus_min from gamification.ledger where user_id = $1 and earned_on >= $2::date
             union all
             select earned_on, 0, minutes from gamification.focus_sessions where user_id = $1 and earned_on >= $2::date) d
      group by day having sum(xp) > 0 or sum(focus_min) > 0 order by day`,
    [userId, from],
  );
  return rows;
}

export async function progressTopics(tx: Sql, userId: string, from: string): Promise<Progress['topics']> {
  const { rows } = await tx.query<Progress['topics'][number]>(
    `select topic as "topicId", sum(xp)::int as xp, sum(focus_min)::int as "focusMin"
       from (select t.topic, l.points as xp, 0 as focus_min
               from gamification.ledger l cross join lateral unnest(l.topic_ids) as t(topic) where l.user_id = $1 and l.earned_on >= $2::date
             union all
             select topic_id, 0, minutes from gamification.focus_sessions where user_id = $1 and earned_on >= $2::date and topic_id is not null) d
      group by topic order by xp desc, topic`,
    [userId, from],
  );
  return rows;
}
