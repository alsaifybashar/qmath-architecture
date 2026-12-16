export type Tier = 'free' | 'premium';
export type Status = 'active' | 'trialing' | 'past_due' | 'canceled' | 'incomplete';

export interface Entitlement {
  tier: Tier;
  status: Status;
  currentPeriodEnd: Date | null;
  cancelAtPeriodEnd: boolean;
}

const NONE: Entitlement = { tier: 'free', status: 'canceled', currentPeriodEnd: null, cancelAtPeriodEnd: false };

/**
 * The user's effective entitlement, the one rule every `subscription.changed` billing emits follows (BIL-07b): premium
 * while the Stripe subscription grants premium, else while a complimentary grant is unexpired, else the Stripe state (or
 * free without one). So a Stripe cancel during an active grant keeps the user premium until the grant ends.
 * `grantUntil` is the latest `until` of the user's grants that are neither revoked nor ended.
 */
export function effectiveTier(stripe: Entitlement | undefined, grantUntil: Date | undefined, nowMs: number): Entitlement {
  if (stripe?.tier === 'premium') return stripe;
  if (grantUntil !== undefined && grantUntil.getTime() > nowMs) {
    return { tier: 'premium', status: 'active', currentPeriodEnd: grantUntil, cancelAtPeriodEnd: true };
  }
  return stripe ?? NONE;
}
