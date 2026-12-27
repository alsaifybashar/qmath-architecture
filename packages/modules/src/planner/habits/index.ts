import { buildEnvelope, writeOutbox } from '@qmath/events';
import type { EnvelopeContext, Sql } from '@qmath/events';
import { ulid } from '@qmath/server';
import type { ModuleDb } from '../../db.js';
import { currentStreak, stockholmDate } from '../domain/planner.js';
import { notErasing } from '../reminders/index.js';

/** Local hour of `streak-at-risk` (README §7: 19:00 Europe/Stockholm). */
const AT_RISK_HOUR = 19;

export interface Activity {
  userId: string;
  tenantId: string;
  /** When the student studied (`lesson.completed.completedAt`, or the event time for `exercise.attempted`). */
  at: string;
}

/**
 * Records a study day for `lesson.completed` and `exercise.attempted` (README §5.7), in the consumer transaction. The
 * day is the student's Stockholm date. Delivery is unordered, so the streak is recomputed from the habit days rather
 * than incremented (a run goes on over one missed day and counts only the study days, ADR-0059): a late event for an earlier day still joins the right run. The streak row is locked first, so two
 * events for one student never race. Emits `study.streak.updated` when the streak changed; a second event for the same
 * day changes nothing and emits nothing.
 */
export async function recordActivity(tx: Sql, activity: Activity, ctx: EnvelopeContext, nowMs = Date.now()): Promise<boolean> {
  const { userId, tenantId } = activity;
  const day = stockholmDate(Date.parse(activity.at));
  await tx.query('insert into planner.streaks (user_id, tenant_id) values ($1, $2) on conflict (user_id) do nothing', [userId, tenantId]);
  const { rows: before } = await tx.query<Streak>(`select ${STREAK} from planner.streaks where user_id = $1 for update`, [userId]);
  const added = await tx.query('insert into planner.habit_days (user_id, tenant_id, day) values ($1, $2, $3) on conflict do nothing returning 1', [
    userId,
    tenantId,
    day,
  ]);
  if (added.rows.length === 0) return false;

  const { rows } = await tx.query<Streak>(
    `with d as (
       select day, coalesce(day - lag(day) over (order by day), 0) > 2 as starts from planner.habit_days where user_id = $1
     ), r as (
       select day, count(*) filter (where starts) over (order by day) as run from d
     ), runs as (select max(day) as last_day, count(*)::int as days from r group by run)
     update planner.streaks s
        set current_days = latest.days,
            longest_days = greatest(s.longest_days, (select max(days) from runs)),
            last_active_day = latest.last_day
       from (select last_day, days from runs order by last_day desc limit 1) latest
      where s.user_id = $1
     returning ${STREAK}`,
    [userId],
  );
  const after = rows[0];
  const prev = before[0];
  if (!after || (prev && prev.current_days === after.current_days && prev.longest_days === after.longest_days && prev.last_active_day === after.last_active_day)) {
    return false;
  }
  await writeOutbox(
    tx,
    'planner',
    buildEnvelope(
      'planner',
      'study.streak.updated',
      // A late event can extend a run that already ended: report the live streak, as GET /v1/habits does.
      { userId, currentDays: currentStreak(after, stockholmDate(nowMs)), longestDays: after.longest_days, date: after.last_active_day ?? day },
      ctx,
    ),
  );
  return true;
}

interface Streak {
  current_days: number;
  longest_days: number;
  last_active_day: string | null;
}
const STREAK = `current_days, longest_days, to_char(last_active_day, 'YYYY-MM-DD') as last_active_day`;

/**
 * `streak-at-risk` (README §7): scheduled hourly in UTC, acts only in the 19:00 Europe/Stockholm hour. Emits
 * `study.streak.at-risk` for each student whose streak ends today without study: last active the day before yesterday.
 * A student with an open erasure request gets none, as for reminders.
 */
export async function runStreakAtRisk(db: ModuleDb, nowMs = Date.now()): Promise<{ emitted: number }> {
  const hour = Number(new Date(nowMs).toLocaleString('en-GB', { timeZone: 'Europe/Stockholm', hour: '2-digit', hourCycle: 'h23' }));
  if (hour !== AT_RISK_HOUR) return { emitted: 0 };
  const today = stockholmDate(nowMs);
  return db.run({ kind: 'system' }, async (tx) => {
    const { rows } = await tx.query<{ user_id: string; current_days: number }>(
      `select s.user_id, s.current_days from planner.streaks s
        where s.last_active_day = $1::date - 2 and s.current_days > 0
          and ${notErasing('s.user_id')}`,
      [today],
    );
    const correlationId = ulid(nowMs);
    for (const r of rows) {
      await writeOutbox(tx, 'planner', buildEnvelope('planner', 'study.streak.at-risk', { userId: r.user_id, currentDays: r.current_days }, { correlationId }));
    }
    return { emitted: rows.length };
  });
}
