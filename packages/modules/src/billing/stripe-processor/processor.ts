import { buildEnvelope, MAX_READS, writeOutbox, type Sql } from '@qmath/events';
import { ulid } from '@qmath/server';
import type { ModuleDb } from '../../db.js';
import { grantState, lockEntitlement } from '../complimentary/index.js';
import type { Plan } from '../domain/billing.js';
import { effectiveTier, type Entitlement } from '../domain/effective-tier.js';
import { changeReason, decide, stateOf, type StoredSubscription } from './apply.js';
import { parseEvent, parseMessage, parseSubscription, type StripeEventSnapshot, type StripeInvoiceSnapshot, type StripeReader } from './stripe.js';

export const STRIPE_QUEUE = 'billing_stripe';
// Worst case per message is two Stripe reads at 3 s x 2 attempts (12 s); 4 x 12 s stays inside the visibility timeout,
// so a slow batch never lets a second drain pick up the same message.
const BATCH = 4;
const VISIBILITY_SEC = 60;
const system = { kind: 'system' } as const;

export type StripeOutcome =
  | 'applied' | 'unchanged' | 'stale' | 'duplicate' | 'ignored' | 'unknown-customer' | 'tombstoned' | 'dead-lettered' | 'failed';
export type StripeBatchResult = Record<StripeOutcome, number> & { read: number };

export interface StripeProcessorDeps {
  db: ModuleDb;
  stripe: StripeReader;
  plans: readonly Plan[];
  /** One entry per message: IDs and outcomes only. */
  log?: (entry: { msgId: string; outcome: StripeOutcome; stripeEventId?: string; errorName?: string }) => void;
}

const iso = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, 'Z');

/**
 * Drains one batch of `billing_stripe` (README §5.10). Each message re-reads the event and its subscription from
 * Stripe outside any transaction, then writes the subscription, the `subscription.changed` outbox row, the processed
 * mark and the archive in one transaction (ADR-0010). A failure leaves the message for a retry after the visibility
 * timeout; `billing.read_events` dead-letters it after five reads.
 */
export async function processStripeBatch(deps: StripeProcessorDeps): Promise<StripeBatchResult> {
  const result: StripeBatchResult = {
    read: 0, applied: 0, unchanged: 0, stale: 0, duplicate: 0, ignored: 0, 'unknown-customer': 0, tombstoned: 0, 'dead-lettered': 0, failed: 0,
  };
  const { rows } = await deps.db.run(system, (tx) =>
    tx.query<{ msg_id: string | number; message: unknown }>(
      'select msg_id, message from billing.read_events($1, $2, $3, $4)',
      [BATCH, VISIBILITY_SEC, MAX_READS, STRIPE_QUEUE],
    ),
  );
  result.read = rows.length;
  for (const row of rows) {
    const msgId = String(row.msg_id);
    const parsed = parseMessage(row.message);
    let outcome: StripeOutcome;
    let errorName: string | undefined;
    try {
      outcome = parsed.success
        ? await processEvent(deps, msgId, parsed.data.stripeEventId)
        : await deps.db.run(system, (tx) => deadLetter(tx, msgId, row.message));
    } catch (error) {
      outcome = 'failed';
      errorName = error instanceof Error ? error.name : 'Error';
    }
    result[outcome] += 1;
    deps.log?.({
      msgId,
      outcome,
      ...(parsed.success ? { stripeEventId: parsed.data.stripeEventId } : {}),
      ...(errorName === undefined ? {} : { errorName }),
    });
  }
  return result;
}

async function processEvent(deps: StripeProcessorDeps, msgId: string, stripeEventId: string): Promise<StripeOutcome> {
  const event = parseEvent(await deps.stripe.retrieveEvent(stripeEventId));
  if (event.id !== stripeEventId) throw new Error('Stripe returned a different event');
  return deps.db.run(system, async (tx) => {
    const seen = await tx.query<{ processed_at: Date | null }>(
      'select processed_at from billing.stripe_events where stripe_event_id = $1 for update',
      [stripeEventId],
    );
    const outcome = seen.rows[0]?.processed_at ? 'duplicate' : await apply(tx, event, deps);
    // shortcut: other events without a subscription (charge.refunded) are archived but left unprocessed, so
    // refund.issued can be built from billing.stripe_events later; no backlog task covers it yet.
    if (outcome !== 'ignored') await tx.query(
      `insert into billing.stripe_events (stripe_event_id, event_type, processed_at) values ($1, $2, now())
       on conflict (stripe_event_id) do update set processed_at = coalesce(billing.stripe_events.processed_at, now())`,
      [stripeEventId, event.type],
    );
    await tx.query('select pgmq.archive($1, $2::bigint)', [STRIPE_QUEUE, msgId]);
    return outcome;
  });
}

const tombstoned = async (tx: Sql, userId: string) =>
  (await tx.query('select 1 from billing.tombstones where user_id = $1', [userId])).rows.length > 0;

async function apply(tx: Sql, event: StripeEventSnapshot, deps: StripeProcessorDeps): Promise<StripeOutcome> {
  // shortcut: until the adapter maps `invoice` (billing/stripe), the event takes the subscription path as before and
  // emits no payment.failed; drop the `event.invoice` check once it does.
  if (event.type === 'invoice.payment_failed' && event.invoice) return paymentFailed(tx, event.invoice);
  // Checkout links a first-time Stripe customer to the user named in client_reference_id (BIL-02 sets it).
  const ref = event.checkout?.clientReferenceId ?? null;
  if (ref !== null && (await tombstoned(tx, ref))) return 'tombstoned';
  if (ref !== null && event.checkout?.customerId) {
    await tx.query(
      'insert into billing.customers (customer_id, user_id, stripe_customer_id) values ($1, $2, $3) on conflict do nothing',
      [ulid(), ref, event.checkout.customerId],
    );
  }
  if (event.subscriptionId === null) return 'ignored';

  // Lock the row before re-reading Stripe, so of two overlapping runs the later read is always the one written.
  const prev = (
    await tx.query<StoredSubscription>(
      `select subscription_id, tier, status, current_period_end, cancel_at_period_end, stripe_event_created
         from billing.subscriptions where stripe_subscription_id = $1 for update`,
      [event.subscriptionId],
    )
  ).rows[0];
  const sub = parseSubscription(await deps.stripe.retrieveSubscription(event.subscriptionId));
  if (sub.id !== event.subscriptionId) throw new Error('Stripe returned a different subscription');

  const owner = await tx.query<{ user_id: string }>('select user_id from billing.customers where stripe_customer_id = $1', [sub.customerId]);
  const userId = owner.rows[0]?.user_id;
  // Subscription events can arrive before checkout.session.completed; the retry finds the customer once it is linked.
  if (userId === undefined) throw Object.assign(new Error('no billing customer for the subscription'), { name: 'UnknownCustomer' });
  if (await tombstoned(tx, userId)) return 'tombstoned';
  await lockEntitlement(tx, userId);

  const next = stateOf(sub, deps.plans);
  const created = new Date(event.created * 1000);
  const decision = decide(prev, next, created);
  if (decision.kind !== 'changed') return decision.kind;

  const subscriptionId = prev?.subscription_id ?? ulid();
  const values = [subscriptionId, next.tier, next.status, next.currentPeriodEnd, next.cancelAtPeriodEnd, created];
  if (prev === undefined) {
    await tx.query(
      `insert into billing.subscriptions (subscription_id, tier, status, current_period_end, cancel_at_period_end,
         stripe_event_created, user_id, stripe_subscription_id) values ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [...values, userId, sub.id],
    );
  } else {
    await tx.query(
      `update billing.subscriptions set tier = $2, status = $3, current_period_end = $4, cancel_at_period_end = $5,
         stripe_event_created = $6 where subscription_id = $1`,
      values,
    );
  }
  // The event carries the effective entitlement, so a Stripe cancel during a complimentary grant keeps premium. Its
  // version is at least the last grant change, so consumers never drop it as older than a grant's own event.
  const grant = await grantState(tx, userId);
  const nowMs = Date.now();
  const stored: Entitlement | undefined = prev && {
    tier: prev.tier,
    status: prev.status,
    currentPeriodEnd: prev.current_period_end,
    cancelAtPeriodEnd: prev.cancel_at_period_end,
  };
  const before = effectiveTier(stored, grant.until, nowMs);
  const after = effectiveTier(next, grant.until, nowMs);
  await writeOutbox(
    tx,
    'billing',
    buildEnvelope(
      'billing',
      'subscription.changed',
      {
        userId,
        subscriptionId,
        previousTier: before.tier,
        tier: after.tier,
        status: after.status,
        currentPeriodEnd: iso(after.currentPeriodEnd ?? next.currentPeriodEnd),
        cancelAtPeriodEnd: after.cancelAtPeriodEnd,
        changeReason: changeReason(event.type),
        stripeEventId: event.id,
        stripeEventCreated: Math.max(event.created, grant.changedSec),
      },
      { correlationId: ulid() },
    ),
  );
  return 'applied';
}

/**
 * `invoice.payment_failed` -> the invoice reference and `payment.failed` in one transaction. Subscription state is left
 * to the `customer.subscription.updated` Stripe sends with it.
 */
async function paymentFailed(tx: Sql, invoice: StripeInvoiceSnapshot): Promise<StripeOutcome> {
  const customer = (
    await tx.query<{ customer_id: string; user_id: string }>(
      'select customer_id, user_id from billing.customers where stripe_customer_id = $1',
      [invoice.customerId],
    )
  ).rows[0];
  if (customer === undefined) return 'unknown-customer';
  if (await tombstoned(tx, customer.user_id)) return 'tombstoned';
  // A bookkeeping reference: the first write stays, nothing here tracks later invoice status.
  await tx.query(
    `insert into billing.invoices (invoice_id, user_id, customer_ref, stripe_invoice_id, status, amount_minor, currency, issued_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8) on conflict (stripe_invoice_id) do nothing`,
    [ulid(), customer.user_id, customer.customer_id, invoice.id, invoice.status, invoice.amountMinor, invoice.currency, new Date(invoice.created * 1000)],
  );
  await writeOutbox(
    tx,
    'billing',
    buildEnvelope(
      'billing',
      'payment.failed',
      {
        userId: customer.user_id,
        invoiceId: invoice.id,
        attemptCount: invoice.attemptCount,
        nextAttemptAt: invoice.nextAttemptAt === null ? null : iso(new Date(invoice.nextAttemptAt * 1000)),
      },
      { correlationId: ulid() },
    ),
  );
  return 'applied';
}

async function deadLetter(tx: Sql, msgId: string, message: unknown): Promise<StripeOutcome> {
  await tx.query('select pgmq.send($1, $2::jsonb, $3::jsonb)', [
    `${STRIPE_QUEUE}_dlq`,
    JSON.stringify(message ?? null),
    JSON.stringify({ 'dlq-reason': 'invalid-message' }),
  ]);
  await tx.query('select pgmq.archive($1, $2::bigint)', [STRIPE_QUEUE, msgId]);
  return 'dead-lettered';
}
