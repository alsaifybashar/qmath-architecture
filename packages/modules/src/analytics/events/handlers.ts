import { eraseEventTraces } from '@qmath/events';
import type { EventHandlers } from '@qmath/events';
import { applyConfigDeployed } from '../../maintenance.js';
import { learningFactHandlers } from '../domain-events/facts.js';
import { analyticsPrivacy } from './privacy.js';
import { emitErasureCompleted, emitExportPartReady } from './producers.js';

/** Writes one object to the private `gdpr-exports` Storage bucket, replacing any object at `key`. */
export type WriteExportPart = (key: string, body: string) => Promise<void>;

const cause = (meta: { correlationId: string; eventId: string }) => ({ correlationId: meta.correlationId, causationId: meta.eventId });

/**
 * The handlers for the privacy and config detail-types analytics consumes from `analytics_events` (events.md §3, §5).
 * Each runs in the transaction `drainQueue` opened, as the system actor.
 */
export function analyticsEventHandlers(writeExportPart: WriteExportPart, pauseOptionalTracking = false): EventHandlers {
  return {
    // The learning events (events.md §3), stored as pseudonymous `learning` facts (ANL-04).
    ...learningFactHandlers(pauseOptionalTracking),
    // The consent copy the beacon route reads. Version guard on the event time: an older, redelivered change loses.
    'user.consent.changed': async (event, { tx }) => {
      const d = event.data;
      await tx.query(
        `insert into analytics.consent as c (user_id, tenant_id, analytics, device_signals, policy_version, source_event_at)
         values ($1, $2, $3, $4, $5, $6)
         on conflict (user_id) do update set analytics = excluded.analytics, device_signals = excluded.device_signals,
           policy_version = excluded.policy_version, source_event_at = excluded.source_event_at
         where c.source_event_at < excluded.source_event_at`,
        [d.userId, event.meta.tenantId, d.analytics, d.deviceSignals, d.policyVersion, event.meta.occurredAt],
      );
    },

    'user.deleted': async (event, { tx }) => {
      const { userId, erasureRequestId } = event.data;
      const { deletedCounts } = await analyticsPrivacy.erase(tx, userId);
      const outbox = await eraseEventTraces(tx, 'analytics', userId);
      await emitErasureCompleted(tx, { erasureRequestId, userId, deletedCounts: { ...deletedCounts, outbox } }, cause(event.meta));
    },

    // A replay skips the Storage write: replaying an old request would leave an orphaned copy of the user's data.
    'user.export.requested': async (event, { tx, sideEffects }) => {
      if (!sideEffects) return;
      const { exportRequestId, userId } = event.data;
      const body = JSON.stringify(await analyticsPrivacy.export(tx, userId));
      const s3Key = `staging/${exportRequestId}/analytics.json`;
      await writeExportPart(s3Key, body);
      await emitExportPartReady(tx, { exportRequestId, s3Key, bytes: Buffer.byteLength(body) }, cause(event.meta));
    },

    'config.deployed': (event, { tx }) => applyConfigDeployed(tx, 'analytics', event.data, event.meta.occurredAt),
  };
}
