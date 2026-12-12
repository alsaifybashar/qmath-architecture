import { DEFAULT_VISIBILITY_SEC, MAX_BATCH, drainQueue, verifyConsumerToken } from '@qmath/events';
import type { Database, DrainLogEntry, DrainResult } from '@qmath/events';
import { problems } from '@qmath/server';
import type { HttpResult, SharedSecrets } from '@qmath/server';
import type { ModuleDb } from '../../db.js';
import { profileEventHandlers } from './handlers.js';

/** Stop starting batches after this long: the route's budget is 30 s (`maxDuration`), and a batch can take several seconds. */
const DRAIN_BUDGET_MS = 15_000;

export interface ProfileConsumerDeps {
  db: ModuleDb;
  /** Current and previous `CONSUMER_SECRET` (runbooks README, secret rotation). */
  secrets: () => SharedSecrets;
  /** Receives one entry per message: IDs and outcomes only. */
  log?: (entry: DrainLogEntry) => void;
  now?: () => number;
}

/**
 * `POST /api/internal/consumers/profile` (events.md §2): checks the `pg_net` bearer token, then drains `profile_events`
 * as the system actor in batches of 10 until the queue is empty or the time budget is spent.
 * `profile.read_events` moves a message read more than 5 times to `profile_events_dlq`.
 */
export function createProfileConsumer(deps: ProfileConsumerDeps) {
  const now = deps.now ?? Date.now;
  const db: Database = {
    query: (text, values) => deps.db.run({ kind: 'system' }, (tx) => tx.query(text, values)),
    transaction: (fn) => deps.db.run({ kind: 'system' }, fn),
  };
  const handlers = profileEventHandlers();
  return async function consume(request: Request): Promise<HttpResult> {
    if (!verifyConsumerToken(request.headers.get('authorization'), 'profile', deps.secrets(), now() / 1000)) {
      throw problems.unauthenticated();
    }
    const total: DrainResult = { read: 0, handled: 0, duplicate: 0, tombstoned: 0, ignored: 0, 'dead-lettered': 0, failed: 0 };
    const deadline = now() + DRAIN_BUDGET_MS;
    let read: number;
    do {
      const batch = await drainQueue({
        db,
        module: 'profile',
        handlers,
        batchSize: MAX_BATCH,
        visibilitySec: DEFAULT_VISIBILITY_SEC,
        ...(deps.log === undefined ? {} : { log: deps.log }),
      });
      for (const key of Object.keys(total) as (keyof DrainResult)[]) total[key] += batch[key];
      read = batch.read;
    } while (read === MAX_BATCH && now() < deadline);
    return { status: 200, body: total, headers: { 'cache-control': 'no-store' } };
  };
}
