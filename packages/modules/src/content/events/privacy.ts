import { eraseIdempotencyKeys } from '../../idempotency.js';
import type { PrivacyParticipant } from '@qmath/events';
import { lockNotes } from '../repo/notes-repo.js';

/**
 * Content's GDPR participation (events.md §6): the user's lesson progress, notes and bookmarks, entitlement copy and
 * stored idempotent responses. Content tables hold no other personal data. `erase` does not touch the outbox or the tombstone: the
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
    const notes = await tx.query(
      `select n.lesson_id, i.course_id, n.note, n.bookmarked, n.created_at, n.updated_at
         from content.lesson_notes n join content.items i on i.id = n.lesson_id where n.user_id = $1 order by n.lesson_id`,
      [userId],
    );
    const entitlement = await tx.query(
      'select tier, status, current_period_end, updated_at from content.entitlements where user_id = $1',
      [userId],
    );
    return { module: 'content', progress: progress.rows, notes: notes.rows, entitlement: entitlement.rows[0] ?? null };
  },

  async erase(tx, userId) {
    // First, and in the transaction that writes the tombstone: a note that is being saved is waited for, a later one refused.
    await lockNotes(tx, userId);
    const notes = await tx.query<{ n: number }>(
      'with gone as (delete from content.lesson_notes where user_id = $1 returning 1) select count(*)::int as n from gone',
      [userId],
    );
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
        lesson_notes: notes.rows[0]?.n ?? 0,
        entitlements: entitlements.rows[0]?.n ?? 0,
        idempotency_keys: idempotencyKeys,
      },
    };
  },
};
