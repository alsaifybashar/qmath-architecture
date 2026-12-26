import type { PrivacyParticipant, Sql } from '@qmath/events';
import { eraseIdempotencyKeys } from '../../idempotency.js';

const count = async (tx: Sql, sql: string, userId: string) =>
  (await tx.query<{ n: number }>(`with gone as (${sql} returning 1) select count(*)::int as n from gone`, [userId])).rows[0]?.n ?? 0;

/**
 * Billing's GDPR participation (events.md §6, ADR-0019). Billing holds Stripe object IDs and invoice references only,
 * never card data, names or emails (PRV-06). Erasure deletes the customer and subscriptions and keeps invoice references
 * for 7 years under Bokföringslagen, with `user_id` nulled so only the opaque `customer_ref` remains. The Stripe customer
 * itself is deleted by the `user.deleted` handler; the outbox and tombstone are handled there through `eraseEventTraces`.
 * `billing.purge_retention()` is the nightly backstop for expired rows and tombstoned users. The export leaves out
 * erasure cancellations: an operational record, kept 35 days.
 */
export const billingPrivacy: PrivacyParticipant = {
  module: 'billing',

  async export(tx, userId) {
    const q = async (sql: string) => (await tx.query(sql, [userId])).rows;
    return {
      module: 'billing',
      customer: (await q('select stripe_customer_id, created_at from billing.customers where user_id = $1'))[0] ?? null,
      subscriptions: await q(
        `select stripe_subscription_id, tier, status, current_period_end, cancel_at_period_end, stripe_created_at, created_at, updated_at
           from billing.subscriptions where user_id = $1 order by created_at, subscription_id`,
      ),
      invoices: await q(
        `select stripe_invoice_id, status, amount_minor, currency, issued_at
           from billing.invoices where user_id = $1 order by issued_at, invoice_id`,
      ),
      // The granting admin's ID is left out: it identifies someone else.
      complimentaryGrants: await q(
        'select until, revoked_at, ended_at, created_at from billing.complimentary_grants where user_id = $1 order by created_at, grant_id',
      ),
      idempotencyKeys: await q(
        'select scoped_key, status, result, created_at, expires_at from billing.idempotency_keys where user_id = $1 order by created_at, scoped_key',
      ),
    };
  },

  /** Idempotent: a repeat changes nothing and reports zeros. */
  async erase(tx, userId) {
    return {
      deletedCounts: {
        subscriptions: await count(tx, 'delete from billing.subscriptions where user_id = $1', userId),
        customers: await count(tx, 'delete from billing.customers where user_id = $1', userId),
        invoices_minimised: await count(tx, 'update billing.invoices set user_id = null where user_id = $1', userId),
        complimentary_grants: await count(tx, 'delete from billing.complimentary_grants where user_id = $1', userId),
        erasure_cancellations: await count(tx, 'delete from billing.erasure_cancellations where user_id = $1', userId),
        idempotency_keys: await eraseIdempotencyKeys(tx, 'billing', userId),
      },
    };
  },
};
