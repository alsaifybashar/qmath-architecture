import { buildEnvelope, writeOutbox, type Sql } from '@qmath/events';
import type { ModuleDb } from '../../db.js';
import { profilePrivacy } from '../privacy/index.js';
import { deleteUserExports, type ExportStore } from './exports.js';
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
  /** The `gdpr-exports` bucket: the user's export objects go before the rows that name them. */
  exports: ExportStore;
  now?: () => Date;
}

/**
 * Finalises an erasure every participant has acknowledged, in the order events.md §6.1 fixes:
 * 1. delete the user's export objects in `gdpr-exports`, then the profile module's rows and outbox rows; 2. write the ledger (fail closed: no ledger, no finalisation);
 * 3. in one transaction: the user's Supabase Auth audit-log rows (profile.purge_auth_audit_log), then
 * (profile.complete_erasure) profile.erased, the tombstone, the Supabase Auth user (last) and COMPLETED, with user.erasure.finalized. Every step is idempotent, so the hourly check retries a failed run.
 */
export async function finalizeErasure(deps: FinalizeDeps, erasureRequestId: string): Promise<'finalized' | 'not-ready'> {
  const now = deps.now ?? (() => new Date());
  const tracker = await deps.db.run(SYSTEM, async (tx) => {
    const { rows } = await tx.query<{ user_id: string; participants: string[]; ready: boolean }>(
      `select user_id, participants, participants <@ completed_participants as ready
         from profile.dsr where request_id = $1 and kind = 'erasure' and status = 'IN_PROGRESS'`,
      [erasureRequestId],
    );
    const row = rows[0];
    if (!row?.ready) return undefined;
    // Before the export trackers go, as they hold the object keys. A Storage failure rolls this step back.
    await deleteUserExports(tx, deps.exports, row.user_id);
    // Through the privacy participant, so the user's profile outbox rows go with the profile rows (PRF-06).
    await profilePrivacy.erase(tx, row.user_id);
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
    await tx.query('select profile.purge_auth_audit_log($1)', [erasureRequestId]);
    const { rows } = await tx.query<{ user_id: string | null }>('select profile.complete_erasure($1) as user_id', [erasureRequestId]);
    const userId = rows[0]?.user_id;
    if (userId) {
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
  let alerts = 0;
  for (const id of ready) {
    try {
      if ((await finalizeErasure(deps, id)) === 'finalized') finalized += 1;
    } catch {
      // Acts as the breaker: a failing ledger or database fails every other erasure too, so stop until the next hour.
      deps.alert({ requestId: id, kind: 'erasure', reason: 'finalization-failed', missing: [] });
      alerts += 1;
      break;
    }
  }

  const stale = await deps.db.run(SYSTEM, async (tx) => {
    const { rows } = await tx.query<{ request_id: string; kind: 'export' | 'erasure'; missing: string[]; deadline: boolean }>(
      `select request_id, kind,
              array(select unnest(participants) except select unnest(completed_participants) order by 1) as missing,
              (kind = 'erasure' and created_at < now() - make_interval(days => $2)) as deadline
         from profile.dsr
        where (status in ('PENDING', 'PROCESSING', 'IN_PROGRESS')
               and coalesce(case when kind = 'erasure' then execute_at end, created_at) < now() - make_interval(hours => $1))
           or (kind = 'erasure' and status in ('GRACE', 'IN_PROGRESS') and created_at < now() - make_interval(days => $2))
        order by created_at limit 500`,
      [STALE_HOURS, DEADLINE_ALERT_DAYS],
    );
    return rows;
  });
  for (const r of stale) {
    deps.alert({ requestId: r.request_id, kind: r.kind, reason: r.deadline ? 'deadline-day-20' : 'pending-72h', missing: r.missing });
  }
  return { finalized, alerts: alerts + stale.length };
}
