import type { Sql } from '@qmath/events';
import { ladder } from '../quotas/ladder.js';
import type { Tier } from '../quotas/ladder.js';
import { quotasFor } from '../quotas/limits.js';

interface Row {
  tier: Tier | null;
  quotas: unknown;
  soft_caps: unknown;
  day: string;
  month: string;
  dq: number;
  dd: number;
  mq: number;
  md: number;
  mg: number;
  spend: string;
  cap: string;
  used: string;
  own_cap: string | null;
  own_used: string | null;
}

const iso = (d: Date) => d.toISOString().replace('.000Z', 'Z');
const nextDay = (day: string) => iso(new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000));
const nextMonth = (month: string) => {
  const d = new Date(`${month}T00:00:00Z`);
  return iso(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)));
};

/**
 * GET /v1/quota (api.md §4.4, ADR-0035): the user's counters against the tier's quotas, and the ladder the next question
 * would meet, from the same `ladder` and `quotasFor` the reservation uses. Reads only; never calls Bedrock. The tier
 * and pools are the module's own copies (system actor); every query is filtered on the caller's qmathUserId.
 */
export async function quotaView(tx: Sql, userId: string) {
  const { rows } = await tx.query<Row>(
    `with today as (select current_date as day, date_trunc('month', current_date)::date as month),
          lim as (select quotas, soft_caps from tutor.ai_limits order by version desc limit 1),
          c as (select u.* from tutor.usage_counters u, today t
                 where u.user_id = $1 and ((u.period = 'day' and u.period_start = t.day) or (u.period = 'month' and u.period_start = t.month))),
          tier as (select coalesce((select tier from tutor.tier_projection where user_id = $1), 'free') as tier),
          p as (select s.tier, s.cap_micros, s.spent_micros + s.reserved_micros as used from tutor.spend_pools s, today t where s.month = t.month)
     select tier.tier, (select quotas from lim) as quotas, (select soft_caps from lim) as soft_caps,
            t.day::text as day, t.month::text as month,
            coalesce((select questions from c where period = 'day'), 0) as dq, coalesce((select deep from c where period = 'day'), 0) as dd,
            coalesce((select questions from c where period = 'month'), 0) as mq, coalesce((select deep from c where period = 'month'), 0) as md,
            coalesce((select graded from c where period = 'month'), 0) as mg,
            coalesce((select spend_micros from c where period = 'month'), 0)::text as spend,
            coalesce((select sum(cap_micros) from p), 0)::text as cap, coalesce((select sum(used) from p), 0)::text as used,
            (select cap_micros from p where p.tier = tier.tier)::text as own_cap, (select used from p where p.tier = tier.tier)::text as own_used
       from today t, tier`,
    [userId],
  );
  const r = rows[0];
  if (!r) throw new Error('quota query returned no row');
  const tier: Tier = r.tier ?? 'free';
  const q = quotasFor(tier, { quotas: r.quotas, soft_caps: r.soft_caps });
  // No pool for the month reads as full, as the reservation fails closed.
  const step = ladder({
    tier,
    kind: 'question',
    global: { capMicros: Number(r.cap), usedMicros: Number(r.used) },
    pool: { capMicros: Number(r.own_cap ?? 0), usedMicros: Number(r.own_used ?? 0) },
    userSpendMicros: Number(r.spend),
    softCapMicros: q.softCapMicros,
  });
  return {
    tier: tier === 'paid' ? 'premium' : 'free',
    daily: { used: r.dq, limit: q.daily, deepUsed: r.dd, deepLimit: q.deepDaily, resetsAt: nextDay(r.day) },
    monthly: { used: r.mq, limit: q.monthly, deepUsed: r.md, deepLimit: q.deepMonthly, resetsAt: nextMonth(r.month) },
    grading: { used: r.mg, limit: q.grading, resetsAt: nextMonth(r.month) },
    globalState: step.globalState,
    poolState: step.poolState,
    spendSoftCapReached: step.spendSoftCapReached,
  };
}
