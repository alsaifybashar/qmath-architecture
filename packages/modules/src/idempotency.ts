import type { Sql } from '@qmath/events';
import type { HttpResult, IdempotencyRecord, IdempotencyStore } from '@qmath/server';
import type { ModuleKey } from './index.js';
import type { ModuleDb } from './db.js';

interface Row {
  status: IdempotencyRecord['status'];
  body_hash: string;
  result: HttpResult | null;
  expires_ms: string;
}

const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

/** The caller's qmathUserId when the runner's scope is one (student routes pass `qm:uid` as the scope). */
export function userIdOfScopedKey(scopedKey: string): string | null {
  const scope = scopedKey.slice(0, scopedKey.indexOf('#'));
  return ULID.test(scope) ? scope : null;
}

/** For a module's `user.deleted` handler: stored responses can hold the user's data. */
export async function eraseIdempotencyKeys(tx: Sql, module: ModuleKey, userId: string): Promise<number> {
  const { rows } = await tx.query<{ n: number }>(
    `with gone as (delete from "${module}".idempotency_keys where user_id = $1 returning 1) select count(*)::int as n from gone`,
    [userId],
  );
  return rows[0]?.n ?? 0;
}

/** `IdempotencyStore` on `<module>.idempotency_keys` (api.md §2.5). Runs as system work: the scoped key holds the caller. */
export function pgIdempotencyStore(db: ModuleDb, module: ModuleKey): IdempotencyStore {
  const table = `"${module}".idempotency_keys`;
  const system = { kind: 'system' } as const;
  return {
    claim: (scopedKey, record, nowMs) =>
      db.run(system, async (tx) => {
        const inserted = await tx.query(
          `insert into ${table} (scoped_key, user_id, status, body_hash, result, expires_at)
           values ($1, $7, $2, $3, $4, to_timestamp($5 / 1000.0))
           on conflict (scoped_key) do update
             set status = excluded.status, body_hash = excluded.body_hash, result = excluded.result,
                 expires_at = excluded.expires_at, created_at = now()
             where ${table}.expires_at <= to_timestamp($6 / 1000.0)
           returning scoped_key`,
          [scopedKey, record.status, record.bodyHash, record.result ?? null, record.expiresAt, nowMs, userIdOfScopedKey(scopedKey)],
        );
        if (inserted.rows.length > 0) return undefined;
        const { rows } = await tx.query<Row>(
          `select status, body_hash, result, (extract(epoch from expires_at) * 1000)::bigint as expires_ms
           from ${table} where scoped_key = $1`,
          [scopedKey],
        );
        const row = rows[0];
        if (!row) return undefined;
        return { status: row.status, bodyHash: row.body_hash, expiresAt: Number(row.expires_ms), ...(row.result ? { result: row.result } : {}) };
      }),
    complete: (scopedKey, result, expiresAt) =>
      db.run(system, async (tx) => {
        await tx.query(
          `update ${table} set status = 'completed', result = $2, expires_at = to_timestamp($3 / 1000.0) where scoped_key = $1`,
          [scopedKey, result, expiresAt],
        );
      }),
    release: (scopedKey) =>
      db.run(system, async (tx) => {
        await tx.query(`delete from ${table} where scoped_key = $1 and status = 'in_progress'`, [scopedKey]);
      }),
  };
}
