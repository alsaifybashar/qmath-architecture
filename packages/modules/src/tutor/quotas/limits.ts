import type { Tier } from './ladder.js';

export interface TierQuotas {
  daily: number;
  monthly: number;
  deepDaily: number;
  deepMonthly: number;
  grading: number;
  /** Per-user monthly spend soft cap in micro-USD; past it the user is Haiku-only. */
  softCapMicros: number;
}

// README §5.4 and ADR-0035 (paid deep launches at 50/month).
export const DEFAULT_QUOTAS: Readonly<Record<Tier, TierQuotas>> = {
  free: { daily: 10, monthly: 100, deepDaily: 1, deepMonthly: 10, grading: 10, softCapMicros: 300_000 },
  paid: { daily: 60, monthly: 1000, deepDaily: 15, deepMonthly: 50, grading: 200, softCapMicros: 1_500_000 },
};

const KEYS = Object.keys(DEFAULT_QUOTAS.free) as (keyof TierQuotas)[];

/**
 * The tier's quotas from the newest `tutor.ai_limits` row: `quotas.<tier>.<key>` and `soft_caps.<tier>` (micro-USD)
 * override the defaults. A missing or malformed value keeps the default.
 */
export function quotasFor(tier: Tier, row: { quotas: unknown; soft_caps: unknown } | undefined): TierQuotas {
  const out = { ...DEFAULT_QUOTAS[tier] };
  const over = (row?.quotas as Record<string, Record<string, unknown>> | null | undefined)?.[tier];
  for (const k of KEYS) {
    const v = over?.[k];
    if (typeof v === 'number' && Number.isInteger(v) && v >= 0) out[k] = v;
  }
  const soft = (row?.soft_caps as Record<string, unknown> | null | undefined)?.[tier];
  if (typeof soft === 'number' && Number.isInteger(soft) && soft >= 0) out.softCapMicros = soft;
  return out;
}
