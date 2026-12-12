import { PutObjectCommand, type S3Client } from '@aws-sdk/client-s3';

/** The proof of erasure written to the audit bucket before the user is finalised (events.md §6.1, ADR-0029). */
export interface LedgerEntry {
  erasureRequestId: string;
  qmathUserId: string;
  erasedAt: string;
  stores: readonly string[];
}

export interface ErasureLedger {
  put(entry: LedgerEntry): Promise<void>;
}

/** Longer than every copy that could bring the user back: Supabase backups 7 d, off-site dumps 35 d, outbox 30 d. */
export const LEDGER_RETENTION_DAYS = 100;
/** One attempt; the hourly check is the retry. */
const LEDGER_TIMEOUT_MS = 5_000;

/**
 * Writes `erasure-ledger/{qmathUserId}.json` to the Object Lock bucket in the Bedrock account. The runtime role may
 * only PutObject under that prefix; a retry writes a new version of the same key.
 */
export function s3ErasureLedger(client: S3Client, bucket: string, now: () => number = Date.now): ErasureLedger {
  return {
    async put(entry) {
      await client.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: `erasure-ledger/${entry.qmathUserId}.json`,
          Body: JSON.stringify(entry),
          ContentType: 'application/json',
          ChecksumAlgorithm: 'SHA256',
          ObjectLockMode: 'COMPLIANCE',
          ObjectLockRetainUntilDate: new Date(now() + LEDGER_RETENTION_DAYS * 86_400_000),
        }),
        { abortSignal: AbortSignal.timeout(LEDGER_TIMEOUT_MS) },
      );
    },
  };
}
