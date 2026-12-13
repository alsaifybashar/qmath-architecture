import type { Plan } from '../domain/billing.js';
import type { StripeSubscriptionSnapshot } from './stripe.js';

export type Tier = 'free' | 'premium';
export type Status = 'active' | 'trialing' | 'past_due' | 'canceled' | 'incomplete';

/** Stripe's statuses folded onto the five the contract knows; `unpaid` keeps dunning access, `paused` bills nothing. */
const STATUS: Record<string, Status> = {
  active: 'active',
  trialing: 'trialing',
  past_due: 'past_due',
  unpaid: 'past_due',
  incomplete: 'incomplete',
  incomplete_expired: 'canceled',
  canceled: 'canceled',
  paused: 'canceled',
};

export interface SubscriptionState {
  tier: Tier;
  status: Status;
  currentPeriodEnd: Date | null;
  cancelAtPeriodEnd: boolean;
}

export interface StoredSubscription {
  subscription_id: string;
  tier: Tier;
  status: Status;
  current_period_end: Date | null;
  cancel_at_period_end: boolean;
  stripe_event_created: Date;
}

/**
 * The entitlement a Stripe subscription grants. A billing subscription on a price that is not a configured plan throws:
 * guessing a tier could give away or take away premium, so the message retries and then dead-letters for a human.
 */
export function stateOf(sub: StripeSubscriptionSnapshot, plans: readonly Plan[]): SubscriptionState {
  const status = STATUS[sub.status];
  if (status === undefined) throw new Error('unknown Stripe subscription status');
  let tier: Tier = 'free';
  if (status === 'active' || status === 'trialing' || status === 'past_due') {
    const plan = plans.find((p) => p.priceId === sub.priceId);
    if (plan === undefined) throw new Error('subscription price is not a configured plan');
    tier = plan.tier;
  }
  return {
    tier,
    status,
    currentPeriodEnd: sub.currentPeriodEnd === null ? null : new Date(sub.currentPeriodEnd * 1000),
    cancelAtPeriodEnd: sub.cancelAtPeriodEnd,
  };
}

export type Decision = { kind: 'stale' } | { kind: 'unchanged' } | { kind: 'changed'; previousTier: Tier };

/**
 * Version guard on `stripe_event_created` (events.md §2). An event from the same second still applies: the state was
 * re-read from Stripe, so it is at least as new as the stored one.
 */
export function decide(prev: StoredSubscription | undefined, next: SubscriptionState, eventCreated: Date): Decision {
  if (prev === undefined) return { kind: 'changed', previousTier: 'free' };
  if (eventCreated < prev.stripe_event_created) return { kind: 'stale' };
  const same =
    prev.tier === next.tier &&
    prev.status === next.status &&
    prev.cancel_at_period_end === next.cancelAtPeriodEnd &&
    prev.current_period_end?.getTime() === next.currentPeriodEnd?.getTime();
  return same ? { kind: 'unchanged' } : { kind: 'changed', previousTier: prev.tier };
}

/** `customer.subscription.updated` -> `CUSTOMER_SUBSCRIPTION_UPDATED`. */
export const changeReason = (stripeEventType: string): string => stripeEventType.toUpperCase().replace(/[^A-Z0-9]+/g, '_');
