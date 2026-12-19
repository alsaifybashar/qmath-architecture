import { MODELS, costUsd, createBedrock } from '@qmath/ai-core';
import type { AskInput, AskResult, ModelSpec } from '@qmath/ai-core';
import type { EventData } from '@qmath/contracts/events';
import { MAX_READS } from '@qmath/events';
import type { ConsumedEvent, DrainOutcome, Sql } from '@qmath/events';
import { ProblemError, ulid } from '@qmath/server';
import type { ModuleDb } from '../../db.js';
import { emitGradingCompleted, emitQuotaExceeded } from '../events/producers.js';
import type { LadderStep } from '../quotas/ladder.js';
import { POOL_EXHAUSTED, createQuotas } from '../quotas/reserve.js';
import type { Quotas, Reservation } from '../quotas/reserve.js';
import { MAX_TOKENS, PROMPT_VERSION, gradingRequest, parseVerdict } from './prompts/grader.js';
import { s3GradingStore } from './store.js';
import type { GradingStore } from './store.js';

/** The part of @qmath/ai-core's Bedrock client the grader uses. */
export interface GradingModel {
  breaker(profileId: string): { readonly current: string };
  converse(input: AskInput): Promise<AskResult>;
}

export interface AiGraderDeps {
  db: ModuleDb;
  /** Defaults to @qmath/ai-core's eu. Bedrock client. */
  bedrock?: GradingModel;
  /** Defaults to Supabase Storage (`exam-artifacts`, `content-assets`). */
  store?: GradingStore;
  quotas?: Quotas;
  /** Time for one request's model calls; past it they are aborted and the message is retried. */
  budgetMs?: number;
}

/** One message read from `tutor_ai_grading`. */
export interface GradingMessage {
  msgId: string;
  readCt: number;
  /** Set when a replay re-enqueued it: apply no side effects. */
  replayName: string | null;
  event: ConsumedEvent<'ai.grading.requested'>;
}

type Completed = EventData<'ai.grading.completed'>;
type Status = Completed['status'];
type Result = Omit<Completed, 'requestId' | 'attemptId' | 'status' | 'promptVersion'>;
type Outcome = { status: Status; result?: Result; reservation?: Reservation } | { park: 'budget'; quotaResetsAt?: string };
interface Input {
  item: ConsumedEvent<'ai.grading.requested'>['data']['items'][number];
  answer: string;
  pack: string;
}

export const AI_GRADING_QUEUE = 'tutor_ai_grading';
export const GRADING_BUDGET_MS = 150_000;
/** ADR-0047: parked requests get at most this many daily re-drives before the grader gives up. */
export const MAX_DAILY_REDRIVES = 7;
// README §5.4, ADR-0047: escalate to Sonnet on low confidence. Whenever Sonnet grades, its grade stands, which covers
// the "more than 20 % apart" rule.
const ESCALATE_BELOW = 0.7;
// Larger answers or packs go straight to Sonnet (ADR-0047).
const MAX_INPUT_CHARS = 12_000;
const CHARS_PER_TOKEN = 3;
const CONCURRENCY = 4;
// Errors that mean Bedrock never accepted the request, so nothing was charged (as in the tutor stream).
const UNCHARGED = new Set(['BreakerOpenError', 'ThrottlingException', 'ServiceQuotaExceededException', 'ValidationException', 'AccessDeniedException', 'ResourceNotFoundException']);

const micros = (usd: number) => Math.ceil(usd * 1_000_000);
const oversized = (i: Input) => i.answer.length > MAX_INPUT_CHARS || i.pack.length > MAX_INPUT_CHARS;
const mayEscalate = (step: LadderStep) => !step.haikuOnly && !step.noDeep;
const prompt = (i: Input) => gradingRequest(i.pack, i.answer, i.item.maxScore, i.item.symbolicFinalCorrect);
const worstCost = (spec: ModelSpec, i: Input, maxTokens: number) =>
  micros(costUsd(spec.profileId, { inputTokens: Math.ceil(JSON.stringify(prompt(i)).length / CHARS_PER_TOKEN), outputTokens: maxTokens }));
const named = (name: string, message: string) => Object.assign(new Error(message), { name });

/**
 * The answer key inside `exam-artifacts`, which must sit under the user's own prefix (TUT-06a). The contract fixture
 * writes the bucket as the first segment, so that prefix is accepted. Anything else is refused: a request must never make
 * the grader read another student's answer.
 */
function answerKey(userId: string, key: string): string | undefined {
  const k = key.startsWith('exam-artifacts/') ? key.slice('exam-artifacts/'.length) : key;
  return k.startsWith(`${userId}/`) && !k.includes('..') ? k : undefined;
}

/**
 * Grades one `ai.grading.requested` from `tutor_ai_grading` (README §5.4, ADR-0015, ADR-0035, ADR-0047). No transaction
 * is open during a Storage read or a model call. (1) Short transactions check the request (processed event, tombstone,
 * replay) and, after the Storage reads, `reserve` the worst case against the hard cap. (2) The models run with no
 * connection held. (3) One short transaction saves the result: outbox event, processed event, archive and the settled
 * cost commit together or not at all. A crash before (3) commits leaves the message to come back after its visibility
 * timeout and the open reservation to the sweep, which settles it at its worst case and gives its answers back. After
 * (3) a redelivery finds the processed event and is a no-op.
 *
 * Each answer is graded step by step by Haiku and escalated to Sonnet on low confidence or when it contradicts the
 * symbolic check; oversized ones go straight to Sonnet. If Sonnet is unavailable (ladder or breaker) Haiku's grade
 * stands. The AI grade is final. Retry window (ADR-0047): no budget parks the request as PENDING_AI at once, an error
 * parks it on the 5th read; after the 7th daily re-drive it is reported QUOTA_EXCEEDED or FAILED. Invalid input is
 * FAILED at once.
 */
export function createAiGrader(deps: AiGraderDeps) {
  const bedrock = deps.bedrock ?? createBedrock();
  const store = deps.store ?? s3GradingStore();
  const quotas = deps.quotas ?? createQuotas(deps.db);
  const budgetMs = deps.budgetMs ?? GRADING_BUDGET_MS;
  const inTx = <T>(fn: (tx: Sql) => Promise<T>) => deps.db.run({ kind: 'system' }, fn);

  return async function grade(m: GradingMessage): Promise<DrainOutcome> {
    const { event } = m;
    const d = event.data;
    const cause = { correlationId: event.meta.correlationId, causationId: event.meta.eventId };
    const archive = (tx: Sql) => tx.query('select pgmq.archive($1, $2::bigint)', [AI_GRADING_QUEUE, m.msgId]);
    /** Records `meta.eventId` and archives; false when another delivery already recorded it. */
    const record = async (tx: Sql) => {
      const fresh = await tx.query('insert into tutor.processed_events (event_id) values ($1) on conflict do nothing returning event_id', [event.meta.eventId]);
      await archive(tx);
      return fresh.rows.length > 0;
    };
    const report = (tx: Sql, status: Status, result: Result = { items: [], modelPath: 'haiku', inputTokens: 0, outputTokens: 0, costMicroUsd: 0 }) =>
      emitGradingCompleted(tx, { requestId: d.requestId, attemptId: d.attemptId, status, promptVersion: PROMPT_VERSION, ...result }, cause);
    const finish = async (tx: Sql, status: Status, result?: Result): Promise<DrainOutcome> => {
      if (!(await record(tx))) return 'duplicate';
      await tx.query('delete from tutor.pending_ai_grading where request_id = $1', [d.requestId]);
      await report(tx, status, result);
      return 'handled';
    };
    const park = async (tx: Sql, reason: 'budget' | 'error', quotaResetsAt?: string): Promise<DrainOutcome> => {
      const { rows: was } = await tx.query<{ daily_redrives: number }>(
        'select daily_redrives from tutor.pending_ai_grading where request_id = $1 for update',
        [d.requestId],
      );
      if ((was[0]?.daily_redrives ?? 0) >= MAX_DAILY_REDRIVES) return finish(tx, reason === 'budget' ? 'QUOTA_EXCEEDED' : 'FAILED');
      if (!(await record(tx))) return 'duplicate';
      // Re-parking a re-driven request only updates the row: exams already knows it is PENDING_AI.
      const { rows } = await tx.query<{ parked: boolean }>(
        `insert into tutor.pending_ai_grading (pending_id, envelope, tenant_id, reason) values ($1, $2::jsonb, $3, $4)
         on conflict (request_id) do update set parked_at = now(), reason = excluded.reason returning (xmax = 0) as parked`,
        [ulid(), JSON.stringify({ source: event.source, 'detail-type': event.detailType, meta: event.meta, data: d }), event.meta.tenantId, reason],
      );
      if (rows[0]?.parked) {
        if (quotaResetsAt !== undefined) await emitQuotaExceeded(tx, { userId: d.userId, tier: d.tier, window: 'grading', resetsAt: quotaResetsAt }, cause);
        await report(tx, 'PENDING_AI');
      }
      return 'handled';
    };

    const keys = d.items.map((i) => answerKey(d.userId, i.answerS3Key));
    const early = await inTx(async (tx): Promise<DrainOutcome | undefined> => {
      if ((await tx.query('select 1 from tutor.processed_events where event_id = $1', [event.meta.eventId])).rows.length > 0) {
        await archive(tx);
        return 'duplicate';
      }
      if ((await tx.query('select 1 from tutor.tombstones where user_id = $1', [d.userId])).rows.length > 0) {
        return (await record(tx)) ? 'tombstoned' : 'duplicate';
      }
      // A replay must not buy a second grade: the original result already reached exams.
      if (m.replayName !== null) return (await record(tx)) ? 'handled' : 'duplicate';
      if (keys.some((k) => k === undefined)) return finish(tx, 'FAILED');
      // Read MAX_READS + 1 times only when the 5th attempt died before it could park.
      if (m.readCt > MAX_READS) return park(tx, 'error');
      return undefined;
    });
    if (early !== undefined) return early;

    let outcome: Outcome;
    try {
      outcome = await gradeRequest(event, keys as string[]);
    } catch (error) {
      if (m.readCt < MAX_READS) throw error;
      return inTx((tx) => park(tx, 'error'));
    }
    if ('park' in outcome) {
      const { park: reason, quotaResetsAt } = outcome;
      return inTx((tx) => park(tx, reason, quotaResetsAt));
    }
    const { status, result, reservation } = outcome;
    const save = (tx: Sql) => finish(tx, status, result);
    return reservation ? quotas.settle(reservation, result?.costMicroUsd, save) : inTx(save);
  };

  /** Storage, reservation, models and feedback files; the caller saves the result and settles. Throws to retry. */
  async function gradeRequest(event: ConsumedEvent<'ai.grading.requested'>, keys: string[]): Promise<Outcome> {
    const d = event.data;
    const inputs: Input[] = await Promise.all(
      d.items.map(async (item, n) => {
        const [answer, pack] = await Promise.all([store.read('exam-artifacts', keys[n] as string), store.read('content-assets', item.gradingPackKey)]);
        if (answer === undefined || pack === undefined) throw named('GradingInputMissing', 'grading input is missing');
        return { item, answer, pack };
      }),
    );

    let reservation: Reservation;
    try {
      // shortcut: a retry after a crash mid-call reserves again while the abandoned reservation still holds its answers,
      // until the sweep (within 15 min) settles it and gives them back; link reservations to the request if such
      // retries get parked for the grading quota.
      reservation = await quotas.reserve({
        reservationId: ulid(),
        userId: d.userId,
        tenantId: event.meta.tenantId,
        kind: 'grading',
        deep: false,
        units: d.items.length,
        costMicros: (step) =>
          inputs.reduce((sum, i) => sum + worstCost(MODELS.GRADE, i, MAX_TOKENS.grade) + (mayEscalate(step) ? worstCost(MODELS.GRADE_ESCALATE, i, MAX_TOKENS.escalate) : 0), 0),
      });
    } catch (error) {
      if (!(error instanceof ProblemError)) throw error;
      const scope = error.extra?.['scope'];
      if (error.code === 'QUOTA_EXCEEDED' && scope === 'grading') return { park: 'budget', quotaResetsAt: String(error.extra?.['resetsAt']) };
      if ((error.code === 'QUOTA_EXCEEDED' && scope === 'global') || (error.code === 'TUTOR_UNAVAILABLE' && error.detail === POOL_EXHAUSTED)) {
        return { park: 'budget' };
      }
      if (error.code === 'FORBIDDEN') return { status: 'FAILED' };
      throw error;
    }

    const stop = new AbortController();
    const signal = AbortSignal.any([AbortSignal.timeout(budgetMs), stop.signal]);
    let charged = false;
    const call = async (spec: ModelSpec, i: Input, maxTokens: number) => {
      try {
        const out = await bedrock.converse({ model: spec, ...prompt(i), maxTokens, signal });
        charged = true;
        return {
          spec,
          verdict: parseVerdict(out.text, i.item.maxScore),
          inputTokens: out.usage?.inputTokens ?? 0,
          outputTokens: out.usage?.outputTokens ?? 0,
          cost: out.usage ? micros(costUsd(spec.profileId, out.usage)) : worstCost(spec, i, maxTokens),
        };
      } catch (error) {
        if (!UNCHARGED.has((error as Error).name)) charged = true;
        throw error;
      }
    };

    const gradeItem = async (i: Input) => {
      const { questionId, maxScore, symbolicFinalCorrect } = i.item;
      const calls: Awaited<ReturnType<typeof call>>[] = [];
      const ask = async (spec: ModelSpec, maxTokens: number) => {
        const c = await call(spec, i, maxTokens);
        calls.push(c);
        return c.verdict;
      };
      // Sonnet unavailable (the ladder forbids it or its breaker is open): the other grade stands, no retry.
      const sonnet = async () =>
        mayEscalate(reservation.step)
          ? ask(MODELS.GRADE_ESCALATE, MAX_TOKENS.escalate).catch((error: unknown) => {
              if ((error as Error).name === 'BreakerOpenError') return undefined;
              throw error;
            })
          : undefined;
      const big = oversized(i);
      let final = big ? await sonnet() : undefined;
      if (!final) {
        const a = await ask(MODELS.GRADE, MAX_TOKENS.grade);
        const doubtful = !a || a.confidence < ESCALATE_BELOW || (symbolicFinalCorrect !== undefined && a.finalAnswerCorrect !== symbolicFinalCorrect);
        final = (doubtful && !big ? await sonnet() : undefined) ?? a;
      }
      // No usable verdict from any model: an error like any other, retried and then parked.
      if (!final) throw named('GradingVerdictInvalid', 'no model returned a valid verdict');
      const feedbackS3Key = `${d.userId}/${d.attemptId}/${questionId}.feedback.json`;
      await store.writeFeedback(
        feedbackS3Key,
        JSON.stringify({ questionId, score: final.score, maxScore, confidence: final.confidence, steps: final.steps, feedback: final.feedback, promptVersion: PROMPT_VERSION }),
      );
      return {
        item: { questionId, score: final.score, maxScore, provisional: false, confidence: final.confidence, feedbackS3Key },
        sonnet: calls.some((c) => c.spec === MODELS.GRADE_ESCALATE),
        calls,
      };
    };

    let graded: Awaited<ReturnType<typeof gradeItem>>[];
    try {
      graded = await inPool(inputs, gradeItem, stop);
    } catch (error) {
      if (charged) {
        // Bedrock may have charged: keep the cap true with the reserved worst case, but give the answers back to the
        // student's quota, since the retry counts them again. One transaction, as the sweep does it after a crash. Both
        // counter rows, as reserve and release lock them, so the lock order stays the same.
        await quotas.settle(reservation, undefined, (sql) =>
          sql.query(
            `update tutor.usage_counters set graded = greatest(graded - $4, 0)
              where user_id = $1 and ((period = 'day' and period_start = $2::date) or (period = 'month' and period_start = $3::date))`,
            [reservation.userId, reservation.day, reservation.month, reservation.units],
          ),
        );
      } else {
        await quotas.release(reservation);
      }
      throw error;
    }

    const calls = graded.flatMap((g) => g.calls);
    const costMicroUsd = calls.reduce((s, c) => s + c.cost, 0);
    return {
      status: 'COMPLETED',
      reservation,
      result: {
        items: graded.map((g) => g.item),
        // The contract has no Sonnet-only path: an oversized answer graded by Sonnet alone reports haiku+sonnet too.
        modelPath: graded.some((g) => g.sonnet) ? 'haiku+sonnet' : 'haiku',
        inputTokens: calls.reduce((s, c) => s + c.inputTokens, 0),
        outputTokens: calls.reduce((s, c) => s + c.outputTokens, 0),
        costMicroUsd,
      },
    };
  }
}

/**
 * `fn` over `items` with at most CONCURRENCY in flight, results in input order. The first failure aborts `stop` and is
 * thrown only after every call in flight has ended, so the caller's accounting sees all of them.
 */
async function inPool<T, R>(items: readonly T[], fn: (item: T) => Promise<R>, stop: AbortController): Promise<R[]> {
  const out: R[] = new Array<R>(items.length);
  let next = 0;
  let failure: { error: unknown } | undefined;
  const worker = async () => {
    while (next < items.length && !stop.signal.aborted) {
      const n = next++;
      try {
        out[n] = await fn(items[n] as T);
      } catch (error) {
        failure ??= { error };
        stop.abort();
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, items.length) }, worker));
  if (failure) throw failure.error;
  return out;
}
