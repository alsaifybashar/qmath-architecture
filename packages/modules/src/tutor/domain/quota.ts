/** Quotas, soft caps and the spend ladders of README §5.4 (ADR-0015, ADR-0035). Money is integer micro-USD. */
export type PoolTier = 'free' | 'paid';

export const LIMITS = {
  free: { day: 10, deepDay: 1, month: 100, deepMonth: 10, grading: 10, softCapMicros: 300_000 },
  paid: { day: 60, deepDay: 15, month: 1000, deepMonth: 50, grading: 200, softCapMicros: 1_500_000 },
} as const;

export interface Counter {
  questions: number;
  deep: number;
  graded: number;
  spend_micros: number | string;
}

export interface Pool {
  tier: PoolTier;
  cap_micros: number | string;
  reserved_micros: number | string;
  spent_micros: number | string;
}

const ZERO: Counter = { questions: 0, deep: 0, graded: 0, spend_micros: 0 };

// shortcut: windows are UTC days and months; move to Europe/Stockholm with TUT-04 if the counters do.
export function windowStarts(now: Date): { day: string; month: string } {
  const day = now.toISOString().slice(0, 10);
  return { day, month: `${day.slice(0, 8)}01` };
}

function nextWindows(now: Date): { day: string; month: string } {
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth();
  return {
    day: new Date(Date.UTC(y, m, now.getUTCDate() + 1)).toISOString().replace('.000', ''),
    month: new Date(Date.UTC(y, m + 1, 1)).toISOString().replace('.000', ''),
  };
}

/** Share of the cap in flight or spent; a missing or zero cap counts as full (fail closed). */
function used(pools: Pool[]): number {
  const cap = pools.reduce((s, p) => s + Number(p.cap_micros), 0);
  const taken = pools.reduce((s, p) => s + Number(p.spent_micros) + Number(p.reserved_micros), 0);
  return cap > 0 ? taken / cap : 1;
}

/** cap85 and cap95 are api.md §5's names; the 70 % step is an operator alarm only, so students see `normal`. */
export function globalState(pools: Pool[]): 'normal' | 'cap85' | 'cap95' | 'cap100' {
  const u = used(pools);
  return u >= 1 ? 'cap100' : u >= 0.95 ? 'cap95' : u >= 0.85 ? 'cap85' : 'normal';
}

export function poolState(pools: Pool[], tier: PoolTier): 'normal' | 'pool85' | 'pool100' {
  const u = used(pools.filter((p) => p.tier === tier));
  return u >= 1 ? 'pool100' : u >= 0.85 ? 'pool85' : 'normal';
}

/** GET /v1/quota body (api.md §4.4). */
export function quotaView(tier: PoolTier, day: Counter | undefined, month: Counter | undefined, pools: Pool[], now: Date) {
  const limits = LIMITS[tier];
  const d = day ?? ZERO;
  const m = month ?? ZERO;
  const resets = nextWindows(now);
  return {
    tier: tier === 'paid' ? 'premium' : 'free',
    daily: { used: d.questions, limit: limits.day, deepUsed: d.deep, deepLimit: limits.deepDay, resetsAt: resets.day },
    monthly: { used: m.questions, limit: limits.month, deepUsed: m.deep, deepLimit: limits.deepMonth, resetsAt: resets.month },
    grading: { used: m.graded, limit: limits.grading },
    globalState: globalState(pools),
    poolState: poolState(pools, tier),
    spendSoftCapReached: Number(m.spend_micros) >= limits.softCapMicros,
  };
}
