import { eraseEventTraces } from '@qmath/events';
import type { EventHandlers, HandlerContext } from '@qmath/events';
import { applyConfigDeployed } from '../../maintenance.js';
import { tutorPrivacy } from './privacy.js';
import { emitErasureCompleted, emitExportPartReady } from './producers.js';

/** Writes one object to the private `gdpr-exports` Storage bucket, replacing any object at `key`. */
export type WriteExportPart = (key: string, body: string) => Promise<void>;

// Stripe statuses that keep premium access (the same set content uses).
const PAID_STATUSES = "('active', 'trialing', 'past_due')";

const cause = (meta: { correlationId: string; eventId: string }) => ({ correlationId: meta.correlationId, causationId: meta.eventId });

/**
 * The handlers for the detail-types tutor consumes from `tutor_events` (events.md §3, §5). Each runs in the
 * transaction `drainQueue` opened, as the system actor. `ai.grading.requested` has its own queue (`tutor_ai_grading`).
 */
export function tutorEventHandlers(writeExportPart: WriteExportPart): EventHandlers {
  return {
    // No tutor during an exam (README §5.4): the lock lives until the deadline + 15 min unless the attempt ends first.
    // A lock for the same attempt is never extended, so a late redelivery cannot re-lock an attempt already submitted.
    'exam.started': async (event, { tx }) => {
      const { userId, attemptId, deadline } = event.data;
      await tx.query(
        `insert into tutor.exam_locks as l (user_id, attempt_id, locked_until)
         values ($1, $2, $3::timestamptz + interval '15 minutes')
         on conflict (user_id) do update set attempt_id = excluded.attempt_id, locked_until = excluded.locked_until
         where l.attempt_id <> excluded.attempt_id and l.locked_until < excluded.locked_until`,
        [userId, attemptId, deadline],
      );
    },

    // Ends the lock at submission. Arriving before exam.started, it leaves an expired lock for the attempt, which
    // exam.started then leaves alone (unordered delivery, events.md §2).
    'exam.submitted': async (event, { tx }) => {
      const { userId, attemptId, submittedAt } = event.data;
      await tx.query(
        `insert into tutor.exam_locks as l (user_id, attempt_id, locked_until) values ($1, $2, $3)
         on conflict (user_id) do update set locked_until = least(l.locked_until, excluded.locked_until)
         where l.attempt_id = excluded.attempt_id`,
        [userId, attemptId, submittedAt],
      );
    },

    // The module's own tier copy (api.md §2.1). Version guard on Stripe's event time: an older event changes nothing.
    // shortcut: no Stripe event-ID tie-break (tutor.tier_projection has no column for it); two events in the same
    // second apply in arrival order. Add the column if billing ever emits same-second changes.
    'subscription.changed': async (event, { tx }) => {
      const d = event.data;
      await tx.query(
        `insert into tutor.tier_projection as p (user_id, tier, source_event_at)
         values ($1, case when $2 = 'premium' and $3 in ${PAID_STATUSES} then 'paid' else 'free' end, to_timestamp($4::double precision))
         on conflict (user_id) do update set tier = excluded.tier, source_event_at = excluded.source_event_at
         where p.source_event_at < excluded.source_event_at`,
        [d.userId, d.tier, d.status, d.stripeEventCreated],
      );
    },

    // shortcut: suspension has no time guard of its own (source_event_at belongs to the tier), so the last delivered of
    // suspended/reinstated wins. Profile also bans the auth user, so a stale `false` cannot open the tutor to them.
    'user.suspended': (event, { tx }) => setSuspended(tx, event.data.userId, true),
    'user.reinstated': (event, { tx }) => setSuspended(tx, event.data.userId, false),

    // Context packs are loaded on demand and cached by {lessonId, version, locale} (ADR-0035): nothing to store.
    'content.published': async () => undefined,

    'user.deleted': async (event, { tx }) => {
      const { userId, erasureRequestId } = event.data;
      const { deletedCounts } = await tutorPrivacy.erase(tx, userId);
      const outbox = await eraseEventTraces(tx, 'tutor', userId);
      await emitErasureCompleted(tx, { erasureRequestId, userId, deletedCounts: { ...deletedCounts, outbox } }, cause(event.meta));
    },

    // A replay skips the Storage write: replaying an old request would leave an orphaned copy of the user's data.
    'user.export.requested': async (event, { tx, sideEffects }: HandlerContext) => {
      if (!sideEffects) return;
      const { exportRequestId, userId } = event.data;
      const body = JSON.stringify(await tutorPrivacy.export(tx, userId));
      const s3Key = `staging/${exportRequestId}/tutor.json`;
      await writeExportPart(s3Key, body);
      await emitExportPartReady(tx, { exportRequestId, s3Key, bytes: Buffer.byteLength(body) }, cause(event.meta));
    },

    'config.deployed': (event, { tx }) => applyConfigDeployed(tx, 'tutor', event.data, event.meta.occurredAt),
  };
}

async function setSuspended(tx: HandlerContext['tx'], userId: string, suspended: boolean): Promise<void> {
  // A user with no subscription event yet is free; epoch lets the first subscription.changed through the guard.
  await tx.query(
    `insert into tutor.tier_projection (user_id, tier, suspended, source_event_at) values ($1, 'free', $2, to_timestamp(0))
     on conflict (user_id) do update set suspended = excluded.suspended`,
    [userId, suspended],
  );
}
