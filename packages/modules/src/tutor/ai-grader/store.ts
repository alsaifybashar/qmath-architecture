import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';

export type Bucket = 'exam-artifacts' | 'content-assets';

/** The grader's Storage access: answers and feedback in `exam-artifacts`, grading packs in `content-assets`. */
export interface GradingStore {
  /** The object as text, or undefined when it does not exist. */
  read(bucket: Bucket, key: string): Promise<string | undefined>;
  /** Writes (or replaces) a feedback file in `exam-artifacts`. */
  writeFeedback(key: string, body: string): Promise<void>;
}

const TIMEOUT_MS = 5_000;

/** Supabase Storage through its S3 protocol and the server-only Storage key, as the other module stores do. */
export function s3GradingStore(env: Record<string, string | undefined> = process.env): GradingStore {
  let client: S3Client | undefined;
  const s3 = () => {
    const endpoint = env['SUPABASE_S3_ENDPOINT'];
    const accessKeyId = env['SUPABASE_S3_ACCESS_KEY_ID'];
    const secretAccessKey = env['SUPABASE_S3_SECRET_ACCESS_KEY'];
    if (!endpoint || !accessKeyId || !secretAccessKey) throw new Error('SUPABASE_S3_* must be set for the AI grader');
    client ??= new S3Client({ endpoint, region: env['SUPABASE_S3_REGION'] ?? 'eu-central-1', forcePathStyle: true, credentials: { accessKeyId, secretAccessKey } });
    return client;
  };
  return {
    async read(bucket, key) {
      try {
        const out = await s3().send(new GetObjectCommand({ Bucket: bucket, Key: key }), { abortSignal: AbortSignal.timeout(TIMEOUT_MS) });
        return await out.Body?.transformToString();
      } catch (error) {
        if ((error as Error).name === 'NoSuchKey') return undefined;
        throw error;
      }
    },
    async writeFeedback(key, body) {
      await s3().send(
        new PutObjectCommand({ Bucket: 'exam-artifacts', Key: key, Body: body, ContentType: 'application/json' }),
        { abortSignal: AbortSignal.timeout(TIMEOUT_MS) },
      );
    },
  };
}
