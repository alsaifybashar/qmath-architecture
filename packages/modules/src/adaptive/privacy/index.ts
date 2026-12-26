import type { PrivacyParticipant, Sql } from '@qmath/events';
import { eraseIdempotencyKeys } from '../../idempotency.js';

const TABLES = ['mastery', 'exam_summaries', 'habits', 'recommendations', 'dashboard_summary', 'tier_projection', 'attempted_exercises', 'topic_reviews'] as const;

const gone = async (tx: Sql, table: string, userId: string) =>
  (await tx.query<{ n: number }>(`with gone as (delete from adaptive.${table} where user_id = $1 returning 1) select count(*)::int as n from gone`, [userId]))
    .rows[0]?.n ?? 0;

/**
 * Adaptive's GDPR participation (events.md §6, README §11.4): the learner model, attempted exercises, topic reviews, recommendations, the dashboard read
 * model, the tier copy and stored idempotent responses. `topic_items` holds no user data. Runs as the system actor in the
 * consumer transaction, so `userId` comes from the event. Retention is the account's lifetime (README §11.5);
 * `adaptive.purge_retention` is the backstop for tombstoned users and `platform.purge_idempotency_keys` expires the keys.
 * `erase` does not touch the outbox or the tombstone: the `user.deleted` handler does that through `eraseEventTraces`.
 */
export const adaptivePrivacy: PrivacyParticipant = {
  module: 'adaptive',

  async export(tx, userId) {
    const q = async (sql: string) => (await tx.query(sql, [userId])).rows;
    return {
      module: 'adaptive',
      mastery: await q(
        `select topic_id, course_id, mastery, attempts, correct, source_event_at, created_at, updated_at from adaptive.mastery
          where user_id = $1 order by topic_id`,
      ),
      examSummaries: await q(
        `select attempt_id, course_id, template_id, score, max_score, passed, final, graded_at, created_at, updated_at
           from adaptive.exam_summaries where user_id = $1 order by attempt_id`,
      ),
      habits: await q('select day, sessions, active_seconds from adaptive.habits where user_id = $1 order by day'),
      recommendations: await q(
        `select recommendation_id, item_type, item_id, reason_code, topic_id, rank, dismissed_at, snoozed_until, created_at, updated_at
           from adaptive.recommendations where user_id = $1 order by rank, recommendation_id`,
      ),
      dashboard:
        (await q('select summary, current_streak, longest_streak, streak_date, updated_at from adaptive.dashboard_summary where user_id = $1'))[0] ??
        null,
      tier: (await q('select tier, status, source_event_at from adaptive.tier_projection where user_id = $1'))[0] ?? null,
      attemptedExercises: await q(
        'select exercise_id, created_at from adaptive.attempted_exercises where user_id = $1 order by exercise_id',
      ),
      topicReviews: await q(
        'select topic_id, review_days, last_practice_at, created_at, updated_at from adaptive.topic_reviews where user_id = $1 order by topic_id',
      ),
      idempotencyKeys: await q(
        'select scoped_key, status, result, created_at, expires_at from adaptive.idempotency_keys where user_id = $1 order by created_at, scoped_key',
      ),
    };
  },

  /** Idempotent: a repeat deletes nothing and reports zeros. */
  async erase(tx, userId) {
    const deletedCounts: Record<string, number> = {};
    for (const table of TABLES) deletedCounts[table] = await gone(tx, table, userId);
    deletedCounts['idempotency_keys'] = await eraseIdempotencyKeys(tx, 'adaptive', userId);
    return { deletedCounts };
  },
};
