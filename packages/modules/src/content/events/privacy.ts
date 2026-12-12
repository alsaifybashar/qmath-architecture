import { eraseIdempotencyKeys } from '../../idempotency.js';
import type { PrivacyParticipant } from '@qmath/events';

/**
 * Content's GDPR participation (events.md §6): the user's lesson progress, entitlement copy and stored idempotent
 * responses. Content tables hold no other personal data. `erase` does not touch the outbox or the tombstone: the
 * `user.deleted` handler does that through `eraseEventTraces`.
 */
export const contentPrivacy: PrivacyParticipant = {
  module: 'content',

  async export(tx, userId) {
    const progress = await tx.query(
      `select lesson_id, course_id, status, time_spent_sec, last_section, first_completed_at, created_at, updated_at
         from content.progress where user_id = $1 order by lesson_id`,
      [userId],
    );
    const entitlement = await tx.query(
      'select tier, status, current_period_end, updated_at from content.entitlements where user_id = $1',
      [userId],
    );
    return { module: 'content', progress: progress.rows, entitlement: entitlement.rows[0] ?? null };
  },

  async erase(tx, userId) {
    const progress = await tx.query<{ n: number }>(
      'with gone as (delete from content.progress where user_id = $1 returning 1) select count(*)::int as n from gone',
      [userId],
    );
    const entitlements = await tx.query<{ n: number }>(
      'with gone as (delete from content.entitlements where user_id = $1 returning 1) select count(*)::int as n from gone',
      [userId],
    );
    const idempotencyKeys = await eraseIdempotencyKeys(tx, 'content', userId);
    return {
      deletedCounts: {
        progress: progress.rows[0]?.n ?? 0,
        entitlements: entitlements.rows[0]?.n ?? 0,
        idempotency_keys: idempotencyKeys,
      },
    };
  },
};
