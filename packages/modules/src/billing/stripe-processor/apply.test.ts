import { describe, expect, it } from 'vitest';
import type { Plan } from '../domain/billing.js';
import { changeReason, decide, stateOf, type StoredSubscription } from './apply.js';

const plans: Plan[] = [{ priceId: 'price_Month', tier: 'premium', interval: 'month', amount: 9900, currency: 'SEK' }];
const sub = { id: 'sub_A', customerId: 'cus_A', status: 'active', priceId: 'price_Month', currentPeriodEnd: 1796119200, cancelAtPeriodEnd: false, created: 1796000000 };
const stored: StoredSubscription = {
  subscription_id: '01JF9A00000000000000000021',
  tier: 'premium',
  status: 'active',
  current_period_end: new Date(1796119200 * 1000),
  cancel_at_period_end: false,
  stripe_event_created: new Date(1_700_000_000_000),
};

describe('stateOf', () => {
  it('grants the plan tier while Stripe bills, including dunning', () => {
    for (const status of ['active', 'trialing', 'past_due', 'unpaid']) {
      expect(stateOf({ ...sub, status }, plans).tier).toBe('premium');
    }
    expect(stateOf({ ...sub, status: 'unpaid' }, plans).status).toBe('past_due');
  });

  it('drops to free when the subscription ends, whatever the price', () => {
    for (const status of ['canceled', 'incomplete_expired', 'paused', 'incomplete']) {
      expect(stateOf({ ...sub, status, priceId: null }, plans).tier).toBe('free');
    }
    expect(stateOf({ ...sub, status: 'incomplete_expired' }, plans).status).toBe('canceled');
  });

  it('refuses to guess the tier of an unknown price or status', () => {
    expect(() => stateOf({ ...sub, priceId: 'price_Other' }, plans)).toThrow('not a configured plan');
    expect(() => stateOf({ ...sub, status: 'weird' }, plans)).toThrow('unknown Stripe subscription status');
  });
});

describe('decide', () => {
  const next = stateOf(sub, plans);
  it('writes a first subscription as a change from free', () => {
    expect(decide(undefined, next, new Date())).toEqual({ kind: 'changed', previousTier: 'free' });
  });
  it('ignores an event older than the stored one', () => {
    expect(decide(stored, { ...next, status: 'canceled', tier: 'free' }, new Date(1_600_000_000_000))).toEqual({ kind: 'stale' });
  });
  it('skips a re-read that changes nothing, even from a newer event', () => {
    expect(decide(stored, next, new Date(1_800_000_000_000))).toEqual({ kind: 'unchanged' });
  });
  it('applies a change from the same second, since the state was re-read', () => {
    expect(decide(stored, { ...next, cancelAtPeriodEnd: true }, stored.stripe_event_created)).toEqual({ kind: 'changed', previousTier: 'premium' });
  });
});

it('derives the change reason from the Stripe event type', () => {
  expect(changeReason('customer.subscription.updated')).toBe('CUSTOMER_SUBSCRIPTION_UPDATED');
});
