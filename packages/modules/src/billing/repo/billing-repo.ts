import type { Sql } from '@qmath/events';
import type { SubscriptionRow } from '../domain/billing.js';

/** The newest subscription row of the caller; RLS limits it to their own, the filter keeps the query honest. */
export async function subscription(tx: Sql, userId: string): Promise<SubscriptionRow | undefined> {
  const { rows } = await tx.query<SubscriptionRow>(
    `select tier, status, current_period_end, cancel_at_period_end from billing.subscriptions
      where user_id = $1 order by updated_at desc limit 1`,
    [userId],
  );
  return rows[0];
}

export async function stripeCustomerId(tx: Sql, userId: string): Promise<string | undefined> {
  const { rows } = await tx.query<{ stripe_customer_id: string }>(
    'select stripe_customer_id from billing.customers where user_id = $1',
    [userId],
  );
  return rows[0]?.stripe_customer_id;
}

export async function healthProbe(tx: Sql): Promise<void> {
  await tx.query('select 1 from billing.subscriptions limit 1');
}
