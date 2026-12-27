import type { Sql } from '@qmath/events';
import { ulid } from '@qmath/server';
import { DEFAULT_GOAL, biomeOf, focusXp, selfReportedMax, stockholmDate, weekStart } from '../domain/island.js';
import type { FocusRow } from '../domain/island.js';
import * as repo from '../repo/island-repo.js';
import { POINTS } from './rules.js';
import type { Credit } from './rules.js';

/** The student whose ledger is written, the day that the XP counts for, and the clock. */
export interface Study {
  userId: string;
  day: string;
  now: number;
}

const perLevel = async (tx: Sql, { userId, day }: Study): Promise<number> =>
  (await repo.island(tx, userId, weekStart(day)))?.xp_per_level ?? (await repo.goal(tx, userId)) ?? DEFAULT_GOAL;

async function insert(tx: Sql, { userId, day, now }: Study, id: string, credit: Credit, points: number): Promise<boolean> {
  const { rows } = await tx.query(
    `insert into gamification.ledger (entry_id, user_id, source_event_id, source, points, earned_on, topic_ids)
     values ($1, $2, $3, $4, $5, $6::date, $7) on conflict (source_event_id) do nothing returning 1`,
    [ulid(now), userId, id, credit.source, points, day, credit.topics ?? []],
  );
  return rows.length > 0;
}

/**
 * Writes one award and returns its points. `first` is false for work done again in another week, which counts for no
 * achievement. Undefined when the award was already given, so the caller must change nothing. Call under `repo.lock`.
 */
export async function pay(tx: Sql, study: Study, credit: Credit): Promise<{ points: number; first: boolean } | undefined> {
  let points = credit.points;
  if (credit.selfReported) {
    const left = selfReportedMax(await perLevel(tx, study)) - (await repo.dayXp(tx, study.userId, study.day)).self_reported;
    points = Math.max(0, Math.min(points, left));
  }
  if (await insert(tx, study, credit.id, credit, points)) return { points, first: true };
  if (!credit.repeatable) return undefined;
  const { rows } = await tx.query<{ day: string }>(`select to_char(earned_on, 'YYYY-MM-DD') as day from gamification.ledger where source_event_id = $1`, [credit.id]);
  const week = weekStart(study.day);
  if (!rows[0] || weekStart(rows[0].day) === week) return undefined;
  return (await insert(tx, study, `${credit.id}:${week}`, credit, POINTS.repeat)) ? { points: POINTS.repeat, first: false } : undefined;
}

/** Adds XP to the island of the week of `study.day`, which is created with the first XP. */
export async function growIsland(tx: Sql, study: Study, points: number): Promise<void> {
  if (points === 0) return;
  const week = weekStart(study.day);
  await repo.grow(tx, study.userId, week, biomeOf(study.userId, week), await perLevel(tx, study), points);
}

/** Closes an open focus session at `now` or at its end, whichever is first, and pays for it. Call under `repo.lock`. */
export async function settleFocus(tx: Sql, userId: string, session: FocusRow, now: number): Promise<{ minutes: number; xp: number }> {
  const end = Math.min(now, session.ends_at.getTime());
  const minutes = Math.max(0, Math.floor((end - session.started_at.getTime()) / 60_000));
  const study: Study = { userId, day: stockholmDate(end), now };
  await repo.closeFocus(tx, session.session_id, new Date(Math.max(end, session.started_at.getTime())).toISOString(), minutes, study.day);
  const points = focusXp(minutes);
  if (points === 0) return { minutes, xp: 0 };
  const paid = await pay(tx, study, {
    id: `focus:${session.session_id}`,
    source: 'focus.session',
    points,
    selfReported: true,
    ...(session.topic_id === null ? {} : { topics: [session.topic_id] }),
  });
  await growIsland(tx, study, paid?.points ?? 0);
  return { minutes, xp: paid?.points ?? 0 };
}
