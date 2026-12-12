import { describe, expect, it } from 'vitest';
import { ladder } from './ladder.js';
import type { LadderInput } from './ladder.js';
import { DEFAULT_QUOTAS, quotasFor } from './limits.js';

const base: LadderInput = {
  tier: 'paid',
  kind: 'question',
  global: { capMicros: 120_000_000, usedMicros: 0 },
  pool: { capMicros: 80_000_000, usedMicros: 0 },
  userSpendMicros: 0,
  softCapMicros: 1_500_000,
};
const at = (g: number, p = 0, extra: Partial<LadderInput> = {}): LadderInput => ({
  ...base,
  global: { capMicros: 100, usedMicros: g },
  pool: { capMicros: 100, usedMicros: p },
  ...extra,
});

describe('ladder', () => {
  it('is normal below every threshold', () => {
    expect(ladder(base)).toEqual({
      refuse: false, noDeep: false, haikuOnly: false, reason: null, globalState: 'normal', poolState: 'normal', spendSoftCapReached: false,
    });
  });

  it('only reports the 70 % alert step', () => {
    expect(ladder(at(70))).toMatchObject({ globalState: 'cap70', reason: null, noDeep: false });
  });

  it('turns R3 off for free users at global 85 %, not for paid', () => {
    expect(ladder(at(85, 0, { tier: 'free' }))).toMatchObject({ noDeep: true, haikuOnly: false, reason: 'cap85' });
    expect(ladder(at(85))).toMatchObject({ noDeep: false, reason: null, globalState: 'cap85' });
  });

  it('pauses the free tutor at 95 % and makes paid Haiku-only', () => {
    expect(ladder(at(95, 0, { tier: 'free' }))).toMatchObject({ refuse: true });
    expect(ladder(at(95))).toMatchObject({ refuse: false, haikuOnly: true, reason: 'cap95' });
  });

  it('keeps free AI grading running at 95 %', () => {
    expect(ladder(at(95, 0, { tier: 'free', kind: 'grading' }))).toMatchObject({ refuse: false, haikuOnly: true });
  });

  it('refuses everything at the global hard cap', () => {
    expect(ladder(at(100))).toMatchObject({ refuse: true, globalState: 'cap100' });
    expect(ladder(at(100, 0, { kind: 'grading' }))).toMatchObject({ refuse: true });
  });

  it('degrades on the tier pool instead of refusing', () => {
    expect(ladder(at(50, 85))).toMatchObject({ refuse: false, noDeep: true, haikuOnly: false, reason: 'pool85', poolState: 'pool85' });
    expect(ladder(at(50, 100))).toMatchObject({ refuse: false, haikuOnly: true, reason: 'pool100', poolState: 'pool100' });
  });

  it('makes a user past the spend soft cap Haiku-only', () => {
    expect(ladder({ ...base, userSpendMicros: 1_500_000 })).toMatchObject({ haikuOnly: true, reason: 'userSoftCap', spendSoftCapReached: true });
  });

  it('treats a zero cap as full (fail closed)', () => {
    expect(ladder({ ...base, global: { capMicros: 0, usedMicros: 0 } })).toMatchObject({ refuse: true });
  });
});

describe('quotasFor', () => {
  it('uses the README defaults without a limits row', () => {
    expect(quotasFor('free', undefined)).toEqual(DEFAULT_QUOTAS.free);
    expect(quotasFor('paid', undefined).deepMonthly).toBe(50);
  });

  it('applies valid overrides and ignores malformed ones', () => {
    const q = quotasFor('paid', { quotas: { paid: { daily: 80, monthly: -1, deepDaily: 'x' } }, soft_caps: { paid: 2_000_000 } });
    expect(q).toMatchObject({ daily: 80, monthly: 1000, deepDaily: 15, softCapMicros: 2_000_000 });
  });
});
