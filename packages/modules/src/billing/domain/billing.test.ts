import { describe, expect, it } from 'vitest';
import { isBilling, parsePlans } from './billing.js';

describe('parsePlans', () => {
  it('reads the configured plan list', () => {
    expect(parsePlans('[{"priceId":"price_1","tier":"premium","interval":"year","amount":99000,"currency":"SEK"}]')).toHaveLength(1);
    expect(parsePlans(undefined)).toEqual([]);
  });

  it('fails loudly on a malformed list', () => {
    expect(() => parsePlans('[{"priceId":"price_1","tier":"premium","interval":"year","amount":-1,"currency":"SEK"}]')).toThrow();
    expect(() => parsePlans('[{"priceId":"price_1","tier":"premium","interval":"year","amount":1,"currency":"EUR"}]')).toThrow();
  });
});

describe('isBilling', () => {
  it('treats only live Stripe states as billing', () => {
    const row = (status: string) => ({ tier: 'premium' as const, status, current_period_end: null, cancel_at_period_end: false });
    expect(isBilling(row('active'))).toBe(true);
    expect(isBilling(row('past_due'))).toBe(true);
    expect(isBilling(row('canceled'))).toBe(false);
    expect(isBilling(row('incomplete'))).toBe(false);
    expect(isBilling(undefined)).toBe(false);
  });
});
