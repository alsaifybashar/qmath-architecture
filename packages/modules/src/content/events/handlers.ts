import { eraseEventTraces } from '@qmath/events';
import type { EventHandlers } from '@qmath/events';
import { applyConfigDeployed } from '../../maintenance.js';
import { contentExportHandler } from '../privacy/export.js';
import type { WriteExportPart } from '../privacy/export.js';
import { contentPrivacy } from './privacy.js';
import { emitErasureCompleted } from './producers.js';

/**
 * The handlers for the detail-types content consumes (events.md §5). Each runs in the transaction `drainQueue` opened.
 * `writeExportPart` stores the `user.export.requested` part in the `gdpr-exports` bucket.
 */
export function contentEventHandlers(writeExportPart: WriteExportPart): EventHandlers {
  return {
    'user.export.requested': contentExportHandler(writeExportPart),

    // Version guard: apply only a newer `stripe_event_created`, or an equal one with a greater Stripe event ID
    // (tie-break, so two events in the same second converge on the same row in any order; events.md §2).
    'subscription.changed': async (event, { tx }) => {
      const d = event.data;
      await tx.query(
        `insert into content.entitlements as e (user_id, tier, status, current_period_end, stripe_event_created, last_event_id)
         values ($1, $2, $3, $4, to_timestamp($5::double precision), $6)
         on conflict (user_id) do update set
           tier = excluded.tier, status = excluded.status, current_period_end = excluded.current_period_end,
           stripe_event_created = excluded.stripe_event_created, last_event_id = excluded.last_event_id
         where e.stripe_event_created is null
           or e.stripe_event_created < excluded.stripe_event_created
           or (e.stripe_event_created = excluded.stripe_event_created and coalesce(e.last_event_id, '') < excluded.last_event_id)`,
        [d.userId, d.tier, d.status, d.currentPeriodEnd, d.stripeEventCreated, d.stripeEventId],
      );
    },

    'user.deleted': async (event, { tx }) => {
      const { userId, erasureRequestId } = event.data;
      const { deletedCounts } = await contentPrivacy.erase(tx, userId);
      const outbox = await eraseEventTraces(tx, 'content', userId);
      await emitErasureCompleted(
        tx,
        { erasureRequestId, userId, deletedCounts: { ...deletedCounts, outbox } },
        { correlationId: event.meta.correlationId, causationId: event.meta.eventId },
      );
    },

    'config.deployed': (event, { tx }) =>
      applyConfigDeployed(tx, 'content', event.data, event.meta.occurredAt),
  };
}
