import { eraseEventTraces } from '@qmath/events';
import type { EventHandlers, HandlerContext } from '@qmath/events';
import { applyConfigDeployed } from '../../maintenance.js';
import { billingPrivacy } from './privacy.js';
import { emitErasureCompleted, emitExportPartReady } from './producers.js';

/** Writes one object to the private `gdpr-exports` Storage bucket, replacing any object at `key`. */
export type WriteExportPart = (key: string, body: string) => Promise<void>;

/**
 * The Stripe writes of the GDPR flow (events.md §6.1). Implementations use 3 s x 2 attempts behind a breaker
 * (README §5.10), treat an object Stripe already deleted or canceled as done, and throw on any other failure so the
 * message is retried.
 */
export interface StripeAccounts {
  cancelSubscription(stripeSubscriptionId: string, idempotencyKey: string): Promise<void>;
  deleteCustomer(stripeCustomerId: string, idempotencyKey: string): Promise<void>;
}

const cause = (meta: { correlationId: string; eventId: string }) => ({ correlationId: meta.correlationId, causationId: meta.eventId });

/**
 * The handlers for the detail-types billing consumes from `billing_events` (events.md §5). Each runs in the
 * transaction `drainQueue` opened, as the system actor. A Stripe call runs before that transaction commits, so it
 * carries an idempotency key derived from the event; replays (`sideEffects` false) never call Stripe.
 */
export function billingEventHandlers(deps: { writeExportPart: WriteExportPart; stripe: StripeAccounts }): EventHandlers {
  return {
    // Suspension blocks sign-in (profile bans the auth user); the subscription keeps billing until an admin refunds or
    // cancels it through the admin port, so billing has nothing to change.
    'user.suspended': async () => undefined,

    // No renewal during the 7-day grace (events.md §6.1). The resulting customer.subscription.deleted webhook updates
    // the subscription and emits subscription.changed through the Stripe processor, the only writer of that state.
    // The request can arrive after its cancellation, or while that one still waits in the queue, so it leaves alone what
    // Stripe created after it. The same second counts as before: a student cannot be back that fast.
    'user.deletion.requested': async (event, { tx, sideEffects }) => {
      if (!sideEffects) return;
      const { rows } = await tx.query<{ stripe_subscription_id: string }>(
        `select stripe_subscription_id from billing.subscriptions
          where user_id = $1 and status <> 'canceled' and (stripe_created_at is null or stripe_created_at <= $3::timestamptz)
            and not exists (select 1 from billing.erasure_cancellations where user_id = $1 and erasure_request_id = $2)`,
        [event.data.userId, event.data.erasureRequestId, event.meta.occurredAt],
      );
      for (const r of rows) {
        await deps.stripe.cancelSubscription(r.stripe_subscription_id, `gdpr-cancel:${event.meta.eventId}:${r.stripe_subscription_id}`);
      }
    },

    // A canceled Stripe subscription cannot be resumed; the student subscribes again through Checkout. The cancellation is
    // state, so a replay stores it too.
    'user.deletion.cancelled': async (event, { tx }) => {
      await tx.query(
        'insert into billing.erasure_cancellations (user_id, tenant_id, erasure_request_id) values ($1, $2, $3) on conflict do nothing',
        [event.data.userId, event.meta.tenantId, event.data.erasureRequestId],
      );
    },

    // Deleting the Stripe customer also cancels its subscriptions and removes the email and name Stripe holds.
    'user.deleted': async (event, { tx, sideEffects }) => {
      const { userId, erasureRequestId } = event.data;
      if (sideEffects) {
        const { rows } = await tx.query<{ stripe_customer_id: string }>(
          'select stripe_customer_id from billing.customers where user_id = $1',
          [userId],
        );
        if (rows[0]) await deps.stripe.deleteCustomer(rows[0].stripe_customer_id, `gdpr-erase:${erasureRequestId}`);
      }
      const { deletedCounts } = await billingPrivacy.erase(tx, userId);
      const outbox = await eraseEventTraces(tx, 'billing', userId);
      await emitErasureCompleted(tx, { erasureRequestId, userId, deletedCounts: { ...deletedCounts, outbox } }, cause(event.meta));
    },

    // A replay skips the Storage write: replaying an old request would leave an orphaned copy of the user's data.
    'user.export.requested': async (event, { tx, sideEffects }: HandlerContext) => {
      if (!sideEffects) return;
      const { exportRequestId, userId } = event.data;
      const body = JSON.stringify(await billingPrivacy.export(tx, userId));
      const s3Key = `staging/${exportRequestId}/billing.json`;
      await deps.writeExportPart(s3Key, body);
      await emitExportPartReady(tx, { exportRequestId, s3Key, bytes: Buffer.byteLength(body) }, cause(event.meta));
    },

    'config.deployed': (event, { tx }) => applyConfigDeployed(tx, 'billing', event.data, event.meta.occurredAt),
  };
}
