import { DEFAULT_VISIBILITY_SEC, MAX_BATCH, drainQueue, verifyConsumerToken } from '@qmath/events';
import type { Database, DrainLogEntry, DrainResult } from '@qmath/events';
import { problems } from '@qmath/server';
import type { HttpResult, SharedSecrets } from '@qmath/server';
import type { ModuleDb } from '../../db.js';
import type { CityEngine, WriteExportPart } from './handlers.js';
import { gamificationEventHandlers } from './handlers.js';

/** Stop starting batches after this long: the route's budget is 30 s (`maxDuration`), and a batch can take several seconds. */
const DRAIN_BUDGET_MS = 15_000;

export interface GamificationConsumerDeps {
  db: ModuleDb;
  /** Current and previous `CONSUMER_SECRET` (runbooks README, secret rotation). */
  secrets: () => SharedSecrets;
  /** Stores GDPR export parts in the `gdpr-exports` bucket (events.md §6.2). */
  writeExportPart: WriteExportPart;
  /** The city engine the study events drive. */
  engine: CityEngine;
  /** Receives one entry per message: IDs and outcomes only. */
  log?: (entry: DrainLogEntry) => void;
  now?: () => number;
}

/**
 * `ModuleDb` as the `@qmath/events` `Database`. Consumers act as the module itself (`qm.actor = 'system'`): there is no
 * student JWT, and the policies on `gamification` tables admit the system actor.
 */
function drainDatabase(db: ModuleDb): Database {
  return {
    query: (text, values) => db.run({ kind: 'system' }, (tx) => tx.query(text, values)),
    transaction: (fn) => db.run({ kind: 'system' }, fn),
  };
}

/**
 * `POST /api/internal/consumers/gamification` (events.md §2): checks the `pg_net` bearer token, then drains `gamification_events`
 * in batches of 10 until the queue is empty or the time budget is spent. Answers with message counts.
 */
export function createGamificationConsumer(deps: GamificationConsumerDeps) {
  const now = deps.now ?? Date.now;
  const database = drainDatabase(deps.db);
  const handlers = gamificationEventHandlers({ engine: deps.engine, writeExportPart: deps.writeExportPart });

  return async function consume(request: Request): Promise<HttpResult> {
    if (!verifyConsumerToken(request.headers.get('authorization'), 'gamification', deps.secrets(), now() / 1000)) {
      throw problems.unauthenticated();
    }
    const total: DrainResult = { read: 0, handled: 0, duplicate: 0, tombstoned: 0, ignored: 0, 'dead-lettered': 0, failed: 0 };
    const deadline = now() + DRAIN_BUDGET_MS;
    let read: number;
    do {
      const batch = await drainQueue({
        db: database,
        module: 'gamification',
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
