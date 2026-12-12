import type { Sql } from '@qmath/events';
import type { CostRow } from '../domain/costs.js';

/** Totals from the first day of `now`'s UTC month up to and including its UTC date. */
export async function monthToDateCosts(tx: Sql, now: Date): Promise<CostRow[]> {
  const { rows } = await tx.query<CostRow>(
    `select source, scope, sum(amount_usd)::float8 as amount, max(created_at) as snapshot_at
     from admin.cost_snapshots
     where period_date >= date_trunc('month', $1::timestamptz at time zone 'UTC')::date
       and period_date <= ($1::timestamptz at time zone 'UTC')::date
     group by source, scope`,
    [now.toISOString()],
  );
  return rows;
}
