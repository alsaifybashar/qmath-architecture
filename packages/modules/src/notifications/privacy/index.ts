import type { PrivacyParticipant, Sql } from '@qmath/events';
import { eraseIdempotencyKeys } from '../../idempotency.js';

const count = async (tx: Sql, sql: string, userId: string) =>
  (await tx.query<{ n: number }>(`with gone as (${sql} returning 1) select count(*)::int as n from gone`, [userId])).rows[0]?.n ?? 0;

/**
 * Notifications' GDPR participation (events.md §6, ADR-0019): the inbox, the preferences, erasure events, idempotency
 * keys, and email jobs still queued, dead-lettered or archived for the user (they may hold a reminder title). Suppressions hold only address
 * hashes with no user link and outlive erasure (README §11.4). Runs as the system actor in the consumer transaction;
 * `erase` leaves the outbox and the tombstone to the `user.deleted` handler (`eraseEventTraces`).
 */
export const notificationsPrivacy: PrivacyParticipant = {
  module: 'notifications',

  async export(tx, userId) {
    const q = async (sql: string) => (await tx.query(sql, [userId])).rows;
    return {
      module: 'notifications',
      inbox: await q(
        `select notification_id, kind, title, body, link, read_at, created_at, expires_at from notifications.inbox
          where user_id = $1 order by created_at, notification_id`,
      ),
      preferences:
        (await q(
          `select reminders, digest, achievements, exam_results, billing, product, marketing_consent, marketing_consent_at, updated_at
             from notifications.preferences where user_id = $1`,
        ))[0] ?? null,
    };
  },

  /** Idempotent: a repeat deletes nothing and reports zeros. */
  async erase(tx, userId) {
    return {
      deletedCounts: {
        inbox: await count(tx, 'delete from notifications.inbox where user_id = $1', userId),
        preferences: await count(tx, 'delete from notifications.preferences where user_id = $1', userId),
        erasure_events: await count(tx, 'delete from notifications.erasure_events where user_id = $1', userId),
        idempotency_keys: await eraseIdempotencyKeys(tx, 'notifications', userId),
        email_jobs:
          (await count(tx, "delete from pgmq.q_notifications_email where message ->> 'userId' = $1", userId)) +
          (await count(tx, "delete from pgmq.q_notifications_email_dlq where message ->> 'userId' = $1", userId)) +
          (await count(tx, "delete from pgmq.a_notifications_email where message ->> 'userId' = $1", userId)),
      },
    };
  },
};
