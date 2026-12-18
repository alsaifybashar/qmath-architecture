import { hasAdminGroup } from '@qmath/authz';
import type { AdminGroup, AdminIdentity } from '@qmath/authz';
import type { AdminComponents } from '@qmath/contracts/api';
import { problems } from '@qmath/server';
import { z } from 'zod';
import type { ModuleDb } from '../../db.js';
import { emitCapChanged } from '../events/producers.js';
import type { Tier } from '../quotas/ladder.js';
import { DEFAULT_QUOTAS, quotasFor } from '../quotas/limits.js';
import type { TierQuotas } from '../quotas/limits.js';

export type AiLimits = AdminComponents['schemas']['AiLimits'];

/**
 * Tutor operations for the admin app (api.md §4.11), called only by `/api/admin/v1/ai/*` route handlers inside the admin
 * module's `withAdmin` (token, `aal2`, step-up, intent audit). Each operation checks the role again, so a student
 * identity is refused here too.
 */
export interface TutorAdminPort {
  /** `GET /v1/ai/spend-cap`: the newest `tutor.ai_limits` version, in USD. */
  getSpendCap(admin: AdminIdentity): Promise<AiLimits>;
  /** `PUT /v1/ai/spend-cap` (the RB-06 override): a new version, this month's pool caps, and `ai.cap.changed`. */
  putSpendCap(admin: AdminIdentity, input: unknown, ctx: { correlationId: string }): Promise<AiLimits>;
  /** The admin module's `AiSpendPort` (`GET /v1/costs`): settled spend and cap of the month of `now`, in USD. */
  monthToDate(now: Date): Promise<{ spent: number; cap: number }>;
}

const SUPER: readonly AdminGroup[] = ['admin-super'];
const TIERS: readonly Tier[] = ['free', 'paid'];
const QUOTA_KEYS = Object.keys(DEFAULT_QUOTAS.free).filter((k) => k !== 'softCapMicros') as (keyof TierQuotas)[];
const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const system = { kind: 'system' } as const;

const usd = z.number().finite().min(0).max(100_000);
const inputSchema = z.strictObject({
  globalCap: usd,
  pools: z.strictObject({ free: usd, paid: usd }),
  // Flat `<tier>.<quota>` keys, for example `paid.deepMonthly`; a key left out keeps the README default.
  tierQuotas: z.partialRecord(z.enum(TIERS.flatMap((t) => QUOTA_KEYS.map((k) => `${t}.${k}`)) as [string, ...string[]]), z.int().min(0).max(100_000)),
  perUserSoftCap: usd,
  perUserSoftCaps: z.strictObject({ free: usd, paid: usd }).optional(),
});

const toMicros = (value: number) => Math.round(value * 1_000_000);
const toUsd = (micros: number | string) => Number(micros) / 1_000_000;

interface LimitsRow {
  version: number;
  global_cap_micros: string;
  free_pool_micros: string;
  paid_pool_micros: string;
  quotas: unknown;
  soft_caps: unknown;
}

function assertSuper(admin: AdminIdentity): void {
  if (!ULID.test(admin?.adminId) || !Array.isArray(admin.groups) || !hasAdminGroup(admin, SUPER)) throw problems.forbidden();
}

function toLimits(row: LimitsRow | undefined): AiLimits {
  const tierQuotas: Record<string, number> = {};
  const soft = {} as Record<Tier, number>;
  for (const t of TIERS) {
    const q = quotasFor(t, row);
    for (const k of QUOTA_KEYS) tierQuotas[`${t}.${k}`] = q[k];
    soft[t] = toUsd(q.softCapMicros);
  }
  // No version yet means no cap: nothing may be spent (the reservation fails closed the same way).
  return {
    globalCap: toUsd(row?.global_cap_micros ?? 0),
    pools: { free: toUsd(row?.free_pool_micros ?? 0), paid: toUsd(row?.paid_pool_micros ?? 0) },
    tierQuotas,
    perUserSoftCap: soft.paid,
    perUserSoftCaps: soft,
  };
}

export function createTutorAdmin(deps: { db: ModuleDb }): TutorAdminPort {
  const { db } = deps;
  const newest = 'select version, global_cap_micros, free_pool_micros, paid_pool_micros, quotas, soft_caps from tutor.ai_limits order by version desc limit 1';

  return {
    async getSpendCap(admin) {
      assertSuper(admin);
      return toLimits(await db.run(system, async (tx) => (await tx.query<LimitsRow>(newest)).rows[0]));
    },

    async putSpendCap(admin, input, ctx) {
      assertSuper(admin);
      const parsed = inputSchema.safeParse(input);
      if (!parsed.success) throw problems.validationFailed(parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
      const body = parsed.data;
      const pools = { free: toMicros(body.pools.free), paid: toMicros(body.pools.paid) };
      const cap = toMicros(body.globalCap);
      // ADR-0035: the global cap is always the sum of the pools (the table enforces it too).
      if (cap !== pools.free + pools.paid) throw problems.validationFailed([{ path: 'globalCap', message: 'Must equal the sum of the pool caps' }]);
      const quotas: Record<string, Record<string, number>> = { free: {}, paid: {} };
      for (const [key, value] of Object.entries(body.tierQuotas) as [string, number][]) {
        const [tier, name] = key.split('.') as [Tier, string];
        (quotas[tier] as Record<string, number>)[name] = value;
      }

      try {
        const row = await db.run(system, async (tx) => {
          // No row lock (qm_tutor has no UPDATE on the history table): a concurrent override loses on the version key.
          const old = (await tx.query<LimitsRow>(newest)).rows[0];
          // perUserSoftCaps wins; the deprecated single perUserSoftCap is the paid cap and keeps the free one as it was.
          const softCaps = body.perUserSoftCaps
            ? { free: toMicros(body.perUserSoftCaps.free), paid: toMicros(body.perUserSoftCaps.paid) }
            : { ...(old?.soft_caps as Record<string, number> | null), paid: toMicros(body.perUserSoftCap) };
          const { rows } = await tx.query<LimitsRow>(
            `insert into tutor.ai_limits (version, global_cap_micros, free_pool_micros, paid_pool_micros, quotas, soft_caps, reason, created_by)
             values ($1, $2, $3, $4, $5, $6, 'Admin override: PUT /v1/ai/spend-cap', $7)
             returning version, global_cap_micros, free_pool_micros, paid_pool_micros, quotas, soft_caps`,
            [(old?.version ?? 0) + 1, cap, pools.free, pools.paid, JSON.stringify(quotas), JSON.stringify(softCaps), admin.adminId],
          );
          // The new caps apply to this month's pools at once; spend already in them stays.
          const { rows: month } = await tx.query<{ month: string }>(
            `insert into tutor.spend_pools (month, tier, cap_micros, limits_version)
             values (date_trunc('month', now()), 'free', $1, $3), (date_trunc('month', now()), 'paid', $2, $3)
             on conflict (month, tier) do update set cap_micros = excluded.cap_micros, limits_version = excluded.limits_version
             returning to_char(month, 'YYYY-MM') as month`,
            [pools.free, pools.paid, (old?.version ?? 0) + 1],
          );
          await emitCapChanged(
            tx,
            {
              month: month[0]?.month ?? '',
              oldCapUsd: toUsd(old?.global_cap_micros ?? 0),
              newCapUsd: toUsd(cap),
              pools: { free: toUsd(pools.free), paid: toUsd(pools.paid) },
              actorAdminId: admin.adminId,
            },
            { correlationId: ctx.correlationId },
          );
          // Parked grading with headroom under the new caps goes back now; this re-drive does not count toward the 7 (ADR-0047).
          await tx.query('select tutor.redrive_pending_ai()');
          return rows[0];
        });
        return toLimits(row);
      } catch (error) {
        // Two overrides at once: the second loses the version race and may retry on the new state.
        if ((error as { code?: string }).code === '23505') throw problems.conflict({ cause: error });
        throw error;
      }
    },

    async monthToDate(now) {
      const { rows } = await db.run(system, (tx) =>
        tx.query<{ spent: string; cap: string }>(
          `select coalesce(sum(spent_micros), 0)::text as spent, coalesce(sum(cap_micros), 0)::text as cap
             from tutor.spend_pools where month = date_trunc('month', $1::timestamptz)::date`,
          [now.toISOString()],
        ),
      );
      return { spent: toUsd(rows[0]?.spent ?? 0), cap: toUsd(rows[0]?.cap ?? 0) };
    },
  };
}
