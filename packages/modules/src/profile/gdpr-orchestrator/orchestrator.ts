import { buildEnvelope, writeOutbox, type Sql } from '@qmath/events';
import type { ModuleDb } from '../../db.js';
import type { ErasureLedger } from './ledger.js';

const SYSTEM = { kind: 'system' } as const;
const STALE_HOURS = 72;
const DEADLINE_ALERT_DAYS = 20;

/** RFC 3339 UTC without milliseconds. */
const iso = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, 'Z');

export interface ErasureCompleted {
  erasureRequestId: string;
  userId: string;
  module: string;
}

/**
 * Records one participant's gdpr.erasure.completed. Idempotent: a repeat adds nothing. An event for an unknown,
 * finished or non-participating tracker is ignored. Returns 'ready' once every participant is done.
 */
export async function recordErasureCompleted(tx: Sql, e: ErasureCompleted): Promise<'pending' | 'ready' | 'ignored'> {
  const { rows } = await tx.query<{ done: boolean }>(
    `update profile.dsr
        set completed_participants = array(select distinct unnest(completed_participants || $3::text) order by 1),
            updated_at = now()
      where request_id = $1 and user_id = $2 and kind = 'erasure' and status = 'IN_PROGRESS' and $3 = any (participants)
      returning participants <@ completed_participants as done`,
    [e.erasureRequestId, e.userId, e.module],
  );
  const row = rows[0];
  if (!row) return 'ignored';
  return row.done ? 'ready' : 'pending';
}

export interface FinalizeDeps {
  db: ModuleDb;
  ledger: ErasureLedger;
  now?: () => Date;
}

/**
 * Finalises an erasure every participant has acknowledged, in the order events.md §6.1 fixes:
 * 1. delete the profile module's rows; 2. write the ledger (fail closed: no ledger, no finalisation);
 * 3. in one transaction: profile.erased, the profile tombstone, the Supabase Auth user (last), COMPLETED and
 * user.erasure.finalized. Every step is idempotent, so a failed run is retried from the start by the hourly check.
 */
export async function finalizeErasure(deps: FinalizeDeps, erasureRequestId: string): Promise<'finalized' | 'not-ready'> {
  const now = deps.now ?? (() => new Date());
  const tracker = await deps.db.run(SYSTEM, async (tx) => {
    const { rows } = await tx.query<{ user_id: string; tenant_id: string; participants: string[]; ready: boolean }>(
      `select user_id, tenant_id, participants, participants <@ completed_participants as ready
         from profile.dsr where request_id = $1 and kind = 'erasure' and status = 'IN_PROGRESS'`,
      [erasureRequestId],
    );
    const row = rows[0];
    if (!row?.ready) return undefined;
    await tx.query('select profile.erase_user_rows($1)', [erasureRequestId]);
    return row;
  });
  if (!tracker) return 'not-ready';

  const erasedAt = now();
  await deps.ledger.put({
    erasureRequestId,
    qmathUserId: tracker.user_id,
    erasedAt: iso(erasedAt),
    stores: ['profile', ...tracker.participants],
  });

  await deps.db.run(SYSTEM, async (tx) => {
    const userId = tracker.user_id;
    await tx.query(
      `insert into profile.erased (user_id, tenant_id, erasure_request_id) values ($1, $2, $3) on conflict (user_id) do nothing`,
      [userId, tracker.tenant_id, erasureRequestId],
    );
    await tx.query(
      'insert into profile.tombstones (user_id, tenant_id) values ($1, $2) on conflict (user_id) do nothing',
      [userId, tracker.tenant_id],
    );
    await tx.query('select profile.delete_auth_user($1)', [userId]);
    const { rows } = await tx.query(
      `update profile.dsr set status = 'COMPLETED', updated_at = now()
        where request_id = $1 and status = 'IN_PROGRESS' returning request_id`,
      [erasureRequestId],
    );
    if (rows.length > 0) {
      await writeOutbox(
        tx,
        'profile',
        buildEnvelope(
          'profile',
          'user.erasure.finalized',
          { erasureRequestId, userId, finalizedAt: iso(erasedAt) },
          { correlationId: erasureRequestId, occurredAt: erasedAt },
        ),
      );
    }
  });
  return 'finalized';
}

export interface TrackerAlert {
  requestId: string;
  kind: 'export' | 'erasure';
  reason: 'pending-72h' | 'deadline-day-20' | 'finalization-failed';
  missing: string[];
}

/**
 * gdpr-tracker-check (hourly): retries finalisation of erasures that are ready, then reports trackers pending for
 * more than 72 h and erasures still open 20 days after the request (30-day legal deadline). Alerts carry IDs only.
 */
export async function checkTrackers(
  deps: FinalizeDeps & { alert: (alert: TrackerAlert) => void },
): Promise<{ finalized: number; alerts: number }> {
  const ready = await deps.db.run(SYSTEM, async (tx) => {
    const { rows } = await tx.query<{ request_id: string }>(
      `select request_id from profile.dsr
        where kind = 'erasure' and status = 'IN_PROGRESS' and participants <@ completed_participants
        order by updated_at limit 100`,
    );
    return rows.map((r) => r.request_id);
  });
  let finalized = 0;
  for (const id of ready) {
    try {
      if ((await finalizeErasure(deps, id)) === 'finalized') finalized += 1;
    } catch {
      deps.alert({ requestId: id, kind: 'erasure', reason: 'finalization-failed', missing: [] });
    }
  }

  const stale = await deps.db.run(SYSTEM, async (tx) => {
    const { rows } = await tx.query<{ request_id: string; kind: 'export' | 'erasure'; missing: string[]; deadline: boolean }>(
      `select request_id, kind,
              array(select unnest(participants) except select unnest(completed_participants) order by 1) as missing,
              (kind = 'erasure' and created_at < now() - make_interval(days => $2)) as deadline
         from profile.dsr
        where (status in ('PENDING', 'PROCESSING', 'IN_PROGRESS') and updated_at < now() - make_interval(hours => $1))
           or (kind = 'erasure' and status in ('GRACE', 'IN_PROGRESS') and created_at < now() - make_interval(days => $2))
        order by created_at limit 500`,
      [STALE_HOURS, DEADLINE_ALERT_DAYS],
    );
    return rows;
  });
  for (const r of stale) {
    deps.alert({ requestId: r.request_id, kind: r.kind, reason: r.deadline ? 'deadline-day-20' : 'pending-72h', missing: r.missing });
  }
  return { finalized, alerts: stale.length };
}
