import { PutObjectCommand, type S3Client } from '@aws-sdk/client-s3';
import type { ModuleDb } from '../../db.js';

export interface AuditCopyStore {
  put(key: string, body: string): Promise<void>;
}

/** The bucket policy refuses an `audit/` object locked for fewer than 730 days; 731 covers a leap year. */
export const AUDIT_COPY_RETENTION_DAYS = 731;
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

/**
 * The nightly `audit-export` job (README §5.11, §7): copies unexported `admin.audit_log` rows, hashes included so the
 * chain verifies off-site, to `audit/<firstSeq>-<lastSeq>.jsonl`, then marks them exported. A batch is marked only
 * after its copy is stored, so the retention purge never deletes an uncopied row; a failed mark re-copies the same rows
 * next run. Returns the number of rows copied.
 */
export async function exportAuditLog(db: ModuleDb, store: AuditCopyStore, batchSize = 1000): Promise<number> {
  let copied = 0;
  for (;;) {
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
    if (first === undefined || last === undefined) return copied;
    await store.put(`audit/${seqKey(first.seq)}-${seqKey(last.seq)}.jsonl`, `${rows.map((r) => r.line).join('\n')}\n`);
    await db.run({ kind: 'system' }, (tx) => tx.query('select admin.mark_audit_exported($1::bigint)', [last.seq]));
    copied += rows.length;
    if (rows.length < batchSize) return copied;
  }
}
