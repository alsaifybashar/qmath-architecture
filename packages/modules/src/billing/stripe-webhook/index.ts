import { checkMaintenance, problems, readBody } from '@qmath/server';
import type { HttpResult, MaintenanceChecker } from '@qmath/server';
import { z } from 'zod';
import type { ModuleDb } from '../../db.js';
import { STRIPE_QUEUE } from '../stripe-processor/processor.js';
import type { StripeEventSnapshot } from '../stripe-processor/stripe.js';

export interface StripeWebhookDeps {
  db: ModuleDb;
  maintenance: MaintenanceChecker;
  /** `StripeAdapter.verifyWebhook`: the SDK check over the raw body (ADR-0044). Null when the signature does not match. */
  verify: (rawBody: string, signature: string) => StripeEventSnapshot | null;
  now?: () => number;
}

// Matches the billing.stripe_events checks, so a signed but odd event is refused before it reaches the table.
const eventSchema = z.object({ id: z.string().regex(/^evt_[A-Za-z0-9]{1,250}$/), type: z.string().min(1).max(100) });

/** api.md §2.2: Stripe event payloads can exceed the 16 KB default. */
export const WEBHOOK_BODY_LIMIT = 256 * 1024;

const badSignature = () => problems.validationFailed([{ path: 'stripe-signature', message: 'Stripe-Signature does not verify' }]);

/**
 * `POST /api/billing/v1/webhooks/stripe` (README §5.10, api.md §4.10). Verifies the signature on the unparsed body,
 * then in one transaction inserts the event ID into `billing.stripe_events` and, only if it is new, enqueues
 * `{stripeEventId}` on `billing_stripe`. A redelivery answers 200 without a second message; a failure answers 5xx so
 * Stripe retries. No Stripe API call is made here: the processor re-reads the event.
 */
export function createStripeWebhook(deps: StripeWebhookDeps) {
  const now = deps.now ?? Date.now;
  return async (request: Request): Promise<HttpResult> => {
    const problem = await checkMaintenance(deps.maintenance, 'billing', request.method, new URL(request.url).pathname, now());
    if (problem) throw problem;
    const signature = request.headers.get('stripe-signature');
    if (!signature) throw badSignature();
    const raw = await readBody(request, WEBHOOK_BODY_LIMIT);
    const verified = deps.verify(raw, signature);
    if (!verified) throw badSignature();
    const event = eventSchema.safeParse(verified);
    if (!event.success) throw problems.validationFailed([{ path: 'id', message: 'Unexpected Stripe event shape' }]);
    const { id, type } = event.data;
    await deps.db.run({ kind: 'system' }, async (tx) => {
      const { rows } = await tx.query(
        'insert into billing.stripe_events (stripe_event_id, event_type) values ($1, $2) on conflict (stripe_event_id) do nothing returning 1',
        [id, type],
      );
      if (rows.length > 0) await tx.query('select pgmq.send($1, $2::jsonb)', [STRIPE_QUEUE, JSON.stringify({ stripeEventId: id })]);
    });
    return { status: 200, headers: { 'cache-control': 'no-store' } };
  };
}
