import type { PrivacyParticipant, Sql } from '@qmath/events';
import { eraseIdempotencyKeys } from '../../idempotency.js';

// Forward lookup only (user -> pseudonym): pseudonyms.pseudo_id has no index, and nothing here searches by it.
const PSEUDO = 'select pseudo_id from analytics.pseudonyms where user_id = $1';
const BY_PSEUDO = ['events_raw', 'daily_activity', 'ux_funnel', 'tutor_topics'] as const;

const count = async (tx: Sql, sql: string, userId: string) =>
  (await tx.query<{ n: number }>(`with gone as (${sql} returning 1) select count(*)::int as n from gone`, [userId])).rows[0]?.n ?? 0;

/**
 * Analytics' GDPR participation (events.md §6, README §11.3–§11.5): the consent copy, the pseudonym mapping, every row
 * under the pseudonym and stored idempotent responses. Runs as the system actor in the consumer transaction, so `userId`
 * comes from the event. Anonymous k >= 10 aggregates are not personal data and stay. Retention is
 * `analytics.purge_retention` (raw 30 d, curated 24 months, tombstoned users) and `platform.purge_idempotency_keys`.
 * `erase` does not touch the outbox or the tombstone: the `user.deleted` handler does that through `eraseEventTraces`.
 */
export const analyticsPrivacy: PrivacyParticipant = {
  module: 'analytics',

  async export(tx, userId) {
    const q = async (sql: string) => (await tx.query(sql, [userId])).rows;
    return {
      module: 'analytics',
      pseudoId: (await q(PSEUDO))[0]?.['pseudo_id'] ?? null,
      consent:
        (await q('select analytics, device_signals, policy_version, source_event_at, created_at, updated_at from analytics.consent where user_id = $1'))[0] ??
        null,
      events: await q(
        `select category, name, session_id, course_id, lesson_id, props, device, occurred_at, created_at from analytics.events_raw
          where pseudo_id in (${PSEUDO}) order by occurred_at, event_id`,
      ),
      dailyActivity: await q(
        `select day, lessons_completed, exercises_attempted, exams_graded, tutor_questions, active_seconds
           from analytics.daily_activity where pseudo_id in (${PSEUDO}) order by day`,
      ),
      uxFunnel: await q(`select day, funnel, step, reached from analytics.ux_funnel where pseudo_id in (${PSEUDO}) order by day, funnel, step`),
      tutorTopics: await q(`select day, topic_id, questions from analytics.tutor_topics where pseudo_id in (${PSEUDO}) order by day, topic_id`),
      idempotencyKeys: await q(
        'select scoped_key, status, result, created_at, expires_at from analytics.idempotency_keys where user_id = $1 order by created_at, scoped_key',
      ),
    };
  },

  /** Rows under the pseudonym first, then the mapping, so no row outlives its link. Idempotent: a repeat reports zeros. */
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
