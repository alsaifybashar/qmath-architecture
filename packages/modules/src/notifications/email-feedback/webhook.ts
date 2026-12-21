import { createHmac, timingSafeEqual } from 'node:crypto';
import { checkMaintenance, problems, readBody } from '@qmath/server';
import type { HttpResult, MaintenanceChecker } from '@qmath/server';
import { z } from 'zod';
import type { ModuleDb } from '../../db.js';
import { addressHash } from '../dispatcher/email.js';
import { FEEDBACK_QUEUE, type Feedback } from './index.js';

/** Svix's default tolerance for `svix-timestamp`, both ways. */
const TOLERANCE_SEC = 5 * 60;
const REASON: Record<string, Feedback['reason']> = { 'email.bounced': 'bounce', 'email.complained': 'complaint' };
const EVENT_ID = /^[A-Za-z0-9_-]{1,128}$/;

const typeSchema = z.object({ type: z.string().max(100) });
const recipientsSchema = z.object({
  data: z.object({ to: z.array(z.string().min(3).max(320)).min(1).max(50), bounce: z.object({ type: z.string() }).optional() }),
});

const badSignature = () => problems.validationFailed([{ path: 'svix-signature', message: 'The webhook signature does not verify' }]);

/**
 * Svix signing (Resend webhooks): `v1,<base64 HMAC-SHA256(key, "<svix-id>.<svix-timestamp>.<raw body>")>`, the key being
 * the base64 part of the `whsec_` secret. The header may list several space-separated signatures (secret rotation).
 */
export function verifySvixSignature(
  secret: string,
  headers: { id: string | null; timestamp: string | null; signature: string | null },
  rawBody: string,
  nowSec: number,
): boolean {
  const { id, timestamp, signature } = headers;
  const key = Buffer.from(secret.slice('whsec_'.length), 'base64');
  // An empty key (a bare or non-base64 secret) would let anyone sign.
  if (!secret.startsWith('whsec_') || key.length === 0 || !id || !timestamp || !signature || !/^\d{1,12}$/.test(timestamp)) return false;
  if (Math.abs(nowSec - Number(timestamp)) > TOLERANCE_SEC) return false;
  const expected = createHmac('sha256', key)
    .update(`${id}.${timestamp}.${rawBody}`, 'utf8')
    .digest();
  return signature.split(' ').some((entry) => {
    const [version, value] = entry.split(',');
    if (version !== 'v1' || !value) return false;
    const given = Buffer.from(value, 'base64');
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
}

export interface ResendWebhookDeps {
  db: ModuleDb;
  maintenance: MaintenanceChecker;
  /** `RESEND_WEBHOOK_SECRET`, the `whsec_...` signing secret of the Resend webhook. */
  secret: () => string;
  now?: () => number;
  /** Provider event IDs and outcomes only, never addresses. */
  log?: (entry: { resendEventId: string; outcome: 'enqueued' | 'duplicate' | 'ignored' }) => void;
  /** Called when the signing secret is missing, before the 503 (which `route()` does not report). */
  misconfigured?: () => void;
}

/**
 * `POST /api/notifications/v1/webhooks/resend` (api.md §4.8, README §5.8). Verifies the Svix signature on the raw body,
 * then in one transaction records the provider event ID (`svix-id`) in `notifications.resend_events` and, only if it is
 * new, enqueues `{resendEventId, addressSha256, reason}` per recipient on `notifications_feedback` for the
 * email-feedback worker. Other event types are acknowledged and dropped. A failure answers 5xx so the provider retries.
 */
export function createResendWebhook(deps: ResendWebhookDeps) {
  const now = deps.now ?? Date.now;
  return async (request: Request): Promise<HttpResult> => {
    const problem = await checkMaintenance(deps.maintenance, 'notifications', request.method, new URL(request.url).pathname, now());
    if (problem) throw problem;
    const secret = deps.secret();
    if (secret === '') {
      deps.misconfigured?.();
      throw problems.dependencyUnavailable();
    }
    const raw = await readBody(request);
    const id = request.headers.get('svix-id');
    const headers = { id, timestamp: request.headers.get('svix-timestamp'), signature: request.headers.get('svix-signature') };
    if (!verifySvixSignature(secret, headers, raw, Math.floor(now() / 1000)) || !id || !EVENT_ID.test(id)) throw badSignature();

    const ignored = (): HttpResult => {
      deps.log?.({ resendEventId: id, outcome: 'ignored' });
      return { status: 200, headers: { 'cache-control': 'no-store' } };
    };
    const body = parseJson(raw);
    // Any other type (contact.*, domain.*, other email.* events) is acknowledged: a non-2xx would be retried forever.
    const reason = REASON[typeSchema.safeParse(body).data?.type ?? ''];
    if (reason === undefined) return ignored();
    const event = recipientsSchema.safeParse(body);
    if (!event.success) throw problems.validationFailed([{ path: 'data.to', message: 'Unexpected webhook event shape' }]);
    // User decision: only a Permanent bounce suppresses; Temporary and other bounce types may deliver later.
    if (reason === 'bounce' && event.data.data.bounce?.type !== 'Permanent') return ignored();
    const to = event.data.data.to;
    const fresh = await deps.db.run({ kind: 'system' }, async (tx) => {
      const { rows } = await tx.query('insert into notifications.resend_events (resend_event_id) values ($1) on conflict do nothing returning 1', [id]);
      if (rows.length === 0) return false;
      for (const address of new Set(to.map((a) => addressHash(a).toString('hex')))) {
        const message: Feedback = { resendEventId: id, addressSha256: address, reason };
        await tx.query('select pgmq.send($1, $2::jsonb)', [FEEDBACK_QUEUE, JSON.stringify(message)]);
      }
      return true;
    });
    deps.log?.({ resendEventId: id, outcome: fresh ? 'enqueued' : 'duplicate' });
    return { status: 200, headers: { 'cache-control': 'no-store' } };
  };
}

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    throw problems.validationFailed([{ path: '', message: 'body must be JSON' }]);
  }
}
