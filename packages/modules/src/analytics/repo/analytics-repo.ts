import type { Sql } from '@qmath/events';
import type { Consent, RawEvent } from '../domain/ingest.js';

/** Pseudonym of every anonymous beacon event: a fixed nil UUID, so no row links to a person (api.md §4.5). */
export const ANONYMOUS_PSEUDO_ID = '00000000-0000-0000-0000-000000000000';

export interface UserState {
  consent: Consent | undefined;
  tombstoned: boolean;
}

export async function userState(tx: Sql, userId: string): Promise<UserState> {
  const { rows } = await tx.query<{ analytics: boolean | null; device_signals: boolean | null; tombstoned: boolean }>(
    `select c.analytics, c.device_signals, exists (select 1 from analytics.tombstones t where t.user_id = $1) as tombstoned
       from (select 1) one left join analytics.consent c on c.user_id = $1`,
    [userId],
  );
  const row = rows[0];
  const consent = row && row.analytics !== null ? { analytics: row.analytics, deviceSignals: row.device_signals === true } : undefined;
  return { consent, tombstoned: row?.tombstoned === true };
}

/**
 * The user's pseudonym, created on first use (README §11.3), never for a tombstoned user: that would re-link an erased
 * user. Two statements so a concurrent first insert is seen.
 */
export async function pseudonym(tx: Sql, userId: string, tenantId: string): Promise<string> {
  await tx.query(
    `insert into analytics.pseudonyms (user_id, tenant_id)
     select $1, $2 where not exists (select 1 from analytics.tombstones where user_id = $1)
     on conflict (user_id) do nothing`,
    [userId, tenantId],
  );
  const { rows } = await tx.query<{ pseudo_id: string }>(
    'select pseudo_id from analytics.pseudonyms where user_id = $1 and not exists (select 1 from analytics.tombstones where user_id = $1)',
    [userId],
  );
  const row = rows[0];
  if (!row) throw new Error('no pseudonym: the user is erased');
  return row.pseudo_id;
}

/**
 * Inserts the rows the column checks accept and returns how many. The size filter uses the uncompressed jsonb size, never
 * smaller than the stored size the check measures, so one oversized event cannot fail the batch.
 */
export async function insertEvents(tx: Sql, pseudoId: string, tenantId: string, rows: readonly RawEvent[]): Promise<number> {
  if (rows.length === 0) return 0;
  const { rows: inserted } = await tx.query(
    `insert into analytics.events_raw
       (event_id, pseudo_id, tenant_id, category, name, session_id, course_id, lesson_id, props, device, occurred_at)
     select e.event_id, $1, $2, e.category, e.name, e.session_id, e.course_id, e.lesson_id, e.props, e.device, e.occurred_at
       from jsonb_to_recordset($3::jsonb) as e(event_id text, category text, name text, session_id text, course_id text,
            lesson_id text, props jsonb, device jsonb, occurred_at timestamptz)
      where pg_column_size(e.props) <= 8192 and (e.device is null or pg_column_size(e.device) <= 4096)
     returning 1`,
    [pseudoId, tenantId, JSON.stringify(rows)],
  );
  return inserted.length;
}

export async function healthProbe(tx: Sql): Promise<void> {
  await tx.query('select 1 from analytics.pseudonyms limit 1');
}
