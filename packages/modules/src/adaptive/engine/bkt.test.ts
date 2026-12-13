import { describe, expect, it } from 'vitest';
import { BKT, traceMastery } from './bkt.js';

describe('traceMastery', () => {
  it('rises on a right answer, falls on a wrong one, and sits between for partial credit', () => {
    const right = traceMastery(BKT.prior, 1);
    const wrong = traceMastery(BKT.prior, 0);
    const half = traceMastery(BKT.prior, 0.5);
    expect(right).toBeGreaterThan(BKT.prior);
    expect(wrong).toBeLessThan(BKT.prior);
    expect(half).toBeGreaterThan(wrong);
    expect(half).toBeLessThan(right);
  });

  it('stays inside 0–1 with four decimals, even for out-of-range input', () => {
    for (const [p, e] of [[0, 0], [1, 1], [-3, 2], [5, -1], [0.99, 1]] as const) {
      const m = traceMastery(p, e);
      expect(m).toBeGreaterThanOrEqual(0);
      expect(m).toBeLessThanOrEqual(1);
      expect(Math.round(m * 1e4) / 1e4).toBe(m);
    }
  });

  it('converges towards mastery after a run of right answers', () => {
    let m: number = BKT.prior;
    for (let i = 0; i < 8; i++) m = traceMastery(m, 1);
    expect(m).toBeGreaterThan(0.95);
  });
});
