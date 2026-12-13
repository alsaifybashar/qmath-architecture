import { eraseEventTraces } from '@qmath/events';
import type { ConsumedEvent, EventHandlers, HandlerContext } from '@qmath/events';
import { applyConfigDeployed } from '../../maintenance.js';
import { projectPublished, projectUnpublished } from '../templates/projection.js';
import type { ExamContentSource } from '../templates/projection.js';
import { examsPrivacy } from './privacy.js';
import { emitErasureCompleted, emitExportPartReady } from './producers.js';

/** Writes one object to the private `gdpr-exports` bucket, replacing any object at `key`. */
export type WriteExportPart = (key: string, body: string) => Promise<void>;

export interface ExamsHandlerDeps {
  content: ExamContentSource;
  writeExportPart: WriteExportPart;
  /** Deletes `exam-artifacts/{userId}/*` and returns the object count; throws so the message is retried. */
  deleteUserArtifacts: (userId: string) => Promise<number>;
}

/** The handlers for every detail-type exams consumes (events.md §5). Each runs in the transaction `drainQueue` opened. */
export function examsEventHandlers(deps: ExamsHandlerDeps): EventHandlers {
  return {
    'content.published': (event, { tx }) => projectPublished(tx, event.data, deps.content),
    'content.unpublished': (event, { tx }) => projectUnpublished(tx, event.data),

    // Version guard as in content: a newer stripe_event_created wins, ties go to the greater Stripe event ID.
    'subscription.changed': async (event, { tx }) => {
      const d = event.data;
      await tx.query(
        `insert into exams.entitlements as e (user_id, tier, status, current_period_end, stripe_event_created, last_event_id)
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
      const { deletedCounts } = await examsPrivacy.erase(tx, userId);
      const outbox = await eraseEventTraces(tx, 'exams', userId);
      // Not skipped on replay: deleting the user's answers again is harmless, keeping them is not.
      const examArtifacts = await deps.deleteUserArtifacts(userId);
      await emitErasureCompleted(
        tx,
        { erasureRequestId, userId, deletedCounts: { ...deletedCounts, outbox, exam_artifacts: examArtifacts } },
        { correlationId: event.meta.correlationId, causationId: event.meta.eventId },
      );
    },

    // A replay skips it: the Storage write is an external side effect and would orphan a copy of the user's data.
    'user.export.requested': async (event: ConsumedEvent<'user.export.requested'>, { tx, sideEffects }: HandlerContext) => {
      if (!sideEffects) return;
      const { exportRequestId, userId } = event.data;
      const body = JSON.stringify(await examsPrivacy.export(tx, userId));
      const s3Key = `staging/${exportRequestId}/exams.json`;
      await deps.writeExportPart(s3Key, body);
      await emitExportPartReady(
        tx,
        { exportRequestId, s3Key, bytes: Buffer.byteLength(body) },
        { correlationId: event.meta.correlationId, causationId: event.meta.eventId },
      );
    },

    'config.deployed': (event, { tx }) => applyConfigDeployed(tx, 'exams', event.data, event.meta.occurredAt),

    // shortcut: AI grade write-back and exam.graded come in EXM-06d. Nothing emits ai.grading.requested yet; throwing keeps any stray result in the DLQ instead of dropping it.
    'ai.grading.completed': async () => {
      throw new Error('exams: ai.grading.completed is not handled yet (EXM-06d)');
    },
  };
}
