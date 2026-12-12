import { ulid } from '@qmath/server';
import { MODULES } from '../../index.js';
import type { ModuleDb } from '../../db.js';

export type CostSourceName = 'vercel' | 'supabase' | 'bedrock' | 'other';

/** One day's cost for a scope: `total` for the vendor, or a module name when the vendor can attribute it. */
export interface CostLine {
  scope: string;
  amountUsd: number;
}

/** A vendor billing API. `daily` returns the cost of one UTC day (`YYYY-MM-DD`) and honours `signal`. */
export interface CostSource {
  name: CostSourceName;
  daily(day: string, signal: AbortSignal): Promise<CostLine[]>;
}

export interface SourceOutcome {
  source: CostSourceName;
  status: 'ok' | 'failed';
  lines: number;
  error?: string;
}

export interface SnapshotResult {
  day: string;
  sources: SourceOutcome[];
}

export interface SnapshotOptions {
  now?: Date;
  attempts?: number;
  timeoutMs?: number;
  backoffMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

/** numeric(12, 4) in admin.cost_snapshots. */
const MAX_AMOUNT_USD = 99_999_999.9999;

class InvalidCostData extends Error {}

/** A source failure whose message is safe to log: a status code or a format problem, never a token or a body. */
export class CostSourceError extends Error {
  override name = 'CostSourceError';
}

/** The last complete UTC day before `now`: vendors bill in UTC and finish a day some hours after it ends. */
export function snapshotDay(now: Date): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 1)).toISOString().slice(0, 10);
}

/** Sums lines per scope and rejects anything that does not fit the table, so a bad vendor reply writes nothing. */
export function normaliseLines(lines: readonly CostLine[]): Map<string, number> {
  const byScope = new Map<string, number>();
  for (const { scope, amountUsd } of lines) {
    if (scope !== 'total' && !(MODULES as readonly string[]).includes(scope)) throw new InvalidCostData(`unknown scope "${scope}"`);
    if (!Number.isFinite(amountUsd) || amountUsd < 0) throw new InvalidCostData(`invalid amount for "${scope}"`);
    byScope.set(scope, (byScope.get(scope) ?? 0) + amountUsd);
  }
  for (const [scope, amount] of byScope) {
    if (amount > MAX_AMOUNT_USD) throw new InvalidCostData(`amount out of range for "${scope}"`);
  }
  return byScope;
}

async function fetchWithRetry(source: CostSource, day: string, opts: Required<Omit<SnapshotOptions, 'now'>>): Promise<CostLine[]> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await source.daily(day, AbortSignal.timeout(opts.timeoutMs));
    } catch (error) {
      if (attempt >= opts.attempts) throw error;
      await opts.sleep(opts.backoffMs * 2 ** (attempt - 1));
    }
  }
}

/**
 * The daily `cost-snapshot` job (README §7, 07:00): yesterday's cost from each vendor into `admin.cost_snapshots`.
 * Sources run in parallel and fail alone: one vendor's outage or bad reply leaves the others' rows written. A rerun for
 * the same day replaces that day's amounts (upsert on period_date, source, scope), so retrying the job is safe.
 * Defaults keep the worst case (3 x 6 s + 1.5 s backoff) inside the admin route budget of 25 s (ADR-0032 intent).
 */
export async function runCostSnapshot(db: ModuleDb, sources: readonly CostSource[], options: SnapshotOptions = {}): Promise<SnapshotResult> {
  const day = snapshotDay(options.now ?? new Date());
  const opts = {
    attempts: options.attempts ?? 3,
    timeoutMs: options.timeoutMs ?? 6_000,
    backoffMs: options.backoffMs ?? 500,
    sleep: options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))),
  };
  const outcomes = await Promise.all(
    sources.map(async (source): Promise<SourceOutcome> => {
      try {
        const byScope = normaliseLines(await fetchWithRetry(source, day, opts));
        await db.run({ kind: 'system' }, async (tx) => {
          for (const [scope, amount] of byScope) {
            await tx.query(
              `insert into admin.cost_snapshots (snapshot_id, period_date, source, scope, amount_usd) values ($1, $2, $3, $4, $5)
               on conflict (period_date, source, scope) do update set amount_usd = excluded.amount_usd, created_at = now()`,
              [ulid(), day, source.name, scope, amount.toFixed(4)],
            );
          }
        });
        return { source: source.name, status: 'ok', lines: byScope.size };
      } catch (error) {
        // Logged by the caller; the message names the failure, never a token or a response body.
        const reason =
          error instanceof InvalidCostData ? `invalid: ${error.message}`
          : error instanceof CostSourceError ? error.message
          : error instanceof Error ? error.name
          : 'Error';
        return { source: source.name, status: 'failed', lines: 0, error: reason };
      }
    }),
  );
  return { day, sources: outcomes };
}
