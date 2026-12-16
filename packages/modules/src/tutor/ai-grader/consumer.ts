import { MODELS, createBedrock } from '@qmath/ai-core';
import { drainQueue, verifyConsumerToken } from '@qmath/events';
import type { DrainLogEntry, DrainResult } from '@qmath/events';
import { problems } from '@qmath/server';
import type { HttpResult, SharedSecrets } from '@qmath/server';
import { drainDatabase } from '../events/consumer.js';
import { createAiGrader } from './grade.js';
import type { AiGraderDeps } from './grade.js';

/** Stop starting requests after this long. With one request's model budget (150 s) it fits the 300 s route. */
const DRAIN_BUDGET_MS = 90_000;
/** Longer than one request can take (model budget, Storage reads, settle), so a request is never graded twice at once. */
export const GRADING_VISIBILITY_SEC = 240;

export interface AiGradingConsumerDeps extends AiGraderDeps {
  /** Current and previous `CONSUMER_SECRET` (runbooks README, secret rotation). */
  secrets: () => SharedSecrets;
  log?: (entry: DrainLogEntry) => void;
  now?: () => number;
}

/**
 * Drains `tutor_ai_grading` (events.md §3) one request at a time, for the `pg_net` call to
 * `POST /api/internal/consumers/tutor`. While the grading model's breaker is open nothing is read, so requests stay
 * queued without using up their reads (README §5.4).
 */
export function createAiGradingConsumer(deps: AiGradingConsumerDeps) {
  const now = deps.now ?? Date.now;
  const bedrock = deps.bedrock ?? createBedrock();
  const handlers = { 'ai.grading.requested': createAiGrader({ ...deps, bedrock }) };
  const database = drainDatabase(deps.db);

  return async function consume(request: Request): Promise<HttpResult> {
    if (!verifyConsumerToken(request.headers.get('authorization'), 'tutor', deps.secrets(), now() / 1000)) {
      throw problems.unauthenticated();
    }
    const total: DrainResult = { read: 0, handled: 0, duplicate: 0, tombstoned: 0, ignored: 0, 'dead-lettered': 0, failed: 0 };
    const deadline = now() + DRAIN_BUDGET_MS;
    while (now() < deadline && bedrock.breaker(MODELS.GRADE.profileId).current !== 'OPEN') {
      const batch = await drainQueue({
        db: database,
        module: 'tutor',
        queue: 'tutor_ai_grading',
        handlers,
        batchSize: 1,
        visibilitySec: GRADING_VISIBILITY_SEC,
        ...(deps.log === undefined ? {} : { log: deps.log }),
      });
      for (const key of Object.keys(total) as (keyof DrainResult)[]) total[key] += batch[key];
      if (batch.read === 0) break;
    }
    return { status: 200, body: total, headers: { 'cache-control': 'no-store' } };
  };
}
