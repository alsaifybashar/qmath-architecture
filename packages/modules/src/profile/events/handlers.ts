import type { EventHandlers, Sql } from '@qmath/events';
import { applyConfigDeployed } from '../../maintenance.js';
import { recordErasureCompleted } from '../gdpr-orchestrator/index.js';

/** Marks one participant's export part as delivered. Idempotent; an unknown or finished tracker changes nothing. */
async function recordExportPart(tx: Sql, exportRequestId: string, module: string): Promise<void> {
  await tx.query(
    `update profile.dsr
        set completed_participants = array(select distinct unnest(completed_participants || $2::text) order by 1),
            status = 'PROCESSING', updated_at = now()
      where request_id = $1 and kind = 'export' and status in ('PENDING', 'PROCESSING') and $2 = any (participants)`,
    [exportRequestId, module],
  );
}

/**
 * The handlers for the detail-types profile consumes (events.md §5). Each runs in the transaction `drainQueue` opened.
 * A GDPR part counts only for the module that sent it, so one module cannot acknowledge another's erasure or export.
 * Finalising a ready erasure is left to the hourly gdpr-tracker-check: it writes the ledger outside this transaction.
 */
export function profileEventHandlers(): EventHandlers {
  return {
    // UI hint only (qm:tier). shortcut: same-second events keep the first applied; a tie-break needs a last-event column.
    'subscription.changed': async (event, { tx }) => {
      const d = event.data;
      await tx.query(
        `update profile.users set tier = $2, tier_changed_at = to_timestamp($3::double precision), updated_at = now()
          where user_id = $1 and (tier_changed_at is null or tier_changed_at < to_timestamp($3::double precision))`,
        [d.userId, d.tier, d.stripeEventCreated],
      );
    },
    'gdpr.erasure.completed': async (event, { tx }) => {
      if (event.source !== `qmath.${event.data.module}`) return;
      await recordErasureCompleted(tx, event.data);
    },
    'gdpr.export.part.ready': async (event, { tx }) => {
      if (event.source !== `qmath.${event.data.module}`) return;
      await recordExportPart(tx, event.data.exportRequestId, event.data.module);
    },
    'config.deployed': (event, { tx }) => applyConfigDeployed(tx, 'profile', event.data, event.meta.occurredAt),
  };
}
