import {
  eventSourcesOf,
  isDetailType,
  parseEventDetailForConsumer,
  type DetailType,
  type EventData,
  type EventMeta,
  type Module,
} from '@qmath/contracts/events';
import { replayNameOf } from './replay.js';
import { moduleSchema, type Database, type Sql } from './sql.js';

export const MAX_BATCH = 10;
export const DEFAULT_VISIBILITY_SEC = 60;
export const MAX_READS = 5;

export interface ConsumedEvent<K extends DetailType = DetailType> {
  detailType: K;
  source: string;
  meta: EventMeta;
  data: EventData<K>;
}

export interface HandlerContext {
  /** The transaction that also records `meta.eventId` and archives the message. Write state through it. */
  tx: Sql;
  /** Set when the message was re-enqueued by a replay. */
  replayName: string | null;
  /**
   * False for replays: skip email, push, in-app notifications and Stripe calls, but still apply state. When true, an
   * external call runs before the transaction commits and runs again if the commit fails, so give it an idempotency
   * key derived from `meta.eventId`.
   */
  sideEffects: boolean;
}

export type EventHandlers = {
  [K in DetailType]?: (event: ConsumedEvent<K>, ctx: HandlerContext) => Promise<void>;
};

export type DrainOutcome = 'handled' | 'duplicate' | 'tombstoned' | 'ignored' | 'dead-lettered' | 'failed';

export interface DrainLogEntry {
  module: Module;
  queue: string;
  msgId: string;
  outcome: DrainOutcome;
  detailType?: string;
  correlationId?: string;
  errorName?: string;
}

export interface DrainOptions {
  db: Database;
  module: Module;
  handlers: EventHandlers;
  /** Defaults to `<module>_events`. */
  queue?: string;
  batchSize?: number;
  visibilitySec?: number;
  maxReads?: number;
  /** Receives one entry per message. Entries carry IDs and outcomes only. */
  log?: (entry: DrainLogEntry) => void;
}

export type DrainResult = Record<DrainOutcome, number> & { read: number };

interface QueueMessage {
  msg_id: string | number;
  read_ct: number;
  message: unknown;
  headers: unknown;
}

type Parsed =
  | { ok: true; event: ConsumedEvent }
  | { ok: false; reason: 'unknown-detail-type' | 'invalid-envelope' | 'invalid-detail'; detailType?: string };

function parseMessage(message: unknown): Parsed {
  if (typeof message !== 'object' || message === null) return { ok: false, reason: 'invalid-envelope' };
  const m = message as Record<string, unknown>;
  const detailType = m['detail-type'];
  if (typeof detailType !== 'string' || !isDetailType(detailType)) return { ok: false, reason: 'unknown-detail-type' };
  const parsed = parseEventDetailForConsumer(detailType, { meta: m['meta'], data: m['data'] });
  const source = m['source'];
  if (typeof source !== 'string' || !(eventSourcesOf(detailType) as readonly string[]).includes(source)) {
    return { ok: false, reason: 'invalid-envelope', detailType };
  }
  if (!parsed.success) return { ok: false, reason: 'invalid-detail', detailType };
  return { ok: true, event: { detailType, source, meta: parsed.data.meta as EventMeta, data: parsed.data.data } };
}

function userIdOf(data: unknown): string | null {
  const value = (data as Record<string, unknown> | null)?.['userId'];
  return typeof value === 'string' ? value : null;
}

/**
 * Drains one batch from the module's queue (events.md §2). Each message runs in its own transaction that records
 * `meta.eventId` in `<module>.processed_events`, skips duplicates and tombstoned users, calls the handler and archives
 * the message. A handler error rolls that transaction back, so the message becomes visible again after the
 * visibility timeout; `<module>.read_events` moves it to the dead-letter queue after `maxReads` reads. A message of a
 * known detail-type that breaks the contract can never succeed, so it goes to the dead-letter queue at once. An unknown
 * detail-type is left on the queue: a newer build (after a rollback, for example) may know it, and it dead-letters
 * after `maxReads` reads like any other failure.
 */
export async function drainQueue(opts: DrainOptions): Promise<DrainResult> {
  const schema = moduleSchema(opts.module);
  const queue = opts.queue ?? `${opts.module}_events`;
  if (!queue.startsWith(`${opts.module}_`) || queue.endsWith('_dlq')) {
    throw new Error(`${queue} is not a consumer queue of ${opts.module}`);
  }
  const batch = Math.min(Math.max(Math.trunc(opts.batchSize ?? MAX_BATCH), 1), MAX_BATCH);
  const result: DrainResult = { read: 0, handled: 0, duplicate: 0, tombstoned: 0, ignored: 0, 'dead-lettered': 0, failed: 0 };

  const { rows } = await opts.db.query<QueueMessage>(
    `select msg_id, read_ct, message, headers from ${schema}.read_events($1, $2, $3, $4)`,
    [
      batch,
      Math.max(Math.trunc(opts.visibilitySec ?? DEFAULT_VISIBILITY_SEC), 0),
      Math.min(Math.max(Math.trunc(opts.maxReads ?? MAX_READS), 1), MAX_READS),
      queue,
    ],
  );
  result.read = rows.length;

  for (const msg of rows) {
    const msgId = String(msg.msg_id);
    const parsed = parseMessage(msg.message);
    const base = { module: opts.module, queue, msgId };
    let outcome: DrainOutcome;
    let errorName: string | undefined;
    try {
      if (!parsed.ok && parsed.reason === 'unknown-detail-type') {
        throw Object.assign(new Error('unknown detail-type'), { name: 'UnknownDetailType' });
      }
      outcome = parsed.ok
        ? await opts.db.transaction((tx) => consume(tx, schema, queue, msgId, parsed.event, msg.headers, opts.handlers))
        : await opts.db.transaction((tx) => deadLetter(tx, queue, msgId, msg.message, msg.headers, parsed.reason));
    } catch (err) {
      outcome = 'failed';
      errorName = err instanceof Error ? err.name : 'Error';
    }
    result[outcome] += 1;
    opts.log?.({
      ...base,
      outcome,
      ...(parsed.ok
        ? { detailType: parsed.event.detailType, correlationId: parsed.event.meta.correlationId }
        : parsed.detailType === undefined
          ? {}
          : { detailType: parsed.detailType }),
      ...(errorName === undefined ? {} : { errorName }),
    });
  }
  return result;
}

async function consume(
  tx: Sql,
  schema: string,
  queue: string,
  msgId: string,
  event: ConsumedEvent,
  headers: unknown,
  handlers: EventHandlers,
): Promise<DrainOutcome> {
  let outcome: DrainOutcome;
  const fresh = await tx.query(
    `insert into ${schema}.processed_events (event_id) values ($1) on conflict do nothing returning event_id`,
    [event.meta.eventId],
  );
  const userId = userIdOf(event.data);
  const handler = handlers[event.detailType] as ((e: ConsumedEvent, c: HandlerContext) => Promise<void>) | undefined;
  if (fresh.rows.length === 0) {
    outcome = 'duplicate';
  } else if (userId !== null && (await tx.query(`select 1 from ${schema}.tombstones where user_id = $1`, [userId])).rows.length > 0) {
    outcome = 'tombstoned';
  } else if (handler === undefined) {
    outcome = 'ignored';
  } else {
    const replayName = replayNameOf(headers);
    await handler(event, { tx, replayName, sideEffects: replayName === null });
    outcome = 'handled';
  }
  await tx.query('select pgmq.archive($1, $2::bigint)', [queue, msgId]);
  return outcome;
}

async function deadLetter(
  tx: Sql,
  queue: string,
  msgId: string,
  message: unknown,
  headers: unknown,
  reason: string,
): Promise<DrainOutcome> {
  const merged = { ...(typeof headers === 'object' && headers !== null ? headers : {}), 'dlq-reason': reason };
  await tx.query('select pgmq.send($1, $2::jsonb, $3::jsonb)', [`${queue}_dlq`, JSON.stringify(message), JSON.stringify(merged)]);
  await tx.query('select pgmq.archive($1, $2::bigint)', [queue, msgId]);
  return 'dead-lettered';
}
