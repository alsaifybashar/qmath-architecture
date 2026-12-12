import type { AdminComponents } from '@qmath/contracts/api';
import { MODULES } from '../../index.js';

export type Costs = AdminComponents['schemas']['Costs'];
type CostLine = AdminComponents['schemas']['CostLine'];

/** Month-to-date totals of `admin.cost_snapshots` per source and scope (`total` or a module name). */
export interface CostRow {
  source: string;
  scope: string;
  amount: number;
  snapshot_at: Date | string | null;
}

const round4 = (n: number): number => Math.round(n * 10_000) / 10_000;
const byAmountThenKey = (a: CostLine, b: CostLine): number => b.amount - a.amount || a.key.localeCompare(b.key);

function lines(totals: Map<string, number>): CostLine[] {
  return [...totals].map(([key, amount]) => ({ key, amount: round4(amount) })).sort(byAmountThenKey);
}

/**
 * `byService` sums the `total` rows per vendor (vercel, supabase, bedrock, other) and `byModule` the rows scoped to a
 * module. The two views never add into each other, so a snapshot that has both does not count twice. The snapshots
 * carry no account dimension, so `byAccount` is empty.
 */
export function buildCosts(rows: readonly CostRow[], aiSpend: { spent: number; cap: number }): Costs {
  const byService = new Map<string, number>();
  const byModule = new Map<string, number>();
  let snapshotAt: number | undefined;
  for (const row of rows) {
    const target = row.scope === 'total' ? byService : (MODULES as readonly string[]).includes(row.scope) ? byModule : undefined;
    const key = row.scope === 'total' ? row.source : row.scope;
    if (target === undefined) continue;
    target.set(key, (target.get(key) ?? 0) + Number(row.amount));
    if (row.snapshot_at !== null) snapshotAt = Math.max(snapshotAt ?? 0, new Date(row.snapshot_at).getTime());
  }
  return {
    byService: lines(byService),
    byModule: lines(byModule),
    byAccount: [],
    aiSpend: { spent: aiSpend.spent, cap: aiSpend.cap },
    ...(snapshotAt === undefined ? {} : { snapshotAt: new Date(snapshotAt).toISOString() }),
  };
}
