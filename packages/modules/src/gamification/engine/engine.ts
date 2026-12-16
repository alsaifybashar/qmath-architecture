import type { Sql } from '@qmath/events';
import { ulid } from '@qmath/server';
import { ACHIEVEMENTS } from '../domain/city.js';
import type { CityEngine, CityOutcome, StudyEvent } from '../events/handlers.js';
import * as repo from '../repo/gamification-repo.js';
import { CATEGORY, POINTS, award, levelFor } from './rules.js';
import type { ProgressStep } from './rules.js';

const TARGET = new Map(ACHIEVEMENTS.map((a) => [a.achievementId, a.target]));

/** Inserts the ledger row; false when `id` is already credited, so the caller must change nothing. */
async function credit(tx: Sql, userId: string, id: string, source: string, points: number, now: number): Promise<boolean> {
  const { rows } = await tx.query(
    `insert into gamification.ledger (entry_id, user_id, source_event_id, source, points) values ($1, $2, $3, $4, $5)
     on conflict (source_event_id) do nothing returning 1`,
    [ulid(now), userId, id, source, points],
  );
  return rows.length > 0;
}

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
 * achievements, pays a bonus for each unlock, and grows the city (one resident and one build point per point). Any error
 * propagates, so the whole message rolls back and is retried.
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

      let points = 0;
      if (earned.key) {
        if (!(await credit(tx, userId, earned.key.id, earned.key.source, earned.key.points, at))) return outcome;
        points += earned.key.points;
      }
      for (const step of earned.progress) {
        if (!(await advance(tx, userId, step, unlockedAt))) continue;
        const { achievementId } = step;
        if (await credit(tx, userId, `achievement:${userId}:${achievementId}`, 'achievement.unlocked', POINTS.achievement, at)) {
          points += POINTS.achievement;
        }
        outcome.unlocked.push({ userId, achievementId, category: CATEGORY[achievementId] ?? 'GENERAL', unlockedAt, pointsAwarded: POINTS.achievement });
      }
      if (points === 0) return outcome;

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
      if (level > city.level) outcome.levelChanged = { userId, previousLevel: city.level, level };
      return outcome;
    },
  };
}
