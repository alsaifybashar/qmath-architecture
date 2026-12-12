import { describe, expect, it } from 'vitest';
import { contractErrors } from '../api/contract.test-helper.js';
import { globalState, poolState, quotaView, windowStarts } from './quota.js';
import type { Pool } from './quota.js';

const pool = (tier: 'free' | 'paid', cap: number, spent: number, reserved = 0): Pool => ({
  tier,
  cap_micros: String(cap),
  spent_micros: String(spent),
  reserved_micros: reserved,
});

describe('spend ladders', () => {
  it('steps the global ladder on spent plus reserved over the sum of the pools', () => {
    expect(globalState([pool('free', 40, 0), pool('paid', 60, 69)])).toBe('normal');
    expect(globalState([pool('free', 40, 10), pool('paid', 60, 60)])).toBe('normal');
    expect(globalState([pool('free', 40, 25), pool('paid', 60, 50, 10)])).toBe('cap85');
    expect(globalState([pool('free', 40, 40), pool('paid', 60, 55)])).toBe('cap95');
    expect(globalState([pool('free', 40, 40), pool('paid', 60, 60)])).toBe('cap100');
  });

  it('fails closed when no cap is set for the month', () => {
    expect(globalState([])).toBe('cap100');
    expect(poolState([pool('paid', 60, 0)], 'free')).toBe('pool100');
  });

  it('steps the tier pool ladder on that pool only', () => {
    const pools = [pool('free', 100, 85), pool('paid', 100, 10)];
    expect(poolState(pools, 'free')).toBe('pool85');
    expect(poolState(pools, 'paid')).toBe('normal');
    expect(poolState([pool('free', 100, 90, 10)], 'free')).toBe('pool100');
  });
});

describe('quotaView', () => {
  const now = new Date('2026-12-31T22:30:00.123Z');

  it('reports counters against the tier limits and matches the contract', () => {
    const month = { questions: 40, deep: 3, graded: 2, spend_micros: '1500000' };
    const view = quotaView('paid', { questions: 5, deep: 1, graded: 0, spend_micros: 0 }, month, [pool('paid', 100, 0)], now);
    expect(view).toMatchObject({
      tier: 'premium',
      daily: { used: 5, limit: 60, deepUsed: 1, deepLimit: 15, resetsAt: '2027-01-01T00:00:00Z' },
      monthly: { used: 40, limit: 1000, deepLimit: 50, resetsAt: '2027-01-01T00:00:00Z' },
      grading: { used: 2, limit: 200 },
      poolState: 'normal',
      spendSoftCapReached: true,
    });
    expect(view.grading).toEqual({ used: 2, limit: 200 });
    expect(contractErrors('Quota', view)).toEqual([]);
  });

  it('counts a user with no counters as unused on the free tier', () => {
    const view = quotaView('free', undefined, undefined, [pool('free', 40, 0)], now);
    expect(view.tier).toBe('free');
    expect(view.daily).toMatchObject({ used: 0, limit: 10, deepLimit: 1 });
    expect(view.spendSoftCapReached).toBe(false);
  });

  it('starts windows on the UTC day and month', () => {
    expect(windowStarts(now)).toEqual({ day: '2026-12-31', month: '2026-12-01' });
  });
});
