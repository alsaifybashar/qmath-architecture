import { ulid } from '@qmath/server';
import type { Notify } from '../events/handlers.js';
import { isNotifiedType, render } from './templates.js';
import type { NotifiedType } from './templates.js';

export const EMAIL_QUEUE = 'notifications_email';

/** One email job on `notifications_email`. IDs and the event data only; the address is resolved at send time. */
export interface EmailJob {
  /** Idempotency key for the email provider: the same key never sends twice. */
  key: string;
  userId: string | null;
  kind: string | null;
  detailType: NotifiedType;
  occurredAt: string;
  data: unknown;
}

/**
 * The dispatcher's `Notify` (README §5.8). In the consumer transaction it writes the inbox row and queues the email
 * job, so both commit with the processed mark. A notification whose dedupe key already has an inbox row (a regraded
 * exam, a second nudge the same day) does nothing.
 */
export function createDispatcher(options: { now?: () => number } = {}): Notify {
  const now = options.now ?? Date.now;
  return async (tx, n) => {
    if (!isNotifiedType(n.detailType)) throw new Error(`no template for ${n.detailType}`);
    const { meta, data } = n.event;
    const message = render(n.detailType, data, meta);
    const key = message.dedupeKey ?? meta.eventId;

    if (message.inbox !== null && n.userId !== null) {
      const { rows } = await tx.query(
        `insert into notifications.inbox (notification_id, user_id, tenant_id, kind, title, body, link, dedupe_key)
         values ($1, $2, $3, $4, $5, $6, $7, $8)
         on conflict (user_id, dedupe_key) where dedupe_key is not null do nothing returning 1`,
        [ulid(now()), n.userId, meta.tenantId, message.inbox, message.title, message.body, message.link ?? null, key],
      );
      if (rows.length === 0) return;
    }
    if (message.email) {
      const job: EmailJob = { key, userId: n.userId, kind: n.kind, detailType: n.detailType, occurredAt: meta.occurredAt, data };
      await tx.query('select pgmq.send($1, $2::jsonb)', [EMAIL_QUEUE, JSON.stringify(job)]);
    }
  };
}
