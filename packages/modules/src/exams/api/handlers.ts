import { studentFromClaims } from '@qmath/authz';
import type { TokenVerifier } from '@qmath/authz';
import {
  buildPage,
  checkMaintenance,
  hashBody,
  parseJsonBody,
  parsePageParams,
  problems,
  readBody,
  readIdempotencyKey,
  resolveLocale,
  ulid,
} from '@qmath/server';
import type { HttpResult, IdempotencyRunner, MaintenanceChecker } from '@qmath/server';
import type { ModuleDb } from '../../db.js';
import { checkAnswer, maxScoreOf, parseAnswerBody, toAttempt, toTemplate } from '../domain/grading.js';
import type { Locale } from '../domain/grading.js';
import * as repo from '../repo/exams-repo.js';

const MODULE = 'exams';
const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const PRIVATE_HEADERS = { 'cache-control': 'private, no-store' };

export interface ApiContext {
  correlationId: string;
  /** Request headers with lower-case names. */
  headers: Record<string, string>;
}

export interface ExamsApiDeps {
  db: ModuleDb;
  maintenance: MaintenanceChecker;
  idempotency: IdempotencyRunner;
  verifyToken: TokenVerifier;
  /** The Supabase access token of the request: `Authorization: Bearer`, else the SSR session cookie. */
  accessToken: (request: Request) => Promise<string | undefined>;
  /** True when every environment variable the module needs is present. */
  configured: () => boolean;
  version: string;
  now?: () => number;
}

export type ExamsHandler<P = undefined> = (request: Request, ctx: ApiContext, params: P) => Promise<HttpResult>;

function requireIds(...ids: string[]): void {
  if (!ids.every((id) => ULID.test(id))) throw problems.notFound();
}

export function createExamsApi(deps: ExamsApiDeps) {
  const now = deps.now ?? Date.now;
  const system = { kind: 'system' } as const;

  async function authenticate(request: Request) {
    const problem = await checkMaintenance(deps.maintenance, MODULE, request.method, new URL(request.url).pathname, now());
    if (problem) throw problem;
    const claims = await deps.verifyToken(await deps.accessToken(request));
    return { identity: studentFromClaims(claims), actor: { kind: 'student', claims } as const };
  }

  const localeOf = (ctx: ApiContext): Locale => resolveLocale(ctx.headers['accept-language']);
  const ok = (status: number, body: unknown): HttpResult => ({ status, body, headers: PRIVATE_HEADERS });

  const listTemplates: ExamsHandler = async (request, ctx) => {
    const { actor } = await authenticate(request);
    const courseId = new URL(request.url).searchParams.get('courseId') ?? undefined;
    if (courseId !== undefined && !ULID.test(courseId)) throw problems.validationFailed([{ path: 'courseId', message: 'Must be a ULID' }]);
    const rows = await deps.db.run(actor, (tx) => repo.templates(tx, courseId));
    return ok(200, { items: rows.map((row) => toTemplate(row, localeOf(ctx))) });
  };

  const submitExerciseAttempt: ExamsHandler<{ exerciseId: string }> = async (request, ctx, { exerciseId }) => {
    const { identity } = await authenticate(request);
    requireIds(exerciseId);
    const raw = await readBody(request);
    const answer = parseAnswerBody(parseJsonBody(raw));
    const idempotencyKey = readIdempotencyKey(ctx.headers, false);

    // Exercise attempts are created by the module (exams.guard_student_writes); the owner is the verified qm:uid.
    const record = (): Promise<HttpResult> =>
      deps.db.run(system, async (tx) => {
        const question = await repo.publishedQuestion(tx, exerciseId);
        if (!question) throw problems.notFound();
        // shortcut: exams has no entitlement copy yet, so premium items are refused to everyone; add the copy (fed by subscription.changed) before premium launch.
        if (question.premium) throw problems.tierRequired();
        const outcome = checkAnswer(question, answer);
        const attemptId = ulid(now());
        const base = {
          attemptId,
          userId: identity.qmathUserId,
          tenantId: identity.tenant,
          exerciseId,
          questionVersion: question.version,
          answer,
          maxScore: maxScoreOf(question),
        };
        if (outcome === 'ai') {
          // shortcut: ai.grading.requested is not emitted until EXM-06, so the attempt stays GRADING_AI; emit it in this transaction then.
          await repo.insertAttempt(tx, { ...base, status: 'GRADING_AI' });
          return ok(202, { attemptId, status: 'GRADING_AI' });
        }
        if (outcome === 'symbolic') {
          // shortcut: no SymPy grader yet (EXM-03), so every symbolic check is deferred; call it synchronously (4 s) once it exists.
          await repo.insertAttempt(tx, { ...base, status: 'GRADING_DEFERRED' });
          await repo.enqueueSymbolic(tx, { attemptId, userId: identity.qmathUserId, questionId: exerciseId, kind: 'exercise' });
          return ok(202, { attemptId, status: 'GRADING_DEFERRED' });
        }
        await repo.insertAttempt(tx, { ...base, status: 'GRADED', grade: outcome });
        return ok(200, { correct: outcome.correct, score: outcome.score, maxScore: outcome.maxScore, feedback: outcome.feedback[localeOf(ctx)] });
      });

    return idempotencyKey === undefined
      ? record()
      : deps.idempotency({ scope: identity.qmathUserId, key: idempotencyKey, bodyHash: hashBody(raw) }, record);
  };

  const listExerciseAttempts: ExamsHandler<{ exerciseId: string }> = async (request, ctx, { exerciseId }) => {
    const { identity, actor } = await authenticate(request);
    requireIds(exerciseId);
    const page = parsePageParams(new URL(request.url).searchParams);
    const rows = await deps.db.run(actor, (tx) => repo.attempts(tx, identity.qmathUserId, exerciseId, page.cursor, page.limit));
    return ok(200, buildPage(rows.map((row) => toAttempt(row, localeOf(ctx))), page.limit, (a) => ({ id: a.attemptId })));
  };

  const getExerciseAttempt: ExamsHandler<{ attemptId: string }> = async (request, ctx, { attemptId }) => {
    const { identity, actor } = await authenticate(request);
    requireIds(attemptId);
    const row = await deps.db.run(actor, (tx) => repo.attempt(tx, identity.qmathUserId, attemptId));
    if (!row) throw problems.notFound();
    return ok(200, toAttempt(row, localeOf(ctx)));
  };

  const getHealth: ExamsHandler = async () => {
    if (!deps.configured()) throw problems.dependencyUnavailable({ detail: 'Configuration is incomplete' });
    try {
      await deps.db.run(system, repo.healthProbe);
    } catch (error) {
      throw problems.dependencyUnavailable({ detail: 'Database check failed', cause: error });
    }
    return { status: 200, body: { status: 'ok', module: MODULE, version: deps.version }, headers: { 'cache-control': 'no-store' } };
  };

  return { listTemplates, submitExerciseAttempt, listExerciseAttempts, getExerciseAttempt, getHealth };
}

export type ExamsApi = ReturnType<typeof createExamsApi>;
