import { randomInt } from 'node:crypto';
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
import type { Sql } from '@qmath/events';
import type { ModuleDb } from '../../db.js';
import { GRACE_MS, gradeItem, gradingStatusOf, isExpired, parseExamStart, toExamQuestion, toResultItem, toSummary } from '../domain/exam.js';
import { checkAnswer, iso, maxScoreOf, parseAnswerBody, toAttempt, toTemplate } from '../domain/grading.js';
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

  const startExam: ExamsHandler = async (request, ctx) => {
    const { identity } = await authenticate(request);
    const key = readIdempotencyKey(ctx.headers, true) as string;
    const raw = await readBody(request);
    const start = parseExamStart(parseJsonBody(raw));
    const userId = identity.qmathUserId;

    return deps.idempotency({ scope: userId, key, bodyHash: hashBody(raw) }, () =>
      deps.db.run(system, async (tx) => {
        const template = await repo.template(tx, start.templateId);
        if (!template) throw problems.notFound();
        // shortcut: no entitlement copy yet (see submitExerciseAttempt), so premium templates are refused to everyone.
        if (template.premium) throw problems.tierRequired();
        const seed = randomInt(2 ** 47);
        const picked = await repo.pickQuestions(tx, template.course_id, seed, template.question_count);
        if (picked.length === 0) throw problems.conflict({ detail: 'The exam has no published questions' });
        const questions = picked.map((q) => ({ ...q, max_score: maxScoreOf({ ...q, answerKey: null, tolerance: null, units: null }) }));
        const attemptId = ulid(now());
        const deadline = iso(new Date(now() + template.duration_sec * 1000));
        await repo.insertExam(tx, {
          attemptId, userId, tenantId: identity.tenant, templateId: start.templateId, mode: start.mode, seed, deadline,
          items: questions.map((q) => ({ questionId: q.question_id, version: q.version, maxScore: q.max_score })),
        });
        await repo.emit(tx, 'exam.started', {
          userId, attemptId, templateId: start.templateId, courseId: template.course_id, mode: start.mode, deadline, questionCount: questions.length,
        }, ctx.correlationId);
        return ok(201, { attemptId, deadline, questions: questions.map((q) => toExamQuestion(q, localeOf(ctx))) });
      }),
    );
  };

  /** Submits an ACTIVE attempt: auto items graded in process, symbolic items queued (ADR-0032). Undefined when not ACTIVE. */
  async function submitFlow(tx: Sql, userId: string, attemptId: string, reason: 'manual' | 'timeout', correlationId: string, at = now()) {
    const submittedAt = iso(new Date(at));
    const closed = await repo.closeExam(tx, userId, attemptId, submittedAt);
    if (!closed) return undefined;
    const items = await repo.itemsToGrade(tx, userId, attemptId);
    const grades = items.map((item) => ({ questionId: item.question_id, ...gradeItem(item, item.answer) }));
    await repo.saveGrades(tx, userId, attemptId, grades);
    const gradingStatus = gradingStatusOf(grades.map((g) => g.status));
    await repo.finishGrading(tx, userId, attemptId, gradingStatus);
    const pending = (status: string) => grades.filter((g) => g.status === status);
    for (const g of pending('PENDING_SYMBOLIC')) await repo.enqueueSymbolic(tx, { attemptId, userId, questionId: g.questionId, kind: 'exam' });
    // shortcut: ai.grading.requested and exam.graded (final, with perTopic and passed) are left to EXM-06; emit them in this transaction then.
    await repo.emit(tx, 'exam.submitted', {
      userId, attemptId, reason, submittedAt,
      durationSec: Math.max(0, Math.round((at - new Date(closed.created_at).getTime()) / 1000)),
      pendingAiItems: pending('GRADING_AI').length,
      pendingSymbolicItems: pending('PENDING_SYMBOLIC').length,
    }, correlationId);
    return { attemptId, gradingStatus, items: grades.map(({ questionId, status }) => ({ questionId, status })) };
  }

  /** Reads the caller's attempt and lazily submits it when the deadline and grace have passed (README §5.3). */
  async function settledExam({ identity, actor }: Awaited<ReturnType<typeof authenticate>>, attemptId: string, ctx: ApiContext) {
    const read = () => deps.db.run(actor, (tx) => repo.exam(tx, identity.qmathUserId, attemptId));
    const exam = await read();
    if (!exam) throw problems.notFound();
    if (!isExpired(exam, now())) return exam;
    // A timed-out attempt closed at deadline + grace, however late the student comes back.
    const closedAt = new Date(exam.deadline).getTime() + GRACE_MS;
    await deps.db.run(system, (tx) => submitFlow(tx, identity.qmathUserId, attemptId, 'timeout', ctx.correlationId, closedAt));
    return (await read()) ?? exam;
  }

  const listExams: ExamsHandler = async (request) => {
    const { identity, actor } = await authenticate(request);
    const page = parsePageParams(new URL(request.url).searchParams);
    const rows = await deps.db.run(actor, (tx) => repo.exams(tx, identity.qmathUserId, page.cursor, page.limit));
    return ok(200, buildPage(rows.map(toSummary), page.limit, (e) => ({ id: e.attemptId })));
  };

  const getExam: ExamsHandler<{ attemptId: string }> = async (request, ctx, { attemptId }) => {
    const auth = await authenticate(request);
    const { identity, actor } = auth;
    requireIds(attemptId);
    const exam = await settledExam(auth, attemptId, ctx);
    const items = await deps.db.run(actor, (tx) => repo.examItems(tx, identity.qmathUserId, attemptId));
    const deadline = new Date(exam.deadline).getTime();
    return ok(200, {
      attemptId,
      status: exam.status,
      deadline: iso(exam.deadline),
      remainingSec: exam.status === 'ACTIVE' ? Math.max(0, Math.ceil((deadline - now()) / 1000)) : 0,
      questions: items.map((i) => toExamQuestion(i, localeOf(ctx))),
      answers: Object.fromEntries(items.filter((i) => i.answer !== null).map((i) => [i.question_id, i.answer])),
    });
  };

  const saveExamAnswer: ExamsHandler<{ attemptId: string; questionId: string }> = async (request, _ctx, { attemptId, questionId }) => {
    const { identity, actor } = await authenticate(request);
    requireIds(attemptId, questionId);
    const answer = parseAnswerBody(parseJsonBody(await readBody(request)));
    await deps.db.run(actor, async (tx) => {
      const item = await repo.itemForSave(tx, identity.qmathUserId, attemptId, questionId);
      if (!item) throw problems.notFound();
      if (item.status !== 'ACTIVE' || isExpired(item, now())) throw problems.examClosed();
      checkAnswer(item, answer);
      await repo.saveAnswer(tx, identity.qmathUserId, attemptId, questionId, answer);
    }).catch((error: unknown) => {
      // exams.guard_student_writes closes the attempt by the database clock; a save racing the close lands here.
      const { code, message } = error as { code?: string; message?: string };
      throw code === '42501' && message?.includes('the attempt is closed') ? problems.examClosed() : error;
    });
    return { status: 204, headers: PRIVATE_HEADERS };
  };

  const submitExam: ExamsHandler<{ attemptId: string }> = async (request, ctx, { attemptId }) => {
    const { identity } = await authenticate(request);
    requireIds(attemptId);
    const key = readIdempotencyKey(ctx.headers, true) as string;
    const userId = identity.qmathUserId;
    return deps.idempotency({ scope: userId, key, bodyHash: hashBody(await readBody(request)) }, () =>
      deps.db.run(system, async (tx) => {
        const submitted = await submitFlow(tx, userId, attemptId, 'manual', ctx.correlationId);
        if (submitted) return ok(200, submitted);
        if (await repo.exam(tx, userId, attemptId)) throw problems.conflict({ detail: 'The exam is already submitted' });
        throw problems.notFound();
      }),
    );
  };

  const getExamResult: ExamsHandler<{ attemptId: string }> = async (request, ctx, { attemptId }) => {
    const auth = await authenticate(request);
    const { identity, actor } = auth;
    requireIds(attemptId);
    const exam = await settledExam(auth, attemptId, ctx);
    if (exam.status !== 'SUBMITTED' || exam.grading_status === null) throw problems.conflict({ detail: 'The exam is not submitted yet' });
    const items = await deps.db.run(actor, (tx) => repo.examItems(tx, identity.qmathUserId, attemptId));
    return ok(200, {
      attemptId,
      gradingStatus: exam.grading_status,
      ...(exam.score === null ? {} : { score: Number(exam.score) }),
      ...(exam.max_score === null ? {} : { maxScore: Number(exam.max_score) }),
      ...(exam.passed === null ? {} : { passed: exam.passed }),
      items: items.map((i) => toResultItem(i, localeOf(ctx))),
    });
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

  return {
    listTemplates, submitExerciseAttempt, listExerciseAttempts, getExerciseAttempt,
    startExam, listExams, getExam, saveExamAnswer, submitExam, getExamResult, getHealth,
  };
}

export type ExamsApi = ReturnType<typeof createExamsApi>;
