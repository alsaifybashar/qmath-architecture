import { DeleteObjectsCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import type { DeleteObjectsCommandOutput, ListObjectsV2CommandOutput } from '@aws-sdk/client-s3';

/** The private `exam-artifacts` bucket: answers to AI-graded items, and the tutor's feedback files beside them. */
export interface ExamArtifacts {
  /** Writes (or replaces) one object. */
  put(key: string, body: string): Promise<void>;
  /** Deletes every object under `{userId}/` and returns how many there were. */
  erase(userId: string): Promise<number>;
}

const BUCKET = 'exam-artifacts';
const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
// Short enough for a batch of 10 erasures, or a submit with several AI items, to stay inside the route budget (ADR-0032).
const TIMEOUT_MS = 2_000;

/** The key the AI grader reads, inside the student's own prefix (TUT-06). */
export const answerKey = (userId: string, attemptId: string, questionId: string) => `${userId}/${attemptId}/${questionId}.json`;

type Command = PutObjectCommand | ListObjectsV2Command | DeleteObjectsCommand;
type Send = (command: Command) => Promise<unknown>;

/**
 * `ExamArtifacts` on Supabase Storage through its S3 protocol, with the Storage S3 key (never `service_role`). Fails
 * closed: without configuration every call throws, so the request or message fails and is retried.
 * shortcut: no circuit breaker (no shared helper yet, as in `s3ExportWriter`); add one with the module breaker (README §12.4).
 */
export function s3ExamArtifacts(env: Record<string, string | undefined> = process.env, send?: Send): ExamArtifacts {
  let client: S3Client | undefined;
  const run = <T>(command: Command): Promise<T> => {
    if (send) return send(command) as Promise<T>;
    const endpoint = env['SUPABASE_S3_ENDPOINT'];
    const accessKeyId = env['SUPABASE_S3_ACCESS_KEY_ID'];
    const secretAccessKey = env['SUPABASE_S3_SECRET_ACCESS_KEY'];
    if (!endpoint || !accessKeyId || !secretAccessKey) throw new Error('exam-artifacts storage is not configured');
    client ??= new S3Client({ endpoint, region: env['SUPABASE_S3_REGION'] ?? 'eu-north-1', forcePathStyle: true, credentials: { accessKeyId, secretAccessKey } });
    return client.send(command as never, { abortSignal: AbortSignal.timeout(TIMEOUT_MS) }) as Promise<T>;
  };
  return {
    async put(key, body) {
      await run(new PutObjectCommand({ Bucket: BUCKET, Key: key, Body: body, ContentType: 'application/json' }));
    },
    async erase(userId) {
      // An empty or malformed ID would widen the prefix to other students' files.
      if (!ULID.test(userId)) throw new Error('exam-artifacts erase needs a ULID user ID');
      let deleted = 0;
      let token: string | undefined;
      do {
        const page = await run<ListObjectsV2CommandOutput>(
          new ListObjectsV2Command({ Bucket: BUCKET, Prefix: `${userId}/`, ...(token === undefined ? {} : { ContinuationToken: token }) }),
        );
        const keys = (page.Contents ?? []).flatMap((o) => (o.Key === undefined ? [] : [{ Key: o.Key }]));
        if (keys.length > 0) {
          const out = await run<DeleteObjectsCommandOutput>(new DeleteObjectsCommand({ Bucket: BUCKET, Delete: { Objects: keys, Quiet: true } }));
          if ((out.Errors ?? []).length > 0) throw new Error(`exam-artifacts erase failed for ${out.Errors?.length} objects`);
        }
        deleted += keys.length;
        token = page.IsTruncated ? page.NextContinuationToken : undefined;
      } while (token !== undefined);
      return deleted;
    },
  };
}
