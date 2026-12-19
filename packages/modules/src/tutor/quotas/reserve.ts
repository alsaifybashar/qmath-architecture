import type { Sql } from '@qmath/events';
import { ProblemError, problems } from '@qmath/server';
import type { ModuleDb } from '../../db.js';
import { ladder } from './ladder.js';
import type { LadderStep, QuotaKind, Tier } from './ladder.js';
import { quotasFor } from './limits.js';

export interface ReserveInput {
  reservationId: string;
  userId: string;
  tenantId: string;
  kind: QuotaKind;
  /** The request would use R3 (mode deep or the router's choice); it counts against the deep quota. */
  deep: boolean;
  /** For grading: the answers this reservation grades, each counting against the monthly grading quota. Default 1. */
  units?: number;
  /** Worst-case cost in micro-USD of the call the ladder step allows (its `noDeep`/`haikuOnly`). */
  costMicros: (step: LadderStep) => number;
}

export interface Reservation {
  reservationId: string;
  userId: string;
  tier: Tier;
  kind: QuotaKind;
  /** R3 is allowed and was counted against the deep quota. */
  deep: boolean;
  /** Answers counted against the grading quota (0 for a question). */
  units: number;
  day: string;
  month: string;
  amountMicros: number;
  step: LadderStep;
  remaining: { daily: number; monthly: number; deepDaily: number; grading: number };
}

interface Counter {
  period: 'day' | 'month';
  period_start: string;
  questions: number;
  deep: number;
  graded: number;
  spend_micros: string | number;
}

interface Pool {
  tier: Tier;
  cap_micros: string | number;
  reserved_micros: string | number;
  spent_micros: string | number;
}

// Serialization failure, deadlock, lock timeout: the reservation lost a race, not the quota (ADR-0035).
const CONFLICTS = new Set(['40001', '40P01', '55P03']);
const RETRIES = 3;

/** `TUTOR_UNAVAILABLE` detail when the tier pool cannot take even Haiku-R1; the grader parks on it. */
export const POOL_EXHAUSTED = 'The AI spend pool for this tier is exhausted';

const nextDay = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString();
const nextMonth = (month: string) => {
  const d = new Date(`${month}T00:00:00Z`);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)).toISOString();
};

const COUNTERS = `user_id = $1 and ((period = 'day' and period_start = $2::date) or (period = 'month' and period_start = $3::date))`;

export interface QuotaOptions {
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
}

/**
 * Reserve, settle and release AI spend against the user's counters and the tier pool (README §5.4, ADR-0015,
 * ADR-0035). Every Bedrock call is preceded by `reserve`; AI accounting fails closed.
 */
export function createQuotas(db: ModuleDb, options: QuotaOptions = {}) {
  const sleep = options.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const random = options.random ?? Math.random;

  async function inTx<T>(fn: (tx: Sql) => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await db.run({ kind: 'system' }, async (tx) => {
          // Two lock waits per attempt × 4 attempts stays well inside the 10 s student route budget (ADR-0032).
          await tx.query(`set local lock_timeout = '500ms'`);
          return fn(tx);
        });
      } catch (error) {
        if (error instanceof ProblemError) throw error;
        const code = (error as { code?: string }).code;
        if (code && CONFLICTS.has(code)) {
          if (attempt < RETRIES) {
            await sleep(50 * 2 ** attempt * (0.5 + random()));
            continue;
          }
          throw problems.tutorBusy(2, { cause: error });
        }
        throw problems.tutorUnavailable({ detail: 'AI accounting is unavailable', cause: error });
      }
    }
  }

  async function reserve(input: ReserveInput): Promise<Reservation> {
    return inTx(async (tx) => {
      const { rows: tiers } = await tx.query<{ tier: Tier; suspended: boolean }>(
        'select tier, suspended from tutor.tier_projection where user_id = $1',
        [input.userId],
      );
      if (tiers[0]?.suspended) throw problems.forbidden({ detail: 'Account suspended' });
      const tier: Tier = tiers[0]?.tier ?? 'free';

      // Lock order: the user's counters, then the pool row (inside reserve_spend).
      const { rows: today } = await tx.query<{ day: string; month: string }>(
        `select current_date::text as day, date_trunc('month', current_date)::date::text as month`,
      );
      const [t] = today;
      if (!t) throw new Error('current_date query returned no row');
      const { day, month } = t;
      await tx.query(
        `insert into tutor.usage_counters (user_id, tenant_id, period, period_start)
         values ($1, $4, 'day', $2::date), ($1, $4, 'month', $3::date) on conflict do nothing`,
        [input.userId, day, month, input.tenantId],
      );
      const { rows: counters } = await tx.query<Counter>(
        `select period, period_start::text, questions, deep, graded, spend_micros from tutor.usage_counters
          where ${COUNTERS} for update`,
        [input.userId, day, month],
      );
      const d = counters.find((c) => c.period === 'day');
      const m = counters.find((c) => c.period === 'month');
      if (!d || !m) throw problems.tutorUnavailable({ detail: 'Usage counters are missing' });

      const { rows: limits } = await tx.query<{ quotas: unknown; soft_caps: unknown }>(
        'select quotas, soft_caps from tutor.ai_limits order by version desc limit 1',
      );
      const q = quotasFor(tier, limits[0]);

      const graded = input.kind === 'grading' ? (input.units ?? 1) : 0;
      if (!Number.isSafeInteger(graded) || graded < 0) throw new Error('units must be a non-negative integer');
      if (input.kind === 'grading') {
        if (m.graded + graded > q.grading) throw problems.quotaExceeded('grading', { resetsAt: nextMonth(month) });
      } else {
        if (d.questions >= q.daily) throw problems.quotaExceeded('daily', { resetsAt: nextDay(day) });
        if (m.questions >= q.monthly) throw problems.quotaExceeded('monthly', { resetsAt: nextMonth(month) });
        if (input.deep && d.deep >= q.deepDaily) throw problems.quotaExceeded('deep', { resetsAt: nextDay(day) });
        if (input.deep && m.deep >= q.deepMonthly) throw problems.quotaExceeded('deep', { resetsAt: nextMonth(month) });
      }

      // reserve_spend re-checks the tier pool under its row lock; this read only picks the ladder step.
      const { rows: pools } = await tx.query<Pool>(
        'select tier, cap_micros, reserved_micros, spent_micros from tutor.spend_pools where month = $1::date',
        [month],
      );
      const own = pools.find((p) => p.tier === tier);
      // No pool for the month means no cap was set: fail closed.
      if (!own) throw problems.tutorUnavailable({ detail: 'No AI spend pool for this month' });
      const used = (p: Pool) => Number(p.spent_micros) + Number(p.reserved_micros);
      let step = ladder({
        tier,
        kind: input.kind,
        global: { capMicros: pools.reduce((s, p) => s + Number(p.cap_micros), 0), usedMicros: pools.reduce((s, p) => s + used(p), 0) },
        pool: { capMicros: Number(own.cap_micros), usedMicros: used(own) },
        userSpendMicros: Number(m.spend_micros),
        softCapMicros: q.softCapMicros,
      });
      if (step.refuse) throw problems.quotaExceeded('global', { resetsAt: nextMonth(month) });

      const tryReserve = async (s: LadderStep) => {
        const amount = Math.max(1, Math.ceil(input.costMicros(s)));
        if (!Number.isSafeInteger(amount)) throw new Error('reservation amount is not a finite number');
        const { rows } = await tx.query<{ ok: boolean }>('select tutor.reserve_spend($1, $2, $3, $4) as ok', [
          input.reservationId, input.userId, tier, amount,
        ]);
        return rows[0]?.ok === true ? amount : undefined;
      };
      let amount = await tryReserve(step);
      if (amount === undefined && !step.haikuOnly) {
        // The pool cannot take this route's worst case: the tier drops to Haiku-R1 rather than 429 (ADR-0035).
        step = { ...step, haikuOnly: true, noDeep: true, reason: 'pool100', poolState: 'pool100' };
        amount = await tryReserve(step);
      }
      // Not 429: an exhausted tier pool is not a quota the student used up (api.md §2.3). reserve_spend cannot lend
      // the other pool's headroom, so the tier's tutor is unavailable until the cap changes.
      if (amount === undefined) throw problems.tutorUnavailable({ detail: POOL_EXHAUSTED });

      // Grading reservations must not count as the student's open tutor stream (stream pre-flight); `units` lets the
      // sweep give the answers back if the grader dies before settling.
      if (input.kind === 'grading') {
        await tx.query(`update tutor.reservations set kind = 'grading', units = $2 where reservation_id = $1`, [input.reservationId, graded]);
      }
      const deep = input.kind === 'question' && input.deep && !step.noDeep;
      const questions = input.kind === 'question' ? 1 : 0;
      await tx.query(
        `update tutor.usage_counters set questions = questions + $4, deep = deep + $5, graded = graded + $6 where ${COUNTERS}`,
        [input.userId, day, month, questions, deep ? 1 : 0, graded],
      );
      return {
        reservationId: input.reservationId,
        userId: input.userId,
        tier,
        kind: input.kind,
        deep,
        units: graded,
        day,
        month,
        amountMicros: amount,
        step,
        remaining: {
          daily: Math.max(0, Math.min(q.daily - d.questions, q.monthly - m.questions) - questions),
          monthly: Math.max(0, q.monthly - m.questions - questions),
          deepDaily: Math.max(0, Math.min(q.deepDaily - d.deep, q.deepMonthly - m.deep) - (deep ? 1 : 0)),
          grading: Math.max(0, q.grading - m.graded - graded),
        },
      };
    });
  }

  async function status(tx: Sql, reservationId: string): Promise<string | undefined> {
    const { rows } = await tx.query<{ status: string }>(
      'select status from tutor.reservations where reservation_id = $1 for update',
      [reservationId],
    );
    return rows[0]?.status;
  }

  /**
   * Records the actual cost after the call (Bedrock has been paid). Without usage (a stream cut off before its
   * metadata) the reserved worst case is charged. A retry after success is a no-op. `also` runs first in the same
   * transaction, so what the caller records commits together with the spend or not at all.
   */
  async function settle<T = void>(r: Reservation, actualMicros: number | undefined, also?: (tx: Sql) => Promise<T>): Promise<T> {
    const actual = actualMicros !== undefined && Number.isFinite(actualMicros) ? Math.max(0, Math.ceil(actualMicros)) : r.amountMicros;
    return inTx(async (tx) => {
      const out = (await also?.(tx)) as T;
      const s = await status(tx, r.reservationId);
      if (s === undefined) throw new Error(`Unknown reservation ${r.reservationId}`);
      if (s === 'settled') return out;
      // Counters before the pool row (inside settle_spend): the same lock order as reserve. Last, so the shared pool
      // row is locked only until the commit.
      await tx.query(`update tutor.usage_counters set spend_micros = spend_micros + $4 where ${COUNTERS}`, [
        r.userId, r.day, r.month, actual,
      ]);
      await tx.query('select tutor.settle_spend($1, $2)', [r.reservationId, actual]);
      return out;
    });
  }

  /**
   * Only when Bedrock certainly charged nothing (breaker open, failure before the request was sent, a 4xx or
   * throttling): frees the headroom and un-counts the question (api.md §5). Anything after the first byte settles.
   */
  async function release(r: Reservation): Promise<void> {
    await inTx(async (tx) => {
      if ((await status(tx, r.reservationId)) !== 'reserved') return;
      await tx.query(
        `update tutor.usage_counters set questions = greatest(questions - $4, 0), deep = greatest(deep - $5, 0),
           graded = greatest(graded - $6, 0) where ${COUNTERS}`,
        [r.userId, r.day, r.month, r.kind === 'question' ? 1 : 0, r.deep ? 1 : 0, r.units],
      );
      await tx.query('select tutor.release_spend($1)', [r.reservationId]);
    });
  }

  return { reserve, settle, release };
}

export type Quotas = ReturnType<typeof createQuotas>;
