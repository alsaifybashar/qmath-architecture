import type { ConsumedEvent, HandlerContext } from '@qmath/events';
import { contentPrivacy } from '../events/privacy.js';
import { emitExportPartReady } from '../events/producers.js';

/** Writes one object to the private `gdpr-exports` Storage bucket, replacing any object at `key`. */
export type WriteExportPart = (key: string, body: string) => Promise<void>;

/**
 * The `user.export.requested` handler (events.md §6.2): writes the user's content data to
 * `gdpr-exports/staging/{exportRequestId}/content.json`, then emits `gdpr.export.part.ready`. A redelivery overwrites
 * the same object and repeats the event, which profile applies idempotently. A replay skips it: the Storage write is
 * an external side effect, and replaying an old request would leave an orphaned copy of the user's data.
 */
export function contentExportHandler(write: WriteExportPart) {
  return async (event: ConsumedEvent<'user.export.requested'>, { tx, sideEffects }: HandlerContext): Promise<void> => {
    if (!sideEffects) return;
    const { exportRequestId, userId } = event.data;
    const body = JSON.stringify(await contentPrivacy.export(tx, userId));
    const s3Key = `staging/${exportRequestId}/content.json`;
    await write(s3Key, body);
    await emitExportPartReady(
      tx,
      { exportRequestId, s3Key, bytes: Buffer.byteLength(body) },
      { correlationId: event.meta.correlationId, causationId: event.meta.eventId },
    );
  };
}
