import { costUsd, createBedrock, selectModel } from '@qmath/ai-core';
import type { AskInput, ModelSpec, StreamEvent } from '@qmath/ai-core';
import { studentFromClaims } from '@qmath/authz';
import type { TokenVerifier } from '@qmath/authz';
import { PING_INTERVAL_MS, STREAM_RESPONSE_HEADERS, encodeFrame, messageRequest } from '@qmath/contracts/tutor-stream';
import type { StreamFrame } from '@qmath/contracts/tutor-stream';
import type { Sql } from '@qmath/events';
import { checkMaintenance, parseJsonBody, problems, readBody, readIdempotencyKey, ulid } from '@qmath/server';
import { reportError } from '@qmath/server/obs';
import type { MaintenanceChecker } from '@qmath/server';
import type { ModuleDb } from '../../db.js';
import { ULID } from '../domain/schemas.js';
import { emitQuestionAnswered } from '../events/producers.js';
import { quotasFor } from '../quotas/limits.js';
import { createQuotas } from '../quotas/reserve.js';
import type { Quotas, Reservation } from '../quotas/reserve.js';
import * as repo from '../repo/tutor-repo.js';
import { isPromptAttack, scrubPii } from './guardrails.js';
import { s3PackLoader } from './pack.js';
import type { LoadPack } from './pack.js';
import { MAX_TOKENS, PROMPT_VERSION, REFUSAL, STREAM_ERROR, buildSystem, chooseRoute, modelName } from '../prompts/tutor.js';
import type { AnswerRoute } from '../prompts/tutor.js';

/** The part of @qmath/ai-core's Bedrock client the stream uses. */
export interface StreamingModel {
  breaker(profileId: string): { readonly current: string };
  stream(input: AskInput): AsyncGenerator<StreamEvent>;
}

export interface TutorStreamDeps {
  db: ModuleDb;
  maintenance: MaintenanceChecker;
  verifyToken: TokenVerifier;
  accessToken: (request: Request) => Promise<string | undefined>;
  /** Defaults to @qmath/ai-core's eu. Bedrock client (Vercel OIDC role from AWS_ROLE_ARN, AWS_REGION). */
  bedrock?: StreamingModel;
  /** Defaults to the `content-assets` loader. */
  loadPack?: LoadPack;
  quotas?: Quotas;
  now?: () => number;
  pingMs?: number;
}

const HISTORY_TURNS = 6;
// Errors that mean Bedrock never accepted the request, so nothing was charged (see release in quotas/reserve.ts).
const UNCHARGED = new Set(['BreakerOpenError', 'ThrottlingException', 'ServiceQuotaExceededException', 'ValidationException', 'AccessDeniedException', 'ResourceNotFoundException']);
const CHARS_PER_TOKEN = 3;
const MAX_STORED_CHARS = 20_000;

type Locale = 'en' | 'sv';

const micros = (usd: number) => Math.ceil(usd * 1_000_000);

/**
 * `POST /api/tutor/v1/conversations/{conversationId}/messages` (api.md §5, README §5.4, ADR-0035). Pre-flight (exam
 * lock, one active stream per user), local input guardrail, reserve against the quotas and spend pools, route, context
 * pack, then ConverseStream as server-sent events. Every Bedrock call is preceded by a reservation; the actual cost is
 * settled when the stream ends, and the scrubbed Q&A (180 days) and tutor.question.answered commit together.
 */
export function createTutorStream(deps: TutorStreamDeps) {
  const now = deps.now ?? Date.now;
  const quotas = deps.quotas ?? createQuotas(deps.db);
  const pingMs = deps.pingMs ?? PING_INTERVAL_MS;
  const bedrock = deps.bedrock ?? createBedrock();
  const loadPack = deps.loadPack ?? s3PackLoader();

  return async function ask(request: Request, ctx: { correlationId: string; headers: Record<string, string> }, { conversationId }: { conversationId: string }): Promise<Response> {
    const started = now();
    const problem = await checkMaintenance(deps.maintenance, 'tutor', request.method, new URL(request.url).pathname, started);
    if (problem) throw problem;
    const claims = await deps.verifyToken(await deps.accessToken(request));
    const student = studentFromClaims(claims);
    const uid = student.qmathUserId;
    if (!ULID.test(conversationId)) throw problems.notFound();
    // Validated only: a retry while the first stream runs gets 409 from the active-stream check below.
    readIdempotencyKey(ctx.headers, false);
    const parsed = messageRequest.safeParse(parseJsonBody(await readBody(request)));
    if (!parsed.success) throw problems.validationFailed(parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
    const body = parsed.data;

    const { conv, history } = await deps.db.run({ kind: 'student', claims }, async (tx) => ({
      conv: await repo.conversation(tx, uid, conversationId),
      history: await repo.messages(tx, uid, conversationId),
    }));
    if (!conv) throw problems.notFound();
    if (conv.context_type !== body.context.contextType || conv.context_id !== body.context.contextId) {
      throw problems.validationFailed([{ path: 'context', message: 'Does not match the conversation' }]);
    }
    const lessonVersion = conv.context_type === 'lesson' ? body.context.lessonVersion : undefined;
    // ADR-0035: the pack loads in parallel with the pre-flight; without it the tutor still answers.
    const packing = lessonVersion ? loadPack(conv.context_id, lessonVersion).catch(() => undefined) : Promise.resolve(undefined);

    const pre = await deps.db.run({ kind: 'system' }, async (tx) => ({
      locked: await repo.examLocked(tx, uid),
      // shortcut: check-then-reserve, so two requests in the same few milliseconds can both pass; move the check into
      // the reservation transaction (after the counter lock) if duplicate streams show up in the reservations table.
      active: (
        await tx.query(
          `select 1 from tutor.reservations where user_id = $1 and kind = 'question' and status = 'reserved' and created_at > now() - interval '3 minutes' limit 1`,
          [uid],
        )
      ).rows.length > 0,
    }));
    if (pre.locked) throw problems.inExam();
    if (pre.active) throw problems.conflict({ detail: 'Another tutor answer is still streaming' });

    const question = scrubPii(body.question);
    const base = {
      uid, tenant: student.tenant, conv, lessonVersion, question, locale: body.locale, correlationId: ctx.correlationId,
      questionId: ulid(started), messageId: ulid(started + 1), started,
    };
    if (isPromptAttack(body.question)) return refuse(base, await packing);

    const route = chooseRoute(question, body.mode);
    const pick = (step: Reservation['step']) => {
      const primary = selectModel(route, step);
      if (bedrock.breaker(primary.profileId).current !== 'OPEN') return { spec: primary, fallback: false };
      return { spec: selectModel(route, { ...step, fallback: true }), fallback: true };
    };
    const pack = await packing;
    const system = buildSystem(body.locale, pack?.text);
    const messages = conversationMessages(history, question);
    const inputTokens = Math.ceil((JSON.stringify(system).length + JSON.stringify(messages).length) / CHARS_PER_TOKEN);
    const maxTokens = (s: Reservation['step']) => MAX_TOKENS[effectiveRoute(route, s)];
    const reservation = await quotas.reserve({
      reservationId: ulid(started),
      userId: uid,
      tenantId: student.tenant,
      kind: 'question',
      deep: route === 'R3',
      costMicros: (s) => micros(costUsd(pick(s).spec.profileId, { inputTokens, outputTokens: maxTokens(s) })),
    });
    const { spec, fallback } = pick(reservation.step);
    if (bedrock.breaker(spec.profileId).current === 'OPEN') {
      await quotas.release(reservation);
      throw problems.tutorUnavailable({ detail: 'The AI model is unavailable' });
    }
    const answerRoute = effectiveRoute(route, reservation.step);
    const degradedReason = fallback ? 'fallback' : reservation.step.reason;

    return sse(async (send, signal) => {
      send({
        event: 'meta',
        data: {
          messageId: base.messageId, route: answerRoute, model: modelName(spec.profileId),
          promptVersion: PROMPT_VERSION[answerRoute], degraded: degradedReason !== null, degradedReason,
        },
      });
      let text = '';
      let end: Extract<StreamEvent, { type: 'done' }> | undefined;
      try {
        for await (const ev of bedrock.stream({ model: spec, system, messages, maxTokens: maxTokens(reservation.step), signal })) {
          if (ev.type === 'text') {
            text += ev.text;
            send({ event: 'delta', data: { text: ev.text } });
          } else end = ev;
        }
      } catch (error) {
        // api.md §5: the question is not counted. The spend is released only when Bedrock refused the request outright;
        // otherwise it may have charged input and unstreamed thinking, so the reserved worst case is settled (the cap
        // stays true) and only the question is taken off the counters.
        const refused = text === '' && UNCHARGED.has((error as Error).name);
        await (refused ? quotas.release(reservation) : chargeWithoutCounting(reservation)).catch((e: unknown) => reportError(e, { module: 'tutor' }));
        if (!signal.aborted) reportError(error, { correlationId: ctx.correlationId, module: 'tutor' });
        const timeout = (error as Error).name === 'TimeoutError' || (error as Error).name === 'AbortError';
        send({ event: 'error', data: { code: timeout ? 'MODEL_TIMEOUT' : 'MODEL_ERROR', retryable: true, message: STREAM_ERROR } });
        return;
      }
      const usage = {
        inputTokens: end?.usage?.inputTokens ?? 0,
        outputTokens: end?.usage?.outputTokens ?? 0,
        cacheReadTokens: end?.usage?.cacheReadInputTokens ?? 0,
      };
      const cost = end?.usage ? micros(costUsd(spec.profileId, end.usage)) : undefined;
      try {
        await quotas.settle(reservation, cost);
        await deps.db.run({ kind: 'system' }, (tx) =>
          store(tx, base, {
            route: answerRoute, spec, answer: scrubPii(text), usage, costMicros: cost ?? reservation.amountMicros,
            topicIds: pack?.topicIds ?? [], latencyMs: now() - started,
          }),
        );
      } catch (error) {
        // The answer is already on screen; a lost Q&A row or a late settle (the 5-minute sweep releases it) must not
        // turn into an error frame.
        reportError(error, { correlationId: ctx.correlationId, module: 'tutor' });
      }
      const { daily, monthly, deepDaily } = reservation.remaining;
      send({
        event: 'done',
        data: {
          messageId: base.messageId, finishReason: end?.stopReason === 'max_tokens' ? 'max_tokens' : 'end_turn', usage,
          quotaRemaining: { daily, monthly, deepDaily },
        },
      });
    });
  };

  async function chargeWithoutCounting(r: Reservation): Promise<void> {
    await quotas.settle(r, undefined);
    await deps.db.run({ kind: 'system' }, (tx) =>
      tx.query(
        `update tutor.usage_counters set questions = greatest(questions - 1, 0), deep = greatest(deep - $4, 0)
          where user_id = $1 and ((period = 'day' and period_start = $2::date) or (period = 'month' and period_start = $3::date))`,
        [r.userId, r.day, r.month, r.deep ? 1 : 0],
      ),
    );
  }

  type Base = {
    uid: string; tenant: string; conv: repo.ConversationRow; lessonVersion: number | undefined; question: string;
    locale: Locale; correlationId: string; questionId: string; messageId: string; started: number;
  };

  /** Input guardrail intervention: a canned refusal, no reservation and no Bedrock call. */
  async function refuse(base: Base, pack: { topicIds: string[] } | undefined): Promise<Response> {
    const answer = REFUSAL[base.locale];
    const usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 };
    const quotaRemaining = await deps.db.run({ kind: 'system' }, async (tx) => {
      await store(tx, base, { route: 'REFUSED', spec: undefined, answer, usage, costMicros: 0, topicIds: pack?.topicIds ?? [], latencyMs: now() - base.started });
      return remaining(tx, base.uid);
    });
    return sse(async (send) => {
      send({
        event: 'meta',
        data: { messageId: base.messageId, route: 'REFUSED', model: 'none', promptVersion: PROMPT_VERSION.REFUSED, degraded: false, degradedReason: null },
      });
      send({ event: 'delta', data: { text: answer } });
      send({ event: 'done', data: { messageId: base.messageId, finishReason: 'end_turn', usage, quotaRemaining } });
    });
  }

  /** The scrubbed Q&A pair (expires after 180 days by default) and its text-free event, in one transaction (ADR-0016). */
  async function store(
    tx: Sql,
    base: Base,
    a: {
      route: AnswerRoute | 'REFUSED'; spec: ModelSpec | undefined; answer: string; usage: { inputTokens: number; outputTokens: number; cacheReadTokens: number };
      costMicros: number; topicIds: string[]; latencyMs: number;
    },
  ): Promise<void> {
    const { conv } = base;
    await tx.query(
      `insert into tutor.messages (message_id, conversation_id, user_id, tenant_id, role, text_scrubbed) values ($1, $2, $3, $4, 'student', $5)`,
      [base.questionId, conv.conversation_id, base.uid, base.tenant, base.question],
    );
    await tx.query(
      `insert into tutor.messages (message_id, conversation_id, user_id, tenant_id, role, text_scrubbed, route, model_id, prompt_version,
                                   input_tokens, output_tokens, cost_micros)
       values ($1, $2, $3, $4, 'tutor', $5, $6, $7, $8, $9, $10, $11)`,
      [
        base.messageId, conv.conversation_id, base.uid, base.tenant, a.answer.slice(0, MAX_STORED_CHARS),
        a.route === 'REFUSED' ? 'canned' : a.route, a.spec?.profileId ?? null, PROMPT_VERSION[a.route],
        a.usage.inputTokens, a.usage.outputTokens, a.costMicros,
      ],
    );
    await tx.query('update tutor.conversations set last_message_at = now() where conversation_id = $1 and user_id = $2', [conv.conversation_id, base.uid]);
    await emitQuestionAnswered(
      tx,
      {
        userId: base.uid, conversationId: conv.conversation_id, messageId: base.messageId,
        contextType: conv.context_type as 'lesson' | 'exercise' | 'examReview', contextId: conv.context_id,
        ...(base.lessonVersion === undefined ? {} : { lessonVersion: base.lessonVersion }),
        topicIds: a.topicIds, route: a.route, model: a.spec?.profileId ?? 'none', promptVersion: PROMPT_VERSION[a.route],
        inputTokens: a.usage.inputTokens, outputTokens: a.usage.outputTokens, cacheReadTokens: a.usage.cacheReadTokens,
        costMicroUsd: a.costMicros, latencyMs: a.latencyMs, difficultyTags: [], outcome: a.route === 'REFUSED' ? 'REFUSED' : 'ANSWERED',
      },
      { correlationId: base.correlationId },
    );
  }

  /** Runs `produce` behind a text/event-stream response with `: ping` every `pingMs` when no other frame went out. */
  function sse(produce: (send: (frame: StreamFrame) => void, signal: AbortSignal) => Promise<void>): Response {
    const encoder = new TextEncoder();
    const abort = new AbortController();
    let timer: ReturnType<typeof setInterval> | undefined;
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        let last = Date.now();
        const send = (frame: StreamFrame) => {
          if (abort.signal.aborted) return;
          last = Date.now();
          controller.enqueue(encoder.encode(encodeFrame(frame)));
        };
        timer = setInterval(() => {
          if (Date.now() - last >= pingMs) send({ event: 'ping' });
        }, pingMs);
        try {
          await produce(send, abort.signal);
        } finally {
          clearInterval(timer);
          if (!abort.signal.aborted) controller.close();
        }
      },
      cancel() {
        // The client went away: stop generating. The producer still settles the reservation.
        clearInterval(timer);
        abort.abort();
      },
    });
    return new Response(stream, { status: 200, headers: STREAM_RESPONSE_HEADERS });
  }
}

/** What is left of the user's question quotas, read without locking: a refusal reserves nothing. */
async function remaining(tx: Sql, uid: string): Promise<{ daily: number; monthly: number; deepDaily: number }> {
  const { rows } = await tx.query<{ tier: 'free' | 'paid' | null; quotas: unknown; soft_caps: unknown; dq: number; dd: number; mq: number; md: number }>(
    `select (select tier from tutor.tier_projection where user_id = $1) as tier,
            (select quotas from tutor.ai_limits order by version desc limit 1) as quotas,
            (select soft_caps from tutor.ai_limits order by version desc limit 1) as soft_caps,
            coalesce(sum(questions) filter (where period = 'day'), 0)::int as dq, coalesce(sum(deep) filter (where period = 'day'), 0)::int as dd,
            coalesce(sum(questions) filter (where period = 'month'), 0)::int as mq, coalesce(sum(deep) filter (where period = 'month'), 0)::int as md
       from tutor.usage_counters
      where user_id = $1 and ((period = 'day' and period_start = current_date) or (period = 'month' and period_start = date_trunc('month', current_date)::date))`,
    [uid],
  );
  const r = rows[0];
  const q = quotasFor(r?.tier ?? 'free', r ? { quotas: r.quotas, soft_caps: r.soft_caps } : undefined);
  const left = (n: number) => Math.max(0, n);
  return {
    daily: left(Math.min(q.daily - (r?.dq ?? 0), q.monthly - (r?.mq ?? 0))),
    monthly: left(q.monthly - (r?.mq ?? 0)),
    deepDaily: left(Math.min(q.deepDaily - (r?.dd ?? 0), q.deepMonthly - (r?.md ?? 0))),
  };
}

/** haikuOnly turns R2 and R3 into R1 (selectModel does the same to the model). */
function effectiveRoute(route: AnswerRoute, step: Reservation['step']): AnswerRoute {
  return step.haikuOnly ? 'R1' : route;
}

/** The last turns of the conversation (already scrubbed), starting with a student turn, then the new question. */
function conversationMessages(history: { role: 'student' | 'tutor'; text_scrubbed: string }[], question: string): AskInput['messages'] {
  const recent = history.slice(-HISTORY_TURNS);
  while (recent[0]?.role === 'tutor') recent.shift();
  const out: AskInput['messages'] = [];
  for (const m of [...recent, { role: 'student' as const, text_scrubbed: question }]) {
    const role = m.role === 'student' ? 'user' : 'assistant';
    const prev = out[out.length - 1];
    // Bedrock needs alternating roles: a turn without an answer merges into the next one.
    if (prev?.role === role) prev.content?.push({ text: m.text_scrubbed });
    else out.push({ role, content: [{ text: m.text_scrubbed }] });
  }
  return out;
}
