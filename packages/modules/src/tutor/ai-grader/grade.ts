import { MODELS, costUsd, createBedrock } from '@qmath/ai-core';
import type { AskInput, AskResult, ModelSpec } from '@qmath/ai-core';
import type { EventData } from '@qmath/contracts/events';
import type { ConsumedEvent, HandlerContext } from '@qmath/events';
import { ProblemError, ulid } from '@qmath/server';
import type { ModuleDb } from '../../db.js';
import { emitGradingCompleted, emitQuotaExceeded } from '../events/producers.js';
import type { LadderStep } from '../quotas/ladder.js';
import { POOL_EXHAUSTED, createQuotas } from '../quotas/reserve.js';
import type { Quotas, Reservation } from '../quotas/reserve.js';
import { MAX_TOKENS, PROMPT_VERSION, gradingRequest, parseVerdict } from './prompts/grader.js';
import type { Verdict } from './prompts/grader.js';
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

type GradingRequested = ConsumedEvent<'ai.grading.requested'>;
type Completed = EventData<'ai.grading.completed'>;
type Status = Completed['status'];
type Result = Omit<Completed, 'requestId' | 'attemptId' | 'status' | 'promptVersion'>;
interface Input {
  item: GradingRequested['data']['items'][number];
  answer: string;
  pack: string;
}

export const GRADING_BUDGET_MS = 150_000;
// README §5.4: escalate to Sonnet on low confidence; NEEDS_REVIEW when the two models disagree.
const ESCALATE_BELOW = 0.7;
const DISAGREE_ABOVE = 0.2;
// Larger inputs go to human review rather than buying an expensive call.
const MAX_INPUT_CHARS = 12_000;
const CHARS_PER_TOKEN = 3;
const CONCURRENCY = 4;
// Errors that mean Bedrock never accepted the request, so nothing was charged (as in the tutor stream).
const UNCHARGED = new Set(['BreakerOpenError', 'ThrottlingException', 'ServiceQuotaExceededException', 'ValidationException', 'AccessDeniedException', 'ResourceNotFoundException']);

const micros = (usd: number) => Math.ceil(usd * 1_000_000);
const oversized = (i: Input) => i.answer.length > MAX_INPUT_CHARS || i.pack.length > MAX_INPUT_CHARS;
const mayEscalate = (step: LadderStep) => !step.haikuOnly && !step.noDeep;
const worstCost = (spec: ModelSpec, i: Input, maxTokens: number) =>
  micros(costUsd(spec.profileId, { inputTokens: Math.ceil(JSON.stringify(gradingRequest(i.pack, i.answer, i.item.maxScore)).length / CHARS_PER_TOKEN), outputTokens: maxTokens }));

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
 * The `ai.grading.requested` handler for `tutor_ai_grading` (README §5.4, ADR-0015, ADR-0035, ADR-0036). One reservation
 * covers every answer of the request; each answer is graded step by step by Haiku and escalated to Sonnet on low
 * confidence or when it contradicts the symbolic check. Feedback goes to `exam-artifacts` under the user's prefix and the
 * result to exams as `ai.grading.completed`; AI scores are always provisional. After the cap cut-off the request is parked
 * in `tutor.pending_ai_grading` (PENDING_AI). Runs in the drain transaction; reserve and settle commit on their own, so
 * the pool row is never locked during a model call.
 */
export function createAiGrader(deps: AiGraderDeps) {
  const bedrock = deps.bedrock ?? createBedrock();
  const store = deps.store ?? s3GradingStore();
  const quotas = deps.quotas ?? createQuotas(deps.db);
  const budgetMs = deps.budgetMs ?? GRADING_BUDGET_MS;

  return async function grade(event: GradingRequested, { tx, sideEffects }: HandlerContext): Promise<void> {
    // A replay must not buy a second grade: the original result already reached exams.
    if (!sideEffects) return;
    const d = event.data;
    const cause = { correlationId: event.meta.correlationId, causationId: event.meta.eventId };
    const report = (status: Status, result: Result = { items: [], modelPath: 'haiku', inputTokens: 0, outputTokens: 0, costMicroUsd: 0 }) =>
      emitGradingCompleted(tx, { requestId: d.requestId, attemptId: d.attemptId, status, promptVersion: PROMPT_VERSION, ...result }, cause);
    const finish = async (status: Status, result?: Result) => {
      await tx.query('delete from tutor.pending_ai_grading where request_id = $1', [d.requestId]);
      await report(status, result);
    };

    const keys = d.items.map((i) => answerKey(d.userId, i.answerS3Key));
    if (keys.some((k) => k === undefined)) return finish('FAILED');
    const inputs: Input[] = await Promise.all(
      d.items.map(async (item, n) => {
        const [answer, pack] = await Promise.all([store.read('exam-artifacts', keys[n] as string), store.read('content-assets', item.gradingPackKey)]);
        if (answer === undefined || pack === undefined) throw Object.assign(new Error('grading input is missing'), { name: 'GradingInputMissing' });
        return { item, answer, pack };
      }),
    );

    let reservation: Reservation;
    try {
      reservation = await quotas.reserve({
        reservationId: ulid(),
        userId: d.userId,
        tenantId: event.meta.tenantId,
        kind: 'grading',
        deep: false,
        units: d.items.length,
        costMicros: (step) =>
          inputs.reduce(
            (sum, i) =>
              oversized(i) ? sum : sum + worstCost(MODELS.GRADE, i, MAX_TOKENS.grade) + (mayEscalate(step) ? worstCost(MODELS.GRADE_ESCALATE, i, MAX_TOKENS.escalate) : 0),
            0,
          ),
      });
    } catch (error) {
      if (!(error instanceof ProblemError)) throw error;
      const scope = error.extra?.['scope'];
      if (error.code === 'QUOTA_EXCEEDED' && scope === 'grading') {
        await emitQuotaExceeded(tx, { userId: d.userId, tier: d.tier, window: 'grading', resetsAt: String(error.extra?.['resetsAt']) }, cause);
        return finish('QUOTA_EXCEEDED');
      }
      if ((error.code === 'QUOTA_EXCEEDED' && scope === 'global') || (error.code === 'TUTOR_UNAVAILABLE' && error.detail === POOL_EXHAUSTED)) {
        // Re-parking a re-driven request only bumps parked_at: exams already knows it is PENDING_AI.
        const { rows } = await tx.query<{ parked: boolean }>(
          `insert into tutor.pending_ai_grading (pending_id, envelope, tenant_id) values ($1, $2::jsonb, $3)
           on conflict (request_id) do update set parked_at = now() returning (xmax = 0) as parked`,
          [ulid(), JSON.stringify({ source: event.source, 'detail-type': event.detailType, meta: event.meta, data: d }), event.meta.tenantId],
        );
        if (rows[0]?.parked) await report('PENDING_AI');
        return;
      }
      if (error.code === 'FORBIDDEN') return finish('FAILED');
      throw error;
    }

    const stop = new AbortController();
    const signal = AbortSignal.any([AbortSignal.timeout(budgetMs), stop.signal]);
    let charged = false;
    const call = async (spec: ModelSpec, i: Input, maxTokens: number) => {
      try {
        const out = await bedrock.converse({ model: spec, ...gradingRequest(i.pack, i.answer, i.item.maxScore), maxTokens, signal });
        charged = true;
        return {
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
      const calls = [];
      let final: Verdict | undefined;
      let review = true;
      if (!oversized(i)) {
        const first = await call(MODELS.GRADE, i, MAX_TOKENS.grade);
        calls.push(first);
        const a = first.verdict;
        const doubtful = !a || a.confidence < ESCALATE_BELOW || (symbolicFinalCorrect !== undefined && a.finalAnswerCorrect !== symbolicFinalCorrect);
        // An open Sonnet breaker means no second opinion (review), not a retry that would burn the request's reads.
        const second =
          doubtful && mayEscalate(reservation.step)
            ? await call(MODELS.GRADE_ESCALATE, i, MAX_TOKENS.escalate).catch((error: unknown) => {
                if ((error as Error).name === 'BreakerOpenError') return undefined;
                throw error;
              })
            : undefined;
        if (second) calls.push(second);
        const b = second?.verdict;
        final = b ?? a;
        review = !final || (doubtful && !b) || (a !== undefined && b !== undefined && Math.abs(a.score - b.score) > DISAGREE_ABOVE * maxScore);
      }
      const score = final?.score ?? 0;
      const confidence = final?.confidence ?? 0;
      const feedbackS3Key = `${d.userId}/${d.attemptId}/${questionId}.feedback.json`;
      await store.writeFeedback(
        feedbackS3Key,
        JSON.stringify({ questionId, score, maxScore, provisional: true, confidence, needsReview: review, steps: final?.steps ?? [], feedback: final?.feedback ?? '', promptVersion: PROMPT_VERSION }),
      );
      return { item: { questionId, score, maxScore, provisional: true, confidence, feedbackS3Key }, review, escalated: calls.length > 1, calls };
    };

    let graded: Awaited<ReturnType<typeof gradeItem>>[];
    try {
      graded = await inPool(inputs, gradeItem, stop);
    } catch (error) {
      if (charged) {
        // Bedrock may have charged: keep the cap true with the reserved worst case, but give the answers back to the
        // student's quota, since the retry counts them again.
        await quotas.settle(reservation, undefined);
        await deps.db.run({ kind: 'system' }, (sql) =>
          sql.query(
            `update tutor.usage_counters set graded = greatest(graded - $3, 0)
              where user_id = $1 and period = 'month' and period_start = $2::date`,
            [reservation.userId, reservation.month, reservation.units],
          ),
        );
      } else {
        await quotas.release(reservation);
      }
      throw error;
    }

    const calls = graded.flatMap((g) => g.calls);
    const costMicroUsd = calls.reduce((s, c) => s + c.cost, 0);
    await quotas.settle(reservation, costMicroUsd);
    await finish(graded.some((g) => g.review) ? 'NEEDS_REVIEW' : 'COMPLETED', {
      items: graded.map((g) => g.item),
      modelPath: graded.some((g) => g.escalated) ? 'haiku+sonnet' : 'haiku',
      inputTokens: calls.reduce((s, c) => s + c.inputTokens, 0),
      outputTokens: calls.reduce((s, c) => s + c.outputTokens, 0),
      costMicroUsd,
    });
  };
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
