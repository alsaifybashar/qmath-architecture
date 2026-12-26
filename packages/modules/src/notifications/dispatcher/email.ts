import { createHash } from 'node:crypto';
import type { Sql } from '@qmath/events';
import type { SharedSecrets } from '@qmath/server';
import { z } from 'zod';
import type { ModuleDb } from '../../db.js';
import type { NotificationKind } from '../events/handlers.js';
import { EMAIL_QUEUE } from './dispatcher.js';
import { isStaleErasureMail } from './erasure.js';
import { EmailUnavailableError } from './resend.js';
import type { SendEmail } from './resend.js';
import { isNotifiedType, render } from './templates.js';
import type { Locale, NotifiedType } from './templates.js';
import { unsubscribeToken } from './unsubscribe.js';

const BATCH = 10;
const VISIBILITY_SEC = 60;
const MAX_READS = 5;

/** Where a student's email goes. Null when the student no longer exists: the job is dropped. */
export type Recipient = { email: string; locale: Locale } | null;

export interface EmailSenderDeps {
  db: ModuleDb;
  send: SendEmail;
  /** Resolves a student's address and locale at send time. Throws when it cannot answer; the job is retried. */
  recipient: (userId: string) => Promise<Recipient>;
  /** The on-call address for ops email (`ai.spend.threshold.crossed`). Unset: ops jobs are dropped. */
  opsAddress?: string | undefined;
  /** `https://app.qmath.<tld>`, for the unsubscribe URL. */
  appBaseUrl: string;
  unsubscribeSecret: () => SharedSecrets;
  now?: () => number;
  /** One entry per job: IDs and outcomes only, never the address. */
  log?: (entry: { queue: string; msgId: string; outcome: EmailOutcome; detailType?: string; errorName?: string }) => void;
}

export type EmailOutcome = 'sent' | 'skipped' | 'dead-lettered' | 'failed';

const jobSchema = z.object({
  key: z.string().min(1).max(256),
  userId: z.string().regex(/^[0-9A-HJKMNP-TV-Z]{26}$/).nullable(),
  kind: z.enum(['reminders', 'digest', 'achievements', 'examResults', 'billing', 'product']).nullable(),
  detailType: z.custom<NotifiedType>((v) => typeof v === 'string' && isNotifiedType(v)),
  occurredAt: z.string(),
  data: z.unknown(),
});

const PREF: Record<NotificationKind, string> = {
  reminders: 'reminders',
  digest: 'digest',
  achievements: 'achievements',
  examResults: 'exam_results',
  billing: 'billing',
  product: 'product and marketing_consent',
};

/** SHA-256 of the normalised address, as in notifications.suppressions. */
export const addressHash = (email: string): Buffer => createHash('sha256').update(email.trim().toLowerCase(), 'utf8').digest();

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * Sends one batch from `notifications_email`. Each job is checked at send time against later erasure events, tombstones,
 * the student's preference for its kind and the suppression list, then sent with the job key as idempotency key and deleted. A failed
 * send leaves the job for a retry after the visibility timeout; after 5 reads `read_events` moves it to
 * `notifications_email_dlq` for re-drive. After the first unavailable error no job in the batch reaches the provider,
 * but jobs that need no send (tombstoned, opted out, suppressed) are still dropped instead of waiting behind it.
 */
export async function sendEmailBatch(
  deps: EmailSenderDeps,
  /** Epoch ms after which no send starts: the caller's route budget minus one send timeout and 1 s (ADR-0032). */
  stopAt = Infinity,
): Promise<Record<EmailOutcome, number> & { read: number }> {
  const now = deps.now ?? Date.now;
  const result = { read: 0, sent: 0, skipped: 0, 'dead-lettered': 0, failed: 0 };
  const { rows } = await deps.db.run({ kind: 'system' }, (tx) =>
    tx.query<{ msg_id: string | number; message: unknown }>('select msg_id, message from notifications.read_events($1, $2, $3, $4)', [
      BATCH,
      VISIBILITY_SEC,
      MAX_READS,
      EMAIL_QUEUE,
    ]),
  );
  result.read = rows.length;
  let down = false;
  for (const msg of rows) {
    // Unstarted jobs become visible again after the visibility timeout.
    if (now() >= stopAt) break;
    const msgId = String(msg.msg_id);
    const parsed = jobSchema.safeParse(msg.message);
    let outcome: EmailOutcome;
    let errorName: string | undefined;
    try {
      outcome = parsed.success
        ? await deps.db.run({ kind: 'system' }, (tx) => deliver(tx, down ? { ...deps, send: unavailable } : deps, msgId, parsed.data))
        : await deps.db.run({ kind: 'system' }, (tx) => deadLetter(tx, msgId, msg.message));
    } catch (error) {
      outcome = 'failed';
      errorName = error instanceof Error ? error.name : 'Error';
    }
    result[outcome] += 1;
    deps.log?.({ queue: EMAIL_QUEUE, msgId, outcome, ...(parsed.success ? { detailType: parsed.data.detailType } : {}), ...(errorName ? { errorName } : {}) });
    if (errorName === 'EmailUnavailableError') down = true;
  }
  return result;
}

const unavailable: SendEmail = () => Promise.reject(new EmailUnavailableError('provider down earlier in this batch'));

async function deliver(tx: Sql, deps: EmailSenderDeps, msgId: string, job: z.infer<typeof jobSchema>): Promise<EmailOutcome> {
  const done = async (outcome: EmailOutcome) => {
    await tx.query('select pgmq.delete($1, $2::bigint)', [EMAIL_QUEUE, msgId]);
    return outcome;
  };
  let to: Recipient;
  if (job.userId === null) {
    to = deps.opsAddress ? { email: deps.opsAddress, locale: 'en' } : null;
  } else {
    if (await isStaleErasureMail(tx, job.userId, job)) return done('skipped');
    if ((await tx.query('select 1 from notifications.tombstones where user_id = $1', [job.userId])).rows.length > 0) return done('skipped');
    if (job.kind !== null) {
      const { rows } = await tx.query<{ allowed: boolean }>(`select (${PREF[job.kind]}) as allowed from notifications.preferences where user_id = $1`, [job.userId]);
      // No row means the defaults: every kind on except product, which also needs marketing consent.
      if (!(rows[0]?.allowed ?? job.kind !== 'product')) return done('skipped');
    }
    to = await deps.recipient(job.userId);
  }
  if (to === null) return done('skipped');
  if ((await tx.query('select 1 from notifications.suppressions where address_sha256 = $1', [addressHash(to.email)])).rows.length > 0) {
    return done('skipped');
  }

  const message = render(job.detailType, job.data, { occurredAt: job.occurredAt });
  const subject = message.title[to.locale];
  const body = message.body[to.locale];
  const footer =
    to.locale === 'sv' ? 'Du kan ändra vilka mejl du får under Inställningar i Formla.' : 'You can change which emails you get under Settings in Formla.';
  const headers: Record<string, string> = {};
  const secret = deps.unsubscribeSecret().current;
  if (job.userId !== null && job.kind !== null && secret !== '') {
    const url = `${deps.appBaseUrl.replace(/\/$/, '')}/api/notifications/v1/unsubscribe?token=${unsubscribeToken(secret, job.userId, job.kind)}`;
    headers['List-Unsubscribe'] = `<${url}>`;
    headers['List-Unsubscribe-Post'] = 'List-Unsubscribe=One-Click';
  }
  await deps.send({
    to: to.email,
    subject,
    text: `${body}\n\n${footer}\n`,
    html: `<p>${escapeHtml(body)}</p><p style="color:#666;font-size:12px">${escapeHtml(footer)}</p>`,
    headers,
    idempotencyKey: job.key,
  });
  return done('sent');
}

async function deadLetter(tx: Sql, msgId: string, message: unknown): Promise<EmailOutcome> {
  await tx.query('select pgmq.send($1, $2::jsonb, $3::jsonb)', [`${EMAIL_QUEUE}_dlq`, JSON.stringify(message), JSON.stringify({ 'dlq-reason': 'invalid-job' })]);
  await tx.query('select pgmq.archive($1, $2::bigint)', [EMAIL_QUEUE, msgId]);
  return 'dead-lettered';
}
