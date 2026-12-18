import { MODELS, createBedrock } from '@qmath/ai-core';
import { eventSourcesOf, parseEventDetailForConsumer } from '@qmath/contracts/events';
import type { EventMeta } from '@qmath/contracts/events';
import { MAX_READS, replayNameOf, verifyConsumerToken } from '@qmath/events';
import type { ConsumedEvent, DrainLogEntry, DrainOutcome, DrainResult } from '@qmath/events';
import { problems } from '@qmath/server';
import type { HttpResult, SharedSecrets } from '@qmath/server';
import { AI_GRADING_QUEUE, createAiGrader } from './grade.js';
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

interface QueueMessage {
  msg_id: string | number;
  read_ct: number;
  message: unknown;
  headers: unknown;
}

/** The message as `ai.grading.requested`, or undefined when it breaks the contract (it can never succeed). */
function parse(message: unknown): ConsumedEvent<'ai.grading.requested'> | undefined {
  const m = (typeof message === 'object' && message !== null ? message : {}) as Record<string, unknown>;
  if (m['detail-type'] !== 'ai.grading.requested' || !(eventSourcesOf('ai.grading.requested') as readonly unknown[]).includes(m['source'])) return undefined;
  const parsed = parseEventDetailForConsumer('ai.grading.requested', { meta: m['meta'], data: m['data'] });
  return parsed.success
    ? { detailType: 'ai.grading.requested', source: m['source'] as string, meta: parsed.data.meta as EventMeta, data: parsed.data.data }
    : undefined;
}

/**
 * Drains `tutor_ai_grading` (events.md §3) one request at a time, for the `pg_net` call to
 * `POST /api/internal/consumers/tutor`. It does not use `drainQueue`, whose transaction would stay open through the model
 * calls (ADR-0047): the read commits on its own and the grader opens only short transactions. A message is read up to
 * MAX_READS + 1 times; the grader parks it as PENDING_AI on the 5th failed read, and the extra read covers a 5th
 * attempt that died before parking. While the grading model's breaker is open nothing is read, so requests stay queued
 * without using up their reads (README §5.4).
 */
export function createAiGradingConsumer(deps: AiGradingConsumerDeps) {
  const now = deps.now ?? Date.now;
  const bedrock = deps.bedrock ?? createBedrock();
  const grade = createAiGrader({ ...deps, bedrock });
  const system = { kind: 'system' } as const;

  return async function consume(request: Request): Promise<HttpResult> {
    if (!verifyConsumerToken(request.headers.get('authorization'), 'tutor', deps.secrets(), now() / 1000)) {
      throw problems.unauthenticated();
    }
    const total: DrainResult = { read: 0, handled: 0, duplicate: 0, tombstoned: 0, ignored: 0, 'dead-lettered': 0, failed: 0 };
    const deadline = now() + DRAIN_BUDGET_MS;
    while (now() < deadline && bedrock.breaker(MODELS.GRADE.profileId).current !== 'OPEN') {
      const { rows } = await deps.db.run(system, (tx) =>
        tx.query<QueueMessage>('select msg_id, read_ct, message, headers from tutor.read_events($1, $2, $3, $4)', [
          1, GRADING_VISIBILITY_SEC, MAX_READS + 1, AI_GRADING_QUEUE,
        ]),
      );
      const msg = rows[0];
      if (!msg) break;
      total.read += 1;
      const msgId = String(msg.msg_id);
      const event = parse(msg.message);
      let outcome: DrainOutcome;
      let errorName: string | undefined;
      try {
        outcome = event
          ? await grade({ msgId, readCt: msg.read_ct, replayName: replayNameOf(msg.headers), event })
          : await deps.db.run(system, async (tx) => {
              const headers = { ...(typeof msg.headers === 'object' && msg.headers !== null ? msg.headers : {}), 'dlq-reason': 'invalid-detail' };
              await tx.query('select pgmq.send($1, $2::jsonb, $3::jsonb)', [`${AI_GRADING_QUEUE}_dlq`, JSON.stringify(msg.message), JSON.stringify(headers)]);
              await tx.query('select pgmq.archive($1, $2::bigint)', [AI_GRADING_QUEUE, msgId]);
              return 'dead-lettered' as const;
            });
      } catch (error) {
        outcome = 'failed';
        errorName = error instanceof Error ? error.name : 'Error';
      }
      total[outcome] += 1;
      deps.log?.({
        module: 'tutor', queue: AI_GRADING_QUEUE, msgId, outcome,
        ...(event ? { detailType: event.detailType, correlationId: event.meta.correlationId } : {}),
        ...(errorName === undefined ? {} : { errorName }),
      });
    }
    return { status: 200, body: total, headers: { 'cache-control': 'no-store' } };
  };
}
