import { DEFAULT_VISIBILITY_SEC, MAX_BATCH, drainQueue, verifyConsumerToken } from '@qmath/events';
import type { Database, DrainLogEntry, DrainResult } from '@qmath/events';
import { problems } from '@qmath/server';
import type { HttpResult, SharedSecrets } from '@qmath/server';
import type { ModuleDb } from '../../db.js';
import { linksOrNone, type ReadTopicLinks, type TopicLinks } from '../engine/topic-links.js';
import type { Learner, WriteExportPart } from './handlers.js';
import { adaptiveEventHandlers } from './handlers.js';

/** Stop starting batches after this long: the route's budget is 30 s (`maxDuration`), and a batch can take several seconds. */
const DRAIN_BUDGET_MS = 15_000;

export interface AdaptiveConsumerDeps {
  db: ModuleDb;
  /** Current and previous `CONSUMER_SECRET` (runbooks README, secret rotation). */
  secrets: () => SharedSecrets;
  /** Stores GDPR export parts in the `gdpr-exports` bucket (events.md §6.2). */
  writeExportPart: WriteExportPart;
  /** The adaptive engine the learning events drive. */
  learner: Learner;
  /** From content/course-plan. When it fails, the error goes to `onError` and the topics are ranked without links. */
  topicLinks: ReadTopicLinks;
  onError: (error: unknown) => void;
  /** Receives one entry per message: IDs and outcomes only. */
  log?: (entry: DrainLogEntry) => void;
  now?: () => number;
}

/**
 * `ModuleDb` as the `@qmath/events` `Database`. Consumers act as the module itself (`qm.actor = 'system'`): there is no
 * student JWT, and the policies on `adaptive` tables admit the system actor. `ready` runs before each transaction opens.
 */
function drainDatabase(db: ModuleDb, ready: () => Promise<unknown>): Database {
  return {
    query: (text, values) => db.run({ kind: 'system' }, (tx) => tx.query(text, values)),
    transaction: async (fn) => {
      await ready();
      return db.run({ kind: 'system' }, fn);
    },
  };
}

/**
 * `POST /api/internal/consumers/adaptive` (events.md §2): checks the `pg_net` bearer token, then drains `adaptive_events`
 * in batches of 10 until the queue is empty or the time budget is spent. Answers with message counts.
 */
export function createAdaptiveConsumer(deps: AdaptiveConsumerDeps) {
  const now = deps.now ?? Date.now;

  return async function consume(request: Request): Promise<HttpResult> {
    if (!verifyConsumerToken(request.headers.get('authorization'), 'adaptive', deps.secrets(), now() / 1000)) {
      throw problems.unauthenticated();
    }
    // Read once for each call that has a message, so a changed link counts at the next one.
    let links: Promise<TopicLinks> | undefined;
    const topicLinks = () => (links ??= linksOrNone(deps.topicLinks, deps.onError));
    const database = drainDatabase(deps.db, topicLinks);
    const handlers = adaptiveEventHandlers({ learner: deps.learner, writeExportPart: deps.writeExportPart, topicLinks, now });
    const total: DrainResult = { read: 0, handled: 0, duplicate: 0, tombstoned: 0, ignored: 0, 'dead-lettered': 0, failed: 0 };
    const deadline = now() + DRAIN_BUDGET_MS;
    let read: number;
    do {
      const batch = await drainQueue({
        db: database,
        module: 'adaptive',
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
