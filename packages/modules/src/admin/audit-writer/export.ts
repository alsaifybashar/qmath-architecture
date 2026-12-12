import { PutObjectCommand, type S3Client } from '@aws-sdk/client-s3';
import type { ModuleDb } from '../../db.js';

export interface AuditCopyStore {
  put(key: string, body: string): Promise<void>;
}

/** The bucket policy refuses an `audit/` object locked for fewer than 730 days; 731 covers a leap year. */
export const AUDIT_COPY_RETENTION_DAYS = 731;
// shortcut: the first failed put ends the run (the breaker for a nightly job); wrap in a breaker if the job runs more often.
const PUT_TIMEOUT_MS = 10_000;

/** Object Lock COMPLIANCE store in the Bedrock account's audit bucket; the admin runtime role may only PutObject under `audit/`. */
export function s3AuditCopyStore(client: S3Client, bucket: string, now: () => number = Date.now): AuditCopyStore {
  return {
    async put(key, body) {
      await client.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          Body: body,
          ContentType: 'application/x-ndjson',
          ChecksumAlgorithm: 'SHA256',
          ObjectLockMode: 'COMPLIANCE',
          ObjectLockRetainUntilDate: new Date(now() + AUDIT_COPY_RETENTION_DAYS * 86_400_000),
        }),
        { abortSignal: AbortSignal.timeout(PUT_TIMEOUT_MS) },
      );
    },
  };
}

const seqKey = (seq: string) => seq.padStart(19, '0');

export interface AuditExportOptions {
  batchSize?: number;
  /** No new batch starts at or after this time (ms); the rest waits for the next run. */
  deadline?: number;
  now?: () => number;
}

/**
 * The nightly `audit-export` job (README §5.11, §7): copies unexported `admin.audit_log` rows, hashes included so the
 * chain verifies off-site, to `audit/<firstSeq>-<lastSeq>.jsonl`, then marks them exported. A batch is marked only
 * after its copy is stored, so the retention purge never deletes an uncopied row; a failed mark re-copies the same rows
 * next run. `more` is true when rows were left for the next run.
 */
export async function exportAuditLog(
  db: ModuleDb,
  store: AuditCopyStore,
  { batchSize = 1000, deadline = Infinity, now = Date.now }: AuditExportOptions = {},
): Promise<{ copied: number; more: boolean }> {
  let copied = 0;
  for (;;) {
    if (now() >= deadline) return { copied, more: true };
    const rows = await db.run({ kind: 'system' }, async (tx) =>
      (
        await tx.query<{ seq: string; line: string }>(
          `select seq::text as seq, to_jsonb(a)::text as line from admin.audit_log a
           where exported_at is null order by seq limit $1`,
          [batchSize],
        )
      ).rows,
    );
    const first = rows[0];
    const last = rows.at(-1);
    if (first === undefined || last === undefined) return { copied, more: false };
    await store.put(`audit/${seqKey(first.seq)}-${seqKey(last.seq)}.jsonl`, `${rows.map((r) => r.line).join('\n')}\n`);
    await db.run({ kind: 'system' }, (tx) => tx.query('select admin.mark_audit_exported($1::bigint)', [last.seq]));
    copied += rows.length;
    if (rows.length < batchSize) return { copied, more: false };
  }
}
