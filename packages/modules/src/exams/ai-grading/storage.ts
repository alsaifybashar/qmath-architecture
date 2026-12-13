import { DeleteObjectsCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import type { WriteArtifact } from './dispatch.js';

type Env = Record<string, string | undefined>;
const BUCKET = 'exam-artifacts';

export interface ArtifactStore {
  put: WriteArtifact;
  /** Deletes `exam-artifacts/{userId}/*` (events.md §6.1) and returns how many objects went. */
  deleteUser(userId: string): Promise<number>;
}

/**
 * The private `exam-artifacts` bucket on Supabase Storage through its S3 protocol, with the Storage S3 access key from
 * the environment (never the `service_role` key). Fails closed: without configuration every call throws.
 * shortcut: the same client setup as content's s3ExportWriter; share one Storage helper once a path owns it.
 * shortcut: no circuit breaker yet (README §12.4); a failing Storage costs one 2 s timeout per call and the job or the
 * queue retries.
 */
export function s3ArtifactStore(env: Env = process.env, send?: (command: object) => Promise<unknown>): ArtifactStore {
  let client: S3Client | undefined;
  const call = async <T>(command: object): Promise<T> => {
    if (send) return send(command) as Promise<T>;
    const endpoint = env['SUPABASE_S3_ENDPOINT'];
    const accessKeyId = env['SUPABASE_S3_ACCESS_KEY_ID'];
    const secretAccessKey = env['SUPABASE_S3_SECRET_ACCESS_KEY'];
    if (!endpoint || !accessKeyId || !secretAccessKey) throw new Error('exam-artifacts storage is not configured');
    client ??= new S3Client({ endpoint, region: env['SUPABASE_S3_REGION'] ?? 'eu-north-1', forcePathStyle: true, credentials: { accessKeyId, secretAccessKey } });
    return client.send(command as never, { abortSignal: AbortSignal.timeout(2_000) }) as Promise<T>;
  };
  return {
    put: async (key, body) => {
      await call(new PutObjectCommand({ Bucket: BUCKET, Key: key, Body: body, ContentType: 'application/json' }));
    },
    async deleteUser(userId) {
      if (!/^[0-9A-HJKMNP-TV-Z]{26}$/.test(userId)) throw new Error('exam-artifacts: not a qmathUserId');
      let deleted = 0;
      // Listing again after each delete batch until nothing is left keeps this simple and safe to repeat.
      for (;;) {
        const listed = await call<{ Contents?: { Key?: string }[] }>(new ListObjectsV2Command({ Bucket: BUCKET, Prefix: `${userId}/`, MaxKeys: 1000 }));
        const keys = (listed.Contents ?? []).flatMap((o) => (o.Key ? [{ Key: o.Key }] : []));
        if (keys.length === 0) return deleted;
        await call(new DeleteObjectsCommand({ Bucket: BUCKET, Delete: { Objects: keys, Quiet: true } }));
        deleted += keys.length;
      }
    },
  };
}
