import { describe, expect, it } from 'vitest';
import { signEntitlement, tierOf, verifyEntitlement } from './entitlement.js';

const KEY = 'a'.repeat(32);
const NOW = 1_800_000_000_000;

describe('tierOf', () => {
  it.each([
    [{ tier: 'premium', status: 'active' }, 'premium'],
    [{ tier: 'premium', status: 'trialing' }, 'premium'],
    [{ tier: 'premium', status: 'past_due' }, 'premium'],
    [{ tier: 'premium', status: 'canceled' }, 'free'],
    [{ tier: 'premium', status: 'incomplete' }, 'free'],
    [{ tier: 'free', status: 'active' }, 'free'],
    [undefined, 'free'],
  ] as const)('%j is %s', (row, tier) => expect(tierOf(row)).toBe(tier));
});

describe('entitlement cookie', () => {
  it('round-trips, and expires after 24 h', () => {
    const value = signEntitlement('premium', KEY, NOW);
    expect(verifyEntitlement(value, [KEY], NOW + 1000)).toBe('premium');
    expect(verifyEntitlement(value, [KEY], NOW + 24 * 3600 * 1000)).toBeUndefined();
  });

  it('accepts an older key during rotation and rejects an unknown one', () => {
    const value = signEntitlement('free', KEY, NOW);
    expect(verifyEntitlement(value, ['b'.repeat(32), KEY], NOW)).toBe('free');
    expect(verifyEntitlement(value, ['b'.repeat(32)], NOW)).toBeUndefined();
  });

  it('rejects a tampered tier, a malformed value and a short key', () => {
    const value = signEntitlement('free', KEY, NOW);
    expect(verifyEntitlement(value.replace('.free.', '.premium.'), [KEY], NOW)).toBeUndefined();
    expect(verifyEntitlement('garbage', [KEY], NOW)).toBeUndefined();
    expect(verifyEntitlement(undefined, [KEY], NOW)).toBeUndefined();
    expect(() => signEntitlement('free', 'short', NOW)).toThrow();
  });
});
