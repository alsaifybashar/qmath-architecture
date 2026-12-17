import type { PrivacyParticipant, Sql } from '@qmath/events';
import { eraseIdempotencyKeys } from '../../idempotency.js';

const count = async (tx: Sql, sql: string, userId: string) =>
  (await tx.query<{ n: number }>(`with gone as (${sql} returning 1) select count(*)::int as n from gone`, [userId])).rows[0]?.n ?? 0;

/**
 * Tutor's GDPR participation (events.md §6, ADR-0019): every tutor table that names the user. Runs as the system actor
 * inside the consumer transaction, so `userId` must come from the event, never from a request. `erase` does not touch
 * the outbox or the tombstone: the `user.deleted` handler does that through `eraseEventTraces`.
 */
export const tutorPrivacy: PrivacyParticipant = {
  module: 'tutor',

  async export(tx, userId) {
    const q = async (sql: string) => (await tx.query(sql, [userId])).rows;
    return {
      module: 'tutor',
      conversations: await q(
        `select conversation_id, context_type, context_id, lesson_id, locale, last_message_at, created_at, updated_at
           from tutor.conversations where user_id = $1 order by conversation_id`,
      ),
      messages: await q(
        `select message_id, conversation_id, role, text_scrubbed, route, model_id, prompt_version, input_tokens,
                output_tokens, cost_micros, created_at, expires_at
           from tutor.messages where user_id = $1 order by created_at, message_id`,
      ),
      usage: await q(
        `select period, period_start, questions, deep, graded, spend_micros, updated_at from tutor.usage_counters
          where user_id = $1 order by period, period_start`,
      ),
      reservations: await q(
        `select reservation_id, month, tier, amount_micros, actual_micros, status, created_at, updated_at
           from tutor.reservations where user_id = $1 order by created_at, reservation_id`,
      ),
      examLock: (await q('select attempt_id, locked_until, created_at, updated_at from tutor.exam_locks where user_id = $1'))[0] ?? null,
      tier: (await q('select tier, suspended, source_event_at from tutor.tier_projection where user_id = $1'))[0] ?? null,
      pendingAiGrading: await q(
        `select request_id, tier, attempts, parked_at, last_redriven_at, created_at from tutor.pending_ai_grading
          where user_id = $1 order by created_at, request_id`,
      ),
      idempotencyKeys: await q(
        'select scoped_key, status, result, created_at, expires_at from tutor.idempotency_keys where user_id = $1 order by created_at, scoped_key',
      ),
    };
  },

  /** Idempotent: a repeat deletes nothing and reports zeros. */
  async erase(tx, userId) {
    const messages = await count(tx, 'delete from tutor.messages where user_id = $1', userId);
    return {
      deletedCounts: {
        messages,
        conversations: await count(tx, 'delete from tutor.conversations where user_id = $1', userId),
        usage_counters: await count(tx, 'delete from tutor.usage_counters where user_id = $1', userId),
        // An open reservation is still owed to its spend pool by a Bedrock call in flight; deleting it would leak the
        // pool's reserved amount. The 5-minute sweep releases it and the nightly purge deletes it for the tombstoned
        // user (tutor.purge_retention). It holds only IDs and amounts.
        reservations: await count(tx, "delete from tutor.reservations where user_id = $1 and status <> 'reserved'", userId),
        exam_locks: await count(tx, 'delete from tutor.exam_locks where user_id = $1', userId),
        tier_projection: await count(tx, 'delete from tutor.tier_projection where user_id = $1', userId),
        pending_ai_grading: await count(tx, 'delete from tutor.pending_ai_grading where user_id = $1', userId),
        idempotency_keys: await eraseIdempotencyKeys(tx, 'tutor', userId),
      },
    };
  },
};
