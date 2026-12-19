import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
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

type Env = Record<string, string | undefined>;

/**
 * `WriteExportPart` on Supabase Storage through its S3 protocol, with the Storage S3 access key from the environment
 * (never the `service_role` key). Fails closed: without configuration every write throws, so the message is retried and
 * then dead-lettered instead of being reported as exported.
 * shortcut: copies the minimal PutObject from CNT-03's `s3PublishStore`; merge with it once PR #70 lands.
 * shortcut: no circuit breaker (the repo has no shared breaker helper yet); a failing Storage costs one 1 s timeout per
 * message and retries via the queue. Wrap it in the module breaker when one lands (README §12.4).
 */
export function s3ExportWriter(env: Env = process.env, send?: (command: PutObjectCommand) => Promise<unknown>): WriteExportPart {
  let client: S3Client | undefined;
  return async (key, body) => {
    const endpoint = env['SUPABASE_S3_ENDPOINT'];
    const accessKeyId = env['SUPABASE_S3_ACCESS_KEY_ID'];
    const secretAccessKey = env['SUPABASE_S3_SECRET_ACCESS_KEY'];
    if (!endpoint || !accessKeyId || !secretAccessKey) throw new Error('gdpr export storage is not configured');
    client ??= new S3Client({ endpoint, region: env['SUPABASE_S3_REGION'] ?? 'eu-central-1', forcePathStyle: true, credentials: { accessKeyId, secretAccessKey } });
    const command = new PutObjectCommand({ Bucket: 'gdpr-exports', Key: key, Body: body, ContentType: 'application/json' });
    // 1 s keeps a full batch of 10 inside the 30 s route budget after the 15 s drain window (ADR-0032).
    await (send ? send(command) : client.send(command, { abortSignal: AbortSignal.timeout(1_000) }));
  };
}
