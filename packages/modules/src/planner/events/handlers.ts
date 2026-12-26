import { eraseEventTraces } from '@qmath/events';
import type { EventHandlers, Sql } from '@qmath/events';
import { applyConfigDeployed } from '../../maintenance.js';
import { recordActivity } from '../habits/index.js';
import { plannerPrivacy } from './privacy.js';
import { emitErasureCompleted, emitExportPartReady } from './producers.js';

/** Writes one object to the private `gdpr-exports` Storage bucket, replacing any object at `key`. */
export type WriteExportPart = (key: string, body: string) => Promise<void>;

const cause = (meta: { correlationId: string; eventId: string }) => ({ correlationId: meta.correlationId, causationId: meta.eventId });

/** A request and its cancellation write different tables, so two consumers that handle them at once must take turns. */
const lockErasureState = (tx: Sql, userId: string) => tx.query(`select pg_advisory_xact_lock(hashtextextended('planner-erasure:' || $1, 0))`, [userId]);

/**
 * The handlers for the detail-types planner consumes from `planner_events` (events.md §3). Each runs in the transaction
 * `drainQueue` opened, as the system actor, after the eventId and tombstone checks.
 */
export function plannerEventHandlers(deps: { writeExportPart: WriteExportPart }): EventHandlers {
  return {
    // Habit days (README §5.7). Study events are state, not side effects, so replays apply them too (idempotent per day).
    'lesson.completed': (e, { tx }) =>
      recordActivity(tx, { userId: e.data.userId, tenantId: e.meta.tenantId, at: e.data.completedAt }, cause(e.meta)).then(() => undefined),
    'exercise.attempted': (e, { tx }) =>
      recordActivity(tx, { userId: e.data.userId, tenantId: e.meta.tenantId, at: e.meta.occurredAt }, cause(e.meta)).then(() => undefined),
    'exam.graded': (e, { tx }) =>
      recordActivity(tx, { userId: e.data.userId, tenantId: e.meta.tenantId, at: e.meta.occurredAt }, cause(e.meta)).then(() => undefined),

    // Reminder times are stored as instants (computed from the item's due instant), so a timezone change moves nothing;
    // the digest and streak days follow Europe/Stockholm (README §5.7).
    'user.updated': async () => undefined,
    // Suggested study sessions from mastery are not specified yet (README §5.7 lists the event only).
    'profile.mastery.updated': async () => undefined,

    // events.md §6.1: pause reminders and digests for the erasure grace period. The two events arrive in any order, and a
    // student has one open erasure at a time: a request counts unless its own or a newer cancellation is stored, and the
    // newest request holds the pause. Request IDs do not give that order (an admin's request gets its ID days before the
    // approval that opens it); they decide only against a pause without event_at.
    'user.deletion.requested': async (e, { tx }) => {
      await lockErasureState(tx, e.data.userId);
      await tx.query(
        `insert into planner.reminder_pauses as p (user_id, tenant_id, erasure_request_id, event_at)
         select $1, $2, $3, $4::timestamptz
          where not exists (select 1 from planner.erasure_cancellations c where c.user_id = $1 and (c.erasure_request_id = $3 or c.event_at > $4::timestamptz))
         on conflict (user_id) do update set erasure_request_id = excluded.erasure_request_id, event_at = excluded.event_at
          where coalesce(p.event_at <= excluded.event_at, p.erasure_request_id < excluded.erasure_request_id)`,
        [e.data.userId, e.meta.tenantId, e.data.erasureRequestId, e.meta.occurredAt],
      );
    },
    // Only the cancellation of the request that paused the student resumes it, so a late cancel of an older request
    // cannot lift a newer pause.
    'user.deletion.cancelled': async (e, { tx }) => {
      const { userId, erasureRequestId } = e.data;
      await lockErasureState(tx, userId);
      await tx.query(
        `insert into planner.erasure_cancellations (user_id, tenant_id, erasure_request_id, event_at) values ($1, $2, $3, $4) on conflict do nothing`,
        [userId, e.meta.tenantId, erasureRequestId, e.meta.occurredAt],
      );
      await tx.query('delete from planner.reminder_pauses where user_id = $1 and erasure_request_id = $2', [userId, erasureRequestId]);
    },

    'user.deleted': async (e, { tx }) => {
      const { userId, erasureRequestId } = e.data;
      const { deletedCounts } = await plannerPrivacy.erase(tx, userId);
      const outbox = await eraseEventTraces(tx, 'planner', userId);
      await emitErasureCompleted(tx, { erasureRequestId, userId, deletedCounts: { ...deletedCounts, outbox } }, cause(e.meta));
    },

    // A replay skips the Storage write: replaying an old request would leave an orphaned copy of the user's data.
    'user.export.requested': async (e, { tx, sideEffects }) => {
      if (!sideEffects) return;
      const { exportRequestId, userId } = e.data;
      const body = JSON.stringify(await plannerPrivacy.export(tx, userId));
      const s3Key = `staging/${exportRequestId}/planner.json`;
      await deps.writeExportPart(s3Key, body);
      await emitExportPartReady(tx, { exportRequestId, s3Key, bytes: Buffer.byteLength(body) }, cause(e.meta));
    },

    'config.deployed': (e, { tx }) => applyConfigDeployed(tx, 'planner', e.data, e.meta.occurredAt),
  };
}
