import { DeleteObjectsCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import type { DeleteObjectsCommandOutput, GetObjectCommandOutput } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { Sql } from '@qmath/events';
import { problems } from '@qmath/server';
import type { ModuleDb } from '../../db.js';
import { emitProfileEvent } from '../events/producers.js';
import { profilePrivacy } from '../privacy/index.js';
import { zip } from './zip.js';

/** The private `gdpr-exports` bucket (events.md §6.2): participants' parts under `staging/`, archives under `exports/`. */
export interface ExportStore {
  get(key: string): Promise<Uint8Array>;
  put(key: string, body: Uint8Array): Promise<void>;
  /** Deletes the keys; a missing key is no error. */
  delete(keys: readonly string[]): Promise<void>;
  /** A presigned GET; signing is local, so it makes no network call. */
  sign(key: string, ttlSec: number): Promise<string>;
}

/** The 7-day download window (README §11.5). */
export const EXPORT_RETENTION_DAYS = 7;
const SYSTEM = { kind: 'system' } as const;
const BUCKET = 'gdpr-exports';
// A run starts no work after 6 s: one started export then ends within 15 s (3 Storage calls of 5 s), inside the 25 s
// job budget (ADR-0032).
const RUN_BUDGET_MS = 6_000;
const TIMEOUT_MS = 5_000;

// Participants are erased (and tombstoned) once an erasure is IN_PROGRESS; profile then deletes every export object.
const NOT_ERASING = `not exists (select 1 from profile.dsr e where e.user_id = d.user_id and e.kind = 'erasure' and e.status in ('IN_PROGRESS', 'COMPLETED'))`;

const STUCK = `status in ('PENDING', 'PROCESSING') and created_at < now() - make_interval(days => ${EXPORT_RETENTION_DAYS})`;

export const archiveKey = (exportRequestId: string) => `exports/qmath-export-${exportRequestId}.zip`;
const partKey = (exportRequestId: string, module: string) => `staging/${exportRequestId}/${module}.json`;
/** Every object an export can have: one part per participant, and the archive. */
const exportKeys = (exportRequestId: string, participants: readonly string[]) => [
  ...participants.map((m) => partKey(exportRequestId, m)),
  archiveKey(exportRequestId),
];

const README = `Formla – your personal data / dina personuppgifter

EN: This archive holds the personal data Formla keeps about you (GDPR Art. 15), one JSON file per part of the
service. profile.json holds your account, settings and consent history. The download link works for 15 minutes,
and the archive is deleted 7 days after it was made. Questions: contact Formla support.

SV: Arkivet innehåller de personuppgifter Formla har om dig (GDPR art. 15), en JSON-fil per del av tjänsten.
profile.json innehåller ditt konto, dina inställningar och din samtyckeshistorik. Nedladdningslänken gäller i
15 minuter, och arkivet raderas 7 dagar efter att det skapades. Frågor: kontakta Qmaths support.
`;

export interface ExportDeps {
  db: ModuleDb;
  exports: ExportStore;
  now?: () => Date;
  /** Called with each export that failed; the run goes on with the next. */
  onError?: (exportRequestId: string, error: unknown) => void;
}

interface Tracker {
  request_id: string;
  user_id: string;
  participants: string[];
  status?: string;
}

/**
 * Builds the archive for exports whose every participant has written its part (events.md §6.2): the parts, profile's
 * own data and a README (sv/en) in `exports/qmath-export-{id}.zip`. Then READY with `expires_at` = now + 7 days and
 * `user.export.ready` in one transaction. A user whose erasure has started gets no archive; one built meanwhile is
 * deleted again. A failure leaves the tracker PROCESSING for the next run; after 72 h gdpr-tracker-check alerts.
 */
export async function assembleExports(deps: ExportDeps, deadline = Date.now() + RUN_BUDGET_MS): Promise<{ assembled: number; assembleFailed: number }> {
  const now = deps.now ?? (() => new Date());
  const ready = await deps.db.run(SYSTEM, async (tx) => {
    const { rows } = await tx.query<Tracker>(
      `select request_id, user_id, participants from profile.dsr d
        where kind = 'export' and status = 'PROCESSING' and participants <@ completed_participants and ${NOT_ERASING}
        order by updated_at limit 20`,
    );
    return rows;
  });
  let assembled = 0;
  let failed = 0;
  for (const t of ready) {
    if (Date.now() > deadline) break;
    try {
      const profile = await deps.db.run(SYSTEM, (tx) => profilePrivacy.export(tx, t.user_id));
      const parts = await Promise.all(t.participants.map(async (m) => ({ name: `${m}.json`, data: await deps.exports.get(partKey(t.request_id, m)) })));
      const at = now();
      const archive = zip(
        [{ name: 'README.txt', data: Buffer.from(README) }, { name: 'profile.json', data: Buffer.from(JSON.stringify(profile)) }, ...parts],
        at,
      );
      await deps.exports.put(archiveKey(t.request_id), archive);
      const marked = await markReady(deps.db, t, at);
      if (marked === 'ready') assembled += 1;
      else if (marked === 'discard') await deps.exports.delete([archiveKey(t.request_id)]);
    } catch (error) {
      deps.onError?.(t.request_id, error);
      failed += 1;
      // To the back of the queue, so a broken export cannot hold up the others.
      await deps.db
        .run(SYSTEM, (tx) => tx.query(`update profile.dsr set updated_at = now() where request_id = $1 and status = 'PROCESSING'`, [t.request_id]))
        .catch(() => undefined);
    }
  }
  return { assembled, assembleFailed: failed };
}

/**
 * 'ready' when this run set READY; 'done' when another (overlapping) run already set it READY, so the archive stays;
 * 'discard' for anything else (tracker gone, FAILED by an overlapping expiry, or the user's erasure started), so the
 * archive must go or nothing would ever delete it.
 */
async function markReady(db: ModuleDb, t: Tracker, at: Date): Promise<'ready' | 'done' | 'discard'> {
  return db.run(SYSTEM, async (tx) => {
    const { rows } = await tx.query<{ expires_at: Date }>(
      `update profile.dsr d set status = 'READY', expires_at = date_trunc('second', $2::timestamptz) + make_interval(days => $3), updated_at = now()
        where request_id = $1 and kind = 'export' and status = 'PROCESSING' and ${NOT_ERASING}
        returning expires_at`,
      [t.request_id, at, EXPORT_RETENTION_DAYS],
    );
    const row = rows[0];
    if (!row) {
      const live = await tx.query(
        `select 1 from profile.dsr d where request_id = $1 and kind = 'export' and status = 'READY' and ${NOT_ERASING}`,
        [t.request_id],
      );
      return live.rows.length > 0 ? 'done' : 'discard';
    }
    const expiresAt = row.expires_at.toISOString().replace(/\.\d{3}Z$/, 'Z');
    await emitProfileEvent(tx, 'user.export.ready', { exportRequestId: t.request_id, userId: t.user_id, expiresAt }, { correlationId: t.request_id, occurredAt: at });
    return 'ready';
  });
}

/**
 * Ends the 7-day download window: deletes the objects of READY exports past `expires_at`, then marks them EXPIRED.
 * An export still unfinished 7 days after the request gets the same: its parts are deleted and it is FAILED. Timed from
 * `created_at`, as a failing assembly bumps `updated_at` every run. A Storage failure leaves the tracker as it was
 * (the download route already refuses an expired one), so the next run retries.
 */
export async function expireExports(deps: ExportDeps, deadline = Date.now() + RUN_BUDGET_MS): Promise<{ expired: number; expireFailed: number }> {
  const due = await deps.db.run(SYSTEM, async (tx) => {
    const { rows } = await tx.query<Tracker>(
      `select request_id, user_id, participants, status from profile.dsr
        where kind = 'export' and ((status = 'READY' and expires_at <= now()) or (${STUCK}))
        order by created_at limit 100`,
    );
    return rows;
  });
  let expired = 0;
  let failed = 0;
  for (const t of due) {
    if (Date.now() > deadline) break;
    try {
      await deps.exports.delete(exportKeys(t.request_id, t.participants));
      await deps.db.run(SYSTEM, (tx) =>
        tx.query(
          `update profile.dsr set status = case when status = 'READY' then 'EXPIRED' else 'FAILED' end, updated_at = now()
            where request_id = $1 and status = $2`,
          [t.request_id, t.status],
        ),
      );
      expired += 1;
    } catch (error) {
      deps.onError?.(t.request_id, error);
      failed += 1;
    }
  }
  return { expired, expireFailed: failed };
}

/** The `gdpr-exports` job (every minute while there is work): assembly first, then expiry. */
export async function runExportJob(deps: ExportDeps) {
  const deadline = Date.now() + RUN_BUDGET_MS;
  return { ...(await assembleExports(deps, deadline)), ...(await expireExports(deps, deadline)) };
}

/** Deletes every export object of the user (parts and archives), for erasure. Throws on failure, so erasure fails closed. */
export async function deleteUserExports(tx: Sql, exports: ExportStore, userId: string): Promise<number> {
  const { rows } = await tx.query<Tracker>(
    `select request_id, user_id, participants from profile.dsr where user_id = $1 and kind = 'export'`,
    [userId],
  );
  const keys = rows.flatMap((t) => exportKeys(t.request_id, t.participants));
  if (keys.length > 0) await exports.delete(keys);
  return rows.length;
}

type Command = GetObjectCommand | PutObjectCommand | DeleteObjectsCommand;
type Env = Record<string, string | undefined>;

/**
 * `ExportStore` on Supabase Storage through its S3 protocol, with the Storage S3 key (never `service_role`).
 * Unconfigured, every call answers 503 DEPENDENCY_UNAVAILABLE, so nothing is reported as delivered or deleted.
 * A breaker (README §12.4), as exam-artifacts has, opens after 5 failures in a row for 30 s. Signing is local and
 * bypasses it.
 * shortcut: breaker state is per function instance, like exam-artifacts'; share it in Postgres if instances multiply.
 */
export function s3ExportStore(
  env: Env = process.env,
  send?: (command: Command) => Promise<unknown>,
  now: () => number = Date.now,
): ExportStore {
  let client: S3Client | undefined;
  let failures = 0;
  let openUntil = 0;
  const s3 = () => {
    const endpoint = env['SUPABASE_S3_ENDPOINT'];
    const accessKeyId = env['SUPABASE_S3_ACCESS_KEY_ID'];
    const secretAccessKey = env['SUPABASE_S3_SECRET_ACCESS_KEY'];
    if (!endpoint || !accessKeyId || !secretAccessKey) throw problems.dependencyUnavailable();
    return (client ??= new S3Client({ endpoint, region: env['SUPABASE_S3_REGION'] ?? 'eu-central-1', forcePathStyle: true, credentials: { accessKeyId, secretAccessKey } }));
  };
  const call = async <T>(command: Command): Promise<T> => {
    if (now() < openUntil) throw new Error('gdpr-exports storage breaker open');
    try {
      const out = (await (send ? send(command) : s3().send(command as never, { abortSignal: AbortSignal.timeout(TIMEOUT_MS) }))) as T;
      failures = 0;
      return out;
    } catch (error) {
      if (++failures >= 5) {
        failures = 0;
        openUntil = now() + 30_000;
      }
      throw error;
    }
  };
  return {
    async get(key) {
      const out = await call<GetObjectCommandOutput>(new GetObjectCommand({ Bucket: BUCKET, Key: key }));
      if (!out.Body) throw new Error('gdpr-exports object has no body');
      return out.Body.transformToByteArray();
    },
    async put(key, body) {
      await call(new PutObjectCommand({ Bucket: BUCKET, Key: key, Body: body, ContentType: 'application/zip' }));
    },
    async delete(keys) {
      for (let i = 0; i < keys.length; i += 1000) {
        const Objects = keys.slice(i, i + 1000).map((Key) => ({ Key }));
        const out = await call<DeleteObjectsCommandOutput>(new DeleteObjectsCommand({ Bucket: BUCKET, Delete: { Objects, Quiet: true } }));
        if ((out.Errors ?? []).length > 0) throw new Error(`gdpr-exports delete failed for ${out.Errors?.length} objects`);
      }
    },
    sign: async (key, ttlSec) => getSignedUrl(s3(), new GetObjectCommand({ Bucket: BUCKET, Key: key }), { expiresIn: ttlSec }),
  };
}
