import type { PrivacyParticipant, Sql } from '@qmath/events';
import { eraseIdempotencyKeys } from '../../idempotency.js';

const count = async (tx: Sql, sql: string, userId: string) =>
  (await tx.query<{ n: number }>(`with gone as (${sql} returning 1) select count(*)::int as n from gone`, [userId])).rows[0]?.n ?? 0;

/**
 * Tutor's GDPR participation (events.md §6): conversations and the scrubbed Q&A, usage counters, spend reservations,
 * exam locks and the tier copy. `erase` does not touch the outbox or the tombstone: the `user.deleted` handler does.
 */
export const tutorPrivacy: PrivacyParticipant = {
  module: 'tutor',

  async export(tx, userId) {
    const q = async (sql: string) => (await tx.query(sql, [userId])).rows;
    return {
      module: 'tutor',
      conversations: await q(
        `select conversation_id, context_type, context_id, locale, created_at from tutor.conversations
          where user_id = $1 order by conversation_id`,
      ),
      messages: await q(
        `select message_id, conversation_id, role, text_scrubbed, route, created_at from tutor.messages
          where user_id = $1 order by created_at, message_id`,
      ),
      usage: await q(
        `select period, period_start, questions, deep, graded, spend_micros from tutor.usage_counters
          where user_id = $1 order by period, period_start`,
      ),
      tier: (await q('select tier, suspended, source_event_at from tutor.tier_projection where user_id = $1'))[0] ?? null,
    };
  },

  async erase(tx, userId) {
    // An open reservation holds pool headroom; release it before its row goes, or the pool never gets it back.
    await tx.query(`select tutor.release_spend(reservation_id) from tutor.reservations where user_id = $1 and status = 'reserved'`, [
      userId,
    ]);
    const messages = await count(tx, 'delete from tutor.messages where user_id = $1', userId);
    return {
      deletedCounts: {
        messages,
        conversations: await count(tx, 'delete from tutor.conversations where user_id = $1', userId),
        usage_counters: await count(tx, 'delete from tutor.usage_counters where user_id = $1', userId),
        reservations: await count(tx, 'delete from tutor.reservations where user_id = $1', userId),
        exam_locks: await count(tx, 'delete from tutor.exam_locks where user_id = $1', userId),
        tier_projection: await count(tx, 'delete from tutor.tier_projection where user_id = $1', userId),
        idempotency_keys: await eraseIdempotencyKeys(tx, 'tutor', userId),
      },
    };
  },
};
