import { DEFAULT_VISIBILITY_SEC, drainQueue, verifyConsumerToken } from '@qmath/events';
import type { Database, DrainLogEntry, DrainResult } from '@qmath/events';
import { problems } from '@qmath/server';
import type { HttpResult, SharedSecrets } from '@qmath/server';
import type { ModuleDb } from '../../db.js';
import type { StripeAccounts, WriteExportPart } from './handlers.js';
import { billingEventHandlers } from './handlers.js';

// A message can make a Stripe call of 3 s x 2 attempts, so a batch of 3 takes up to 18 s: a batch started just before
// the 10 s drain window closes still ends inside the 30 s route budget (ADR-0032).
const DRAIN_BUDGET_MS = 10_000;
const BATCH = 3;

export interface BillingConsumerDeps {
  db: ModuleDb;
  /** Current and previous `CONSUMER_SECRET` (runbooks README, secret rotation). */
  secrets: () => SharedSecrets;
  /** Stores GDPR export parts in the `gdpr-exports` bucket (events.md §6.2). */
  writeExportPart: WriteExportPart;
  /** Cancels subscriptions and deletes customers for erasure (events.md §6.1). */
  stripe: StripeAccounts;
  /** Receives one entry per message: IDs and outcomes only. */
  log?: (entry: DrainLogEntry) => void;
  now?: () => number;
}

/**
 * `ModuleDb` as the `@qmath/events` `Database`. Consumers act as the module itself (`qm.actor = 'system'`): there is no
 * student JWT, and the policies on `billing` tables admit the system actor.
 */
function drainDatabase(db: ModuleDb): Database {
  return {
    query: (text, values) => db.run({ kind: 'system' }, (tx) => tx.query(text, values)),
    transaction: (fn) => db.run({ kind: 'system' }, fn),
  };
}

/**
 * `POST /api/internal/consumers/billing` (events.md §2): checks the `pg_net` bearer token, then drains `billing_events`
 * in batches of 3 until the queue is empty or the time budget is spent. Answers with message counts.
 */
export function createBillingConsumer(deps: BillingConsumerDeps) {
  const now = deps.now ?? Date.now;
  const database = drainDatabase(deps.db);
  const handlers = billingEventHandlers({ writeExportPart: deps.writeExportPart, stripe: deps.stripe });

  return async function consume(request: Request): Promise<HttpResult> {
    if (!verifyConsumerToken(request.headers.get('authorization'), 'billing', deps.secrets(), now() / 1000)) {
      throw problems.unauthenticated();
    }
    const total: DrainResult = { read: 0, handled: 0, duplicate: 0, tombstoned: 0, ignored: 0, 'dead-lettered': 0, failed: 0 };
    const deadline = now() + DRAIN_BUDGET_MS;
    let read: number;
    do {
      const batch = await drainQueue({
        db: database,
        module: 'billing',
        handlers,
        batchSize: BATCH,
        visibilitySec: DEFAULT_VISIBILITY_SEC,
        ...(deps.log === undefined ? {} : { log: deps.log }),
      });
      for (const key of Object.keys(total) as (keyof DrainResult)[]) total[key] += batch[key];
      read = batch.read;
    } while (read === BATCH && now() < deadline);
    return { status: 200, body: total, headers: { 'cache-control': 'no-store' } };
  };
}
