import type { ProblemError } from '@qmath/server';
import { describe, expect, it } from 'vitest';
import { fakeDb } from '../../fake-db.test-helper.js';
import type { LadderStep } from './ladder.js';
import { createQuotas } from './reserve.js';
import type { ReserveInput } from './reserve.js';

const USER = '01JF9A00000000000000000001';
const RES = '01JF9A00000000000000000009';

interface Pool {
  tier: 'free' | 'paid';
  cap: number;
  reserved: number;
  spent: number;
}

function must<T>(x: T | undefined): T {
  if (x === undefined) throw new Error('missing fixture row');
  return x;
}

interface State {
  tier: { tier: 'free' | 'paid'; suspended: boolean } | undefined;
  day: { questions: number; deep: number; graded: number; spend: number };
  month: { questions: number; deep: number; graded: number; spend: number };
  pools: Pool[];
  reservations: Map<string, { amount: number; tier: string; status: string; kind?: string }>;
  conflicts: number;
  dbDown?: boolean;
}

function setup(patch: Partial<State> = {}) {
  const s: State = {
    tier: { tier: 'paid', suspended: false },
    day: { questions: 0, deep: 0, graded: 0, spend: 0 },
    month: { questions: 0, deep: 0, graded: 0, spend: 0 },
    pools: [
      { tier: 'free', cap: 40_000_000, reserved: 0, spent: 0 },
      { tier: 'paid', cap: 80_000_000, reserved: 0, spent: 0 },
    ],
    reservations: new Map(),
    conflicts: 0,
    ...patch,
  };
  const both = (f: (c: State['day']) => void) => [s.day, s.month].forEach(f);
  const { db, calls } = fakeDb((text, v) => {
    if (s.dbDown) return new Error('connect ECONNREFUSED');
    if (text.startsWith('set local') || text === 'select also') return [];
    if (text.includes('from tutor.tier_projection')) {
      if (s.conflicts > 0) {
        s.conflicts--;
        return Object.assign(new Error('could not serialize access'), { code: '40001' });
      }
      return s.tier ? [s.tier] : [];
    }
    if (text.includes('current_date::text')) return [{ day: '2026-12-12', month: '2026-12-01' }];
    if (text.startsWith('insert into tutor.usage_counters')) return [];
    if (text.startsWith('select period')) {
      const row = (period: string, start: string, c: State['day']) => ({ period, period_start: start, ...c, spend_micros: String(c.spend) });
      return [row('day', '2026-12-12', s.day), row('month', '2026-12-01', s.month)];
    }
    if (text.includes('from tutor.ai_limits')) return [];
    if (text.includes('from tutor.spend_pools')) {
      return s.pools.map((p) => ({ tier: p.tier, cap_micros: String(p.cap), reserved_micros: String(p.reserved), spent_micros: String(p.spent) }));
    }
    if (text.includes('tutor.reserve_spend')) {
      const [id, , tier, amount] = v as [string, string, string, number];
      const p = must(s.pools.find((x) => x.tier === tier));
      if (p.spent + p.reserved + amount > p.cap) return [{ ok: false }];
      p.reserved += amount;
      s.reservations.set(id, { amount, tier, status: 'reserved' });
      return [{ ok: true }];
    }
    if (text.includes("set kind = 'grading'")) {
      must(s.reservations.get(v[0] as string)).kind = 'grading';
      return [];
    }
    if (text.includes('set questions = questions +')) {
      const [, , , q, d, g] = v as number[];
      both((c) => Object.assign(c, { questions: c.questions + (q ?? 0), deep: c.deep + (d ?? 0), graded: c.graded + (g ?? 0) }));
      return [];
    }
    if (text.includes('from tutor.reservations')) {
      const r = s.reservations.get(v[0] as string);
      return r ? [{ status: r.status }] : [];
    }
    if (text.includes('tutor.settle_spend')) {
      const r = must(s.reservations.get(v[0] as string));
      const p = must(s.pools.find((x) => x.tier === r.tier));
      p.reserved -= r.amount;
      p.spent += v[1] as number;
      r.status = 'settled';
      return [];
    }
    if (text.includes('set spend_micros')) {
      both((c) => (c.spend += v[3] as number));
      return [];
    }
    if (text.includes('tutor.release_spend')) {
      const r = must(s.reservations.get(v[0] as string));
      must(s.pools.find((x) => x.tier === r.tier)).reserved -= r.amount;
      r.status = 'released';
      return [];
    }
    if (text.includes('greatest(questions')) {
      const [, , , q, d, g] = v as number[];
      both((c) => Object.assign(c, { questions: c.questions - (q ?? 0), deep: c.deep - (d ?? 0), graded: c.graded - (g ?? 0) }));
      return [];
    }
    throw new Error(`unexpected query: ${text}`);
  });
  const sleeps: number[] = [];
  const quotas = createQuotas(db, { sleep: async (ms) => void sleeps.push(ms), random: () => 0.5 });
  return { s, quotas, calls, sleeps };
}

// Haiku-R1 worst case 1,000 micro-USD, R3 (Sonnet) 20,000.
const cost = (step: LadderStep) => (step.haikuOnly ? 1_000 : step.noDeep ? 5_000 : 20_000);
const input = (over: Partial<ReserveInput> = {}): ReserveInput => ({
  reservationId: RES, userId: USER, tenantId: 'b2c', kind: 'question', deep: false, costMicros: cost, ...over,
});

async function fails(p: Promise<unknown>) {
  try {
    await p;
  } catch (e) {
    return e as ProblemError;
  }
  throw new Error('expected a rejection');
}

describe('reserve', () => {
  it('locks the counters, reserves the worst case against the pool and counts the question as the system actor', async () => {
    const { s, quotas, calls } = setup();
    const r = await quotas.reserve(input({ deep: true }));
    expect(r).toMatchObject({ tier: 'paid', deep: true, amountMicros: 20_000, day: '2026-12-12', month: '2026-12-01' });
    expect(r.remaining).toEqual({ daily: 59, monthly: 999, deepDaily: 14, grading: 200 });
    expect(must(s.pools[1]).reserved).toBe(20_000);
    expect(s.day).toMatchObject({ questions: 1, deep: 1 });
    expect(calls.every((c) => c.actor.kind === 'system')).toBe(true);
    expect(must(calls.find((c) => c.text.includes('from tutor.usage_counters'))).text).toMatch(/for update/);
  });

  it('defaults an unknown user to the free tier and its pool', async () => {
    const { s, quotas } = setup({ tier: undefined });
    expect((await quotas.reserve(input())).tier).toBe('free');
    expect(must(s.pools[0]).reserved).toBe(20_000);
  });

  it('refuses a suspended user', async () => {
    const { quotas } = setup({ tier: { tier: 'paid', suspended: true } });
    expect((await fails(quotas.reserve(input()))).code).toBe('FORBIDDEN');
  });

  it.each([
    ['daily', { day: { questions: 60, deep: 0, graded: 0, spend: 0 } }, false, '2026-12-13T00:00:00.000Z'],
    ['monthly', { month: { questions: 1000, deep: 0, graded: 0, spend: 0 } }, false, '2027-01-01T00:00:00.000Z'],
    ['deep', { day: { questions: 0, deep: 15, graded: 0, spend: 0 } }, true, '2026-12-13T00:00:00.000Z'],
  ] as const)('returns 429 %s with resetsAt and reserves nothing', async (scope, patch, deep, resetsAt) => {
    const { s, quotas } = setup(patch);
    const e = await fails(quotas.reserve(input({ deep })));
    expect(e).toMatchObject({ code: 'QUOTA_EXCEEDED', status: 429, extra: { scope, resetsAt } });
    expect(s.reservations.size).toBe(0);
  });

  it('checks the monthly grading quota for AI grading', async () => {
    const { quotas } = setup({ month: { questions: 0, deep: 0, graded: 200, spend: 0 } });
    expect((await fails(quotas.reserve(input({ kind: 'grading' })))).extra).toMatchObject({ scope: 'grading' });
  });

  it('counts every answer of a grading request, refuses one that does not fit, and un-counts them on release', async () => {
    const { s, quotas } = setup({ month: { questions: 0, deep: 0, graded: 197, spend: 0 } });
    expect((await fails(quotas.reserve(input({ kind: 'grading', units: 4 })))).extra).toMatchObject({ scope: 'grading' });
    const r = await quotas.reserve(input({ kind: 'grading', units: 3 }));
    expect(r).toMatchObject({ units: 3, remaining: { grading: 0 } });
    expect(s.reservations.get(RES)?.kind).toBe('grading');
    expect(s.month).toMatchObject({ graded: 200, questions: 0 });
    await quotas.release(r);
    expect(s.month.graded).toBe(197);
  });

  it('returns 429 global at the hard cap', async () => {
    const { quotas } = setup({
      pools: [
        { tier: 'free', cap: 40, reserved: 0, spent: 40 },
        { tier: 'paid', cap: 80, reserved: 10, spent: 70 },
      ],
    });
    expect((await fails(quotas.reserve(input()))).extra).toMatchObject({ scope: 'global' });
  });

  it('returns 503 TUTOR_UNAVAILABLE, not 429, when even Haiku-R1 does not fit the tier pool', async () => {
    const { s, quotas } = setup({
      pools: [
        { tier: 'free', cap: 40_000_000, reserved: 0, spent: 0 },
        { tier: 'paid', cap: 80_000_000, reserved: 0, spent: 80_000_000 },
      ],
    });
    expect((await fails(quotas.reserve(input()))).code).toBe('TUTOR_UNAVAILABLE');
    expect(s.day.questions).toBe(0);
  });

  it('degrades a nearly full tier pool to Haiku-R1 instead of 429 and does not count deep', async () => {
    const { s, quotas } = setup({
      pools: [
        { tier: 'free', cap: 40_000_000, reserved: 0, spent: 0 },
        { tier: 'paid', cap: 80_000_000, reserved: 0, spent: 79_996_000 },
      ],
    });
    const r = await quotas.reserve(input({ deep: true }));
    expect(r.step).toMatchObject({ haikuOnly: true, reason: 'pool100' });
    expect(r).toMatchObject({ deep: false, amountMicros: 1_000 });
    expect(s.day.deep).toBe(0);
  });

  it('fails closed when there is no pool for the month', async () => {
    const { quotas } = setup({ pools: [] });
    expect((await fails(quotas.reserve(input()))).code).toBe('TUTOR_UNAVAILABLE');
  });

  it('retries a serialization conflict with jittered backoff', async () => {
    const { quotas, sleeps } = setup({ conflicts: 2 });
    await quotas.reserve(input());
    expect(sleeps).toEqual([50, 100]);
  });

  it('returns 503 TUTOR_BUSY, never 429, after 3 failed retries', async () => {
    const { s, quotas, sleeps } = setup({ conflicts: 10 });
    const e = await fails(quotas.reserve(input()));
    expect(e).toMatchObject({ code: 'TUTOR_BUSY', status: 503, retryAfterSec: 2 });
    expect(sleeps).toHaveLength(3);
    expect(s.reservations.size).toBe(0);
  });

  it('fails closed with TUTOR_UNAVAILABLE when the database is down', async () => {
    const { quotas } = setup({ dbDown: true });
    expect((await fails(quotas.reserve(input()))).code).toBe('TUTOR_UNAVAILABLE');
  });

  it('rejects a cost callback that does not give a finite amount (fail closed)', async () => {
    const { s, quotas } = setup();
    expect((await fails(quotas.reserve(input({ costMicros: () => Number.NaN })))).code).toBe('TUTOR_UNAVAILABLE');
    expect(s.reservations.size).toBe(0);
  });
});

describe('settle and release', () => {
  it('settles the actual cost into the pool and the user spend once, even when retried', async () => {
    const { s, quotas } = setup();
    const r = await quotas.reserve(input());
    await quotas.settle(r, 1234.2);
    await quotas.settle(r, 1234.2);
    expect(s.pools[1]).toMatchObject({ reserved: 0, spent: 1235 });
    expect(s.month.spend).toBe(1235);
  });

  it('runs `also` first, in the same transaction as the spend, and returns its result', async () => {
    const { s, quotas, calls } = setup();
    const r = await quotas.reserve(input());
    const from = calls.length;
    expect(await quotas.settle(r, 500, async (tx) => (await tx.query('select also'), 'saved'))).toBe('saved');
    const texts = calls.slice(from).map((c) => c.text);
    expect(texts.slice(0, 2)).toEqual([expect.stringMatching(/^set local lock_timeout/), 'select also']);
    expect(texts.slice(1).some((t) => t.startsWith('set local'))).toBe(false);
    expect(texts.at(-1)).toContain('tutor.settle_spend');
    expect(must(s.pools[1])).toMatchObject({ reserved: 0, spent: 500 });
  });

  it('settles nothing when `also` fails, so the reservation stays open for the sweep', async () => {
    const { s, quotas } = setup();
    const r = await quotas.reserve(input());
    const e = await fails(quotas.settle(r, 500, async () => { throw new Error('outbox down'); }));
    expect(e.code).toBe('TUTOR_UNAVAILABLE');
    expect(must(s.pools[1])).toMatchObject({ reserved: 20_000, spent: 0 });
    expect(must(s.reservations.get(RES)).status).toBe('reserved');
  });

  it('charges the reserved worst case when the call ended without usage', async () => {
    const { s, quotas } = setup();
    const r = await quotas.reserve(input());
    await quotas.settle(r, undefined);
    expect(must(s.pools[1]).spent).toBe(20_000);
  });

  it('releases the headroom and un-counts the question, once', async () => {
    const { s, quotas } = setup();
    const r = await quotas.reserve(input({ deep: true }));
    await quotas.release(r);
    await quotas.release(r);
    expect(must(s.pools[1]).reserved).toBe(0);
    expect(s.day).toMatchObject({ questions: 0, deep: 0 });
  });

  it('does not release a settled reservation', async () => {
    const { s, quotas } = setup();
    const r = await quotas.reserve(input());
    await quotas.settle(r, 500);
    await quotas.release(r);
    expect(s.day.questions).toBe(1);
    expect(must(s.reservations.get(RES)).status).toBe('settled');
  });

  it('still settles a reservation the sweep already released (Bedrock was paid)', async () => {
    const { s, quotas } = setup();
    const r = await quotas.reserve(input());
    must(s.reservations.get(RES)).status = 'released';
    must(s.pools[1]).reserved = 0;
    must(s.reservations.get(RES)).amount = 0;
    await quotas.settle(r, 700);
    expect(must(s.pools[1]).spent).toBe(700);
  });
});
