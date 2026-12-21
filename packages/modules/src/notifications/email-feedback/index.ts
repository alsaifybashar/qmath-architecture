import type { Sql } from '@qmath/events';
import { ulid } from '@qmath/server';
import { z } from 'zod';
import type { ModuleDb } from '../../db.js';

export const FEEDBACK_QUEUE = 'notifications_feedback';
const BATCH = 10;
const VISIBILITY_SEC = 60;
const MAX_READS = 5;

/**
 * A Resend bounce or complaint, as the webhook route (NTF-04a) enqueues it on `notifications_feedback` (events.md §3):
 * the provider event ID and the SHA-256 of the normalised address, never the address.
 */
export const feedbackSchema = z.strictObject({
  resendEventId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
  addressSha256: z.string().regex(/^[0-9a-f]{64}$/),
  reason: z.enum(['bounce', 'complaint']),
});
export type Feedback = z.infer<typeof feedbackSchema>;

export type FeedbackOutcome = 'suppressed' | 'duplicate' | 'dead-lettered' | 'failed';

export interface FeedbackDeps {
  db: ModuleDb;
  now?: () => number;
  /** One entry per message: provider event IDs and outcomes only. */
  log?: (entry: { queue: string; msgId: string; outcome: FeedbackOutcome; resendEventId?: string; errorName?: string }) => void;
}

/**
 * Drains one batch of `notifications_feedback` into `notifications.suppressions` (README §5.8). The address hash is
 * unique, so a redelivered or repeated event suppresses the address once. Each message runs in its own transaction
 * with its delete; a failure leaves it for a retry, and after 5 reads `read_events` moves it to the dead-letter queue.
 * The email sender checks the suppression list before every send.
 */
export async function processFeedbackBatch(deps: FeedbackDeps, stopAt = Infinity): Promise<Record<FeedbackOutcome, number> & { read: number }> {
  const now = deps.now ?? Date.now;
  const result = { read: 0, suppressed: 0, duplicate: 0, 'dead-lettered': 0, failed: 0 };
  const { rows } = await deps.db.run({ kind: 'system' }, (tx) =>
    tx.query<{ msg_id: string | number; message: unknown }>('select msg_id, message from notifications.read_events($1, $2, $3, $4)', [
      BATCH,
      VISIBILITY_SEC,
      MAX_READS,
      FEEDBACK_QUEUE,
    ]),
  );
  result.read = rows.length;
  for (const msg of rows) {
    if (now() >= stopAt) break;
    const msgId = String(msg.msg_id);
    const parsed = feedbackSchema.safeParse(msg.message);
    let outcome: FeedbackOutcome;
    let errorName: string | undefined;
    try {
      outcome = await deps.db.run({ kind: 'system' }, (tx) =>
        parsed.success ? suppress(tx, msgId, parsed.data, now()) : deadLetter(tx, msgId, msg.message),
      );
    } catch (error) {
      outcome = 'failed';
      errorName = error instanceof Error ? error.name : 'Error';
    }
    result[outcome] += 1;
    deps.log?.({
      queue: FEEDBACK_QUEUE,
      msgId,
      outcome,
      ...(parsed.success ? { resendEventId: parsed.data.resendEventId } : {}),
      ...(errorName ? { errorName } : {}),
    });
  }
  return result;
}

async function suppress(tx: Sql, msgId: string, f: Feedback, nowMs: number): Promise<FeedbackOutcome> {
  const { rows } = await tx.query(
    `insert into notifications.suppressions (suppression_id, address_sha256, reason) values ($1, decode($2, 'hex'), $3)
     on conflict (address_sha256) do nothing returning 1`,
    [ulid(nowMs), f.addressSha256, f.reason],
  );
  await tx.query('select pgmq.delete($1, $2::bigint)', [FEEDBACK_QUEUE, msgId]);
  return rows.length > 0 ? 'suppressed' : 'duplicate';
}

async function deadLetter(tx: Sql, msgId: string, message: unknown): Promise<FeedbackOutcome> {
  await tx.query('select pgmq.send($1, $2::jsonb, $3::jsonb)', [`${FEEDBACK_QUEUE}_dlq`, JSON.stringify(message), JSON.stringify({ 'dlq-reason': 'invalid-feedback' })]);
  await tx.query('select pgmq.delete($1, $2::bigint)', [FEEDBACK_QUEUE, msgId]);
  return 'dead-lettered';
}

export { createResendWebhook, verifySvixSignature, type ResendWebhookDeps } from './webhook.js';
