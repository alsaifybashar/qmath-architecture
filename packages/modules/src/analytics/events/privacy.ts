import type { PrivacyParticipant, Sql } from '@qmath/events';
import { eraseIdempotencyKeys } from '../../idempotency.js';

const PSEUDO = 'select pseudo_id from analytics.pseudonyms where user_id = $1';
const BY_PSEUDO = ['events_raw', 'daily_activity', 'ux_funnel', 'tutor_topics'] as const;

const count = async (tx: Sql, sql: string, userId: string) =>
  (await tx.query<{ n: number }>(`with gone as (${sql} returning 1) select count(*)::int as n from gone`, [userId])).rows[0]?.n ?? 0;

/**
 * Analytics' GDPR participation (events.md §6, README §11.4): the consent copy, the pseudonym mapping and every row
 * under the pseudonym. Rows go first, then the mapping, so no row is left unlinked but still present. Anonymous
 * aggregates (k >= 10) are not personal data and stay. The `user.deleted` handler writes the tombstone.
 */
export const analyticsPrivacy: PrivacyParticipant = {
  module: 'analytics',

  async export(tx, userId) {
    const q = async (sql: string) => (await tx.query(sql, [userId])).rows;
    return {
      module: 'analytics',
      pseudoId: (await q(PSEUDO))[0]?.['pseudo_id'] ?? null,
      consent: (await q('select analytics, device_signals, policy_version, source_event_at from analytics.consent where user_id = $1'))[0] ?? null,
      events: await q(
        `select category, name, session_id, course_id, lesson_id, props, device, occurred_at from analytics.events_raw
          where pseudo_id in (${PSEUDO}) order by occurred_at, event_id`,
      ),
      dailyActivity: await q(
        `select day, lessons_completed, exercises_attempted, exams_graded, tutor_questions, active_seconds
           from analytics.daily_activity where pseudo_id in (${PSEUDO}) order by day`,
      ),
      uxFunnel: await q(`select day, funnel, step, reached from analytics.ux_funnel where pseudo_id in (${PSEUDO}) order by day, funnel, step`),
      tutorTopics: await q(`select day, topic_id, questions from analytics.tutor_topics where pseudo_id in (${PSEUDO}) order by day, topic_id`),
    };
  },

  async erase(tx, userId) {
    const deletedCounts: Record<string, number> = {};
    for (const table of BY_PSEUDO) {
      deletedCounts[table] = await count(tx, `delete from analytics.${table} where pseudo_id in (${PSEUDO})`, userId);
    }
    deletedCounts['pseudonyms'] = await count(tx, 'delete from analytics.pseudonyms where user_id = $1', userId);
    deletedCounts['consent'] = await count(tx, 'delete from analytics.consent where user_id = $1', userId);
    deletedCounts['idempotency_keys'] = await eraseIdempotencyKeys(tx, 'analytics', userId);
    return { deletedCounts };
  },
};
