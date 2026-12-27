import type { Sql } from '@qmath/events';
import { ACHIEVEMENTS } from '../domain/city.js';
import { stockholmDate } from '../domain/island.js';
import type { CityEngine, CityOutcome, StudyEvent } from '../events/handlers.js';
import * as repo from '../repo/gamification-repo.js';
import { lock } from '../repo/island-repo.js';
import { growIsland, pay } from './ledger.js';
import { CATEGORY, POINTS, award, levelFor } from './rules.js';
import type { ProgressStep } from './rules.js';

const TARGET = new Map(ACHIEVEMENTS.map((a) => [a.achievementId, a.target]));

/** Advances one achievement; true when this step unlocked it. */
async function advance(tx: Sql, userId: string, step: ProgressStep, unlockedAt: string): Promise<boolean> {
  const merge = step.mode === 'add' ? 'a.progress + excluded.progress' : 'greatest(a.progress, excluded.progress)';
  await tx.query(
    `insert into gamification.achievements as a (user_id, achievement_id, progress) values ($1, $2, $3)
     on conflict (user_id, achievement_id) do update set progress = ${merge}`,
    [userId, step.achievementId, step.value],
  );
  const { rows } = await tx.query(
    `update gamification.achievements set unlocked_at = $3
      where user_id = $1 and achievement_id = $2 and unlocked_at is null and progress >= $4 returning 1`,
    [userId, step.achievementId, unlockedAt, TARGET.get(step.achievementId) ?? Number.MAX_SAFE_INTEGER],
  );
  return rows.length > 0;
}

/**
 * The city engine (README §5.9) on the consumer's transaction: credits the ledger once per credited action, advances
 * achievements, pays a bonus for each unlock, and grows the island of the week in which the study happened. Until the
 * contract step of ADR-0059 it also fills the city tables (one resident and one build point per point), of which nobody
 * is told. Any error propagates, so the whole message rolls back and is retried.
 */
export function createCityEngine(deps: { now?: () => number } = {}): CityEngine {
  const now = deps.now ?? Date.now;

  return {
    async apply(tx: Sql, event: StudyEvent): Promise<CityOutcome> {
      const outcome: CityOutcome = { unlocked: [] };
      const earned = award(event);
      if (!earned) return outcome;
      const { userId } = event.data;
      const at = now();
      const unlockedAt = new Date(at).toISOString();

      // shortcut: exam.graded has no submission time, so an exam graded days later counts for the grading day; add the time to the event if that happens often.
      const study = { userId, day: stockholmDate(Date.parse(event.meta.occurredAt)), now: at };
      await lock(tx, userId);

      let points = 0;
      let first = earned.credits.length === 0;
      for (const credit of earned.credits) {
        const paid = await pay(tx, study, credit);
        points += paid?.points ?? 0;
        first ||= paid?.first ?? false;
      }
      for (const step of first ? earned.progress : []) {
        if (!(await advance(tx, userId, step, unlockedAt))) continue;
        const { achievementId } = step;
        const bonus = await pay(tx, study, { id: `achievement:${userId}:${achievementId}`, source: 'achievement.unlocked', points: POINTS.achievement });
        points += bonus?.points ?? 0;
        outcome.unlocked.push({ userId, achievementId, category: CATEGORY[achievementId] ?? 'GENERAL', unlockedAt, pointsAwarded: POINTS.achievement });
      }
      if (points === 0) return outcome;
      const levelChanged = await growIsland(tx, study, points);
      if (levelChanged) outcome.levelChanged = levelChanged;

      // Study events may arrive before `user.created`; the city is seeded here then.
      await tx.query('insert into gamification.cities (user_id) values ($1) on conflict (user_id) do nothing', [userId]);
      const city = await repo.city(tx, userId, true);
      if (!city) throw new Error('gamification city vanished inside the transaction');
      const level = Math.max(city.level, levelFor(city.population + points));
      await tx.query(
        `update gamification.cities set population = population + $2, build_points = build_points + $2, level = $3, version = version + 1
          where user_id = $1`,
        [userId, points, level],
      );
      return outcome;
    },
  };
}
