import type { PrivacyParticipant, Sql } from '@qmath/events';
import { eraseIdempotencyKeys } from '../../idempotency.js';

const count = async (tx: Sql, sql: string, userId: string) =>
  (await tx.query<{ n: number }>(`with gone as (${sql} returning 1) select count(*)::int as n from gone`, [userId])).rows[0]?.n ?? 0;

/**
 * Notifications' GDPR participation (events.md §6): the inbox and the preferences. Suppressions hold only address
 * hashes with no user link and outlive erasure (README §11.4).
 */
export const notificationsPrivacy: PrivacyParticipant = {
  module: 'notifications',

  async export(tx, userId) {
    const inbox = await tx.query(
      `select notification_id, kind, title, body, link, read_at, created_at from notifications.inbox
        where user_id = $1 order by created_at`,
      [userId],
    );
    const preferences = await tx.query(
      `select reminders, digest, achievements, exam_results, billing, product, marketing_consent, updated_at
         from notifications.preferences where user_id = $1`,
      [userId],
    );
    return { module: 'notifications', inbox: inbox.rows, preferences: preferences.rows[0] ?? null };
  },

  async erase(tx, userId) {
    return {
      deletedCounts: {
        inbox: await count(tx, 'delete from notifications.inbox where user_id = $1', userId),
        preferences: await count(tx, 'delete from notifications.preferences where user_id = $1', userId),
        idempotency_keys: await eraseIdempotencyKeys(tx, 'notifications', userId),
      },
    };
  },
};
