import type { PrivacyParticipant } from '@qmath/events';
import { eraseIdempotencyKeys } from '../../idempotency.js';

const count = async (tx: Parameters<PrivacyParticipant['erase']>[0], sql: string, userId: string) =>
  (await tx.query<{ n: number }>(`with gone as (${sql} returning 1) select count(*)::int as n from gone`, [userId])).rows[0]?.n ?? 0;

/**
 * Billing's GDPR participation (events.md §6). Billing holds Stripe object IDs and invoice references only, never card
 * data, names or emails (PRV-06). Erasure deletes the customer and subscriptions and keeps invoice references for 7
 * years under Bokföringslagen, with `user_id` nulled so only the opaque `customer_ref` remains.
 */
export const billingPrivacy: PrivacyParticipant = {
  module: 'billing',

  async export(tx, userId) {
    const customer = await tx.query('select stripe_customer_id, created_at from billing.customers where user_id = $1', [userId]);
    const subscriptions = await tx.query(
      `select stripe_subscription_id, tier, status, current_period_end, cancel_at_period_end, created_at, updated_at
         from billing.subscriptions where user_id = $1 order by created_at`,
      [userId],
    );
    const invoices = await tx.query(
      `select stripe_invoice_id, status, amount_minor, currency, issued_at
         from billing.invoices where user_id = $1 order by issued_at`,
      [userId],
    );
    return { module: 'billing', customer: customer.rows[0] ?? null, subscriptions: subscriptions.rows, invoices: invoices.rows };
  },

  async erase(tx, userId) {
    return {
      deletedCounts: {
        subscriptions: await count(tx, 'delete from billing.subscriptions where user_id = $1', userId),
        customers: await count(tx, 'delete from billing.customers where user_id = $1', userId),
        invoices_minimised: await count(tx, 'update billing.invoices set user_id = null where user_id = $1', userId),
        idempotency_keys: await eraseIdempotencyKeys(tx, 'billing', userId),
      },
    };
  },
};
