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
import { enqueueAiGrading } from '../ai/drain.js';
import { GRACE_MS, isExpired, parseExamStart, toExamQuestion, toResultItem, toSummary } from '../domain/exam.js';
import { checkAnswer, gradeRequestOf, iso, maxScoreOf, parseAnswerBody, parseAnswerSave, settleVerdict, solutionOf, toAttempt, toTemplate } from '../domain/grading.js';
import type { Checked, Locale } from '../domain/grading.js';
import * as repo from '../repo/exams-repo.js';
import type { SymbolicGrader } from '../symbolic/grader.js';
import { submitAttempt } from '../autosubmit/submit.js';
import { candidates, drawExam, drawParams, newSeed, parseSelection } from '../templates/index.js';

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
  /** The SymPy grader for single exercise checks (README §5.3): one call, grader 4 s < client 5 s < route 10 s. */
  grader: SymbolicGrader;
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
    // ADR-0047: the final answer is checked in code first, the SymPy call outside any transaction; only a wrong or
    // uncheckable answer goes to AI. The step-by-step solution comes with every response.
    const record = async (): Promise<HttpResult> => {
      const question = await deps.db.run(system, (tx) => repo.publishedQuestion(tx, exerciseId));
      if (!question) throw problems.notFound();
      if (question.premium && !(await deps.db.run(system, (tx) => repo.hasPremium(tx, identity.qmathUserId)))) throw problems.tierRequired();
      const outcome = checkAnswer(question, answer);
      const maxScore = maxScoreOf(question);
      const checked: Checked | 'deferred' =
        outcome === 'ai' ? { status: 'AI' } : outcome === 'symbolic' ? await checkNow(question, answer, maxScore, ctx.correlationId) : { status: 'GRADED', grade: outcome };
      const solution = solutionOf(question, localeOf(ctx));
      const attemptId = ulid(now());
      const base = { attemptId, userId: identity.qmathUserId, tenantId: identity.tenant, exerciseId, questionVersion: question.version, answer, maxScore };
      return deps.db.run(system, async (tx) => {
        if (checked === 'deferred') {
          await repo.insertAttempt(tx, { ...base, status: 'GRADING_DEFERRED' });
          await repo.enqueueSymbolic(tx, { attemptId, userId: identity.qmathUserId, questionId: question.questionId, kind: 'exercise', correlationId: ctx.correlationId });
          return ok(202, { attemptId, status: 'GRADING_DEFERRED', solution });
        }
        if (checked.status === 'AI') {
          await repo.insertAttempt(tx, { ...base, status: 'GRADING_AI' });
          const { symbolicFinalCorrect } = checked;
          await enqueueAiGrading(tx, {
            attemptId, userId: identity.qmathUserId, kind: 'exercise', correlationId: ctx.correlationId,
            ...(symbolicFinalCorrect === undefined ? {} : { symbolicFinalCorrect }),
          });
          return ok(202, { attemptId, status: 'GRADING_AI', solution });
        }
        const { grade } = checked;
        await repo.insertAttempt(tx, { ...base, status: checked.status, grade });
        await repo.emitExerciseAttempted(tx, attemptId, outcome === 'symbolic' ? 'symbolic' : 'auto', { correlationId: ctx.correlationId });
        return ok(200, { status: checked.status, correct: grade.correct, score: grade.score, maxScore: grade.maxScore, feedback: grade.feedback[localeOf(ctx)], solution });
      });
    };

    return idempotencyKey === undefined
      ? record()
      : deps.idempotency({ scope: identity.qmathUserId, key: idempotencyKey, bodyHash: hashBody(raw) }, record);
  };

  /** One synchronous SymPy check; a timeout, a throttle or an open breaker defers it to `exams_symbolic` (ADR-0032). */
  async function checkNow(question: repo.PublishedExercise, answer: unknown, maxScore: number, correlationId: string): Promise<Checked | 'deferred'> {
    const request = gradeRequestOf(question, answer);
    if (!request) return settleVerdict(question.type, { verdict: 'UNDETERMINED', reason: 'NOT_COMPARABLE' }, maxScore);
    if (!deps.grader.available()) return 'deferred';
    try {
      return settleVerdict(question.type, await deps.grader.grade(request, correlationId), maxScore);
    } catch {
      // A rejected request (400, 401) is ours: the queue retries it and dead-letters it, which alarms.
      return 'deferred';
    }
  }

  const listExerciseAttempts: ExamsHandler<{ exerciseId: string }> = async (request, ctx, { exerciseId }) => {
    const { identity, actor } = await authenticate(request);
    requireIds(exerciseId);
    const page = parsePageParams(new URL(request.url).searchParams);
    const { rows, premium } = await deps.db.run(actor, async (tx) => ({
      rows: await repo.attempts(tx, identity.qmathUserId, exerciseId, page.cursor, page.limit),
      premium: await repo.hasPremium(tx, identity.qmathUserId),
    }));
    return ok(200, buildPage(rows.map((row) => toAttempt(row, localeOf(ctx), premium)), page.limit, (a) => ({ id: a.attemptId })));
  };

  const getExerciseAttempt: ExamsHandler<{ attemptId: string }> = async (request, ctx, { attemptId }) => {
    const { identity, actor } = await authenticate(request);
    requireIds(attemptId);
    const { row, premium } = await deps.db.run(actor, async (tx) => ({
      row: await repo.attempt(tx, identity.qmathUserId, attemptId),
      premium: await repo.hasPremium(tx, identity.qmathUserId),
    }));
    if (!row) throw problems.notFound();
    return ok(200, toAttempt(row, localeOf(ctx), premium));
  };

  const listLatestLessonExerciseAttempts: ExamsHandler<{ lessonId: string }> = async (request, ctx, { lessonId }) => {
    const { identity, actor } = await authenticate(request);
    requireIds(lessonId);
    const page = parsePageParams(new URL(request.url).searchParams);
    const { rows, premium } = await deps.db.run(actor, async (tx) => {
      const premium = await repo.hasPremium(tx, identity.qmathUserId);
      return { premium, rows: await repo.latestLessonAttempts(tx, identity.qmathUserId, lessonId, premium, page.cursor, page.limit) };
    });
    return ok(200, buildPage(rows.map((row) => toAttempt(row, localeOf(ctx), premium)), page.limit, (a) => ({ id: a.exerciseId })));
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
        if (template.premium && !(await repo.hasPremium(tx, userId))) throw problems.tierRequired();
        // ADR-0045 §3: no attempt starts from a template published without a pass mark.
        if (template.pass_ratio === null) throw problems.conflict({ detail: 'The exam has no pass mark yet' });
        const seed = newSeed();
        const pool = await candidates(tx, template.course_id, template.premium);
        const drawn = drawExam(pool, parseSelection(template.selection), template.question_count, seed);
        const picked = await repo.questionsByIds(tx, drawn.map((d) => d.questionId));
        const questions = drawParams(picked, seed).map((q) => ({ ...q, max_score: maxScoreOf(q) }));
        const attemptId = ulid(now());
        const deadline = iso(new Date(now() + template.duration_sec * 1000));
        await repo.insertExam(tx, {
          attemptId, userId, tenantId: identity.tenant, templateId: start.templateId, mode: start.mode, seed, deadline,
          items: questions.map((q) => ({ questionId: q.question_id, version: q.version, maxScore: q.max_score, params: q.params })),
        });
        await repo.emit(tx, 'exam.started', {
          userId, attemptId, templateId: start.templateId, courseId: template.course_id, mode: start.mode, deadline, questionCount: questions.length,
        }, ctx.correlationId);
        return ok(201, { attemptId, deadline, questions: questions.map((q) => toExamQuestion(q, localeOf(ctx))) });
      }),
    );
  };

  /** Reads the caller's attempt and lazily submits it when the deadline and grace have passed (README §5.3). */
  async function settledExam({ identity, actor }: Awaited<ReturnType<typeof authenticate>>, attemptId: string, ctx: ApiContext) {
    const read = () => deps.db.run(actor, (tx) => repo.exam(tx, identity.qmathUserId, attemptId));
    const exam = await read();
    if (!exam) throw problems.notFound();
    if (!isExpired(exam, now())) return exam;
    // A timed-out attempt closed at deadline + grace, however late the student comes back.
    const closedAt = new Date(exam.deadline).getTime() + GRACE_MS;
    await deps.db.run(system, (tx) => submitAttempt(tx, identity.qmathUserId, attemptId, 'timeout', ctx.correlationId, closedAt));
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
    const items = await deps.db.run(actor, async (tx) => {
      const rows = await repo.examItems(tx, identity.qmathUserId, attemptId);
      // Once the attempt is over, premium stems need premium now (exams' own copy), like the review. A running attempt
      // keeps its questions, so a lapse mid-exam never locks the student out; /result keeps the student's own grades.
      if (exam.status !== 'ACTIVE' && rows.some((i) => i.premium !== false) && !(await repo.hasPremium(tx, identity.qmathUserId))) {
        throw problems.tierRequired();
      }
      return rows;
    });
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
    const { answer, typedAgoMs } = parseAnswerSave(parseJsonBody(await readBody(request)));
    await deps.db.run(actor, async (tx) => {
      const item = await repo.itemForSave(tx, identity.qmathUserId, attemptId, questionId);
      if (!item) throw problems.notFound();
      if (item.status !== 'ACTIVE' || isExpired(item, now())) throw problems.examClosed();
      checkAnswer(item, answer);
      const newer = await repo.saveAnswer(tx, identity.qmathUserId, attemptId, questionId, answer, typedAgoMs);
      if (newer) throw problems.conflict({ detail: 'A newer answer is already saved', extra: { answer: newer.answer } });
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
        const submitted = await submitAttempt(tx, userId, attemptId, 'manual', ctx.correlationId, now());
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

  const getExamReview: ExamsHandler<{ attemptId: string }> = async (request, ctx, { attemptId }) => {
    const auth = await authenticate(request);
    const { identity, actor } = auth;
    requireIds(attemptId);
    const exam = await settledExam(auth, attemptId, ctx);
    if (exam.status !== 'SUBMITTED') throw problems.conflict({ detail: 'Solutions are shown once the exam is submitted' });
    const items = await deps.db.run(actor, async (tx) => {
      const rows = await repo.reviewItems(tx, identity.qmathUserId, attemptId);
      // A premium question's solution needs premium now (exams' own copy); /result keeps the student's own grades.
      if (rows.some((i) => i.premium !== false) && !(await repo.hasPremium(tx, identity.qmathUserId))) throw problems.tierRequired();
      return rows;
    });
    return ok(200, {
      attemptId,
      items: items.map((i) => ({
        questionId: i.question_id,
        solution: solutionOf(i, localeOf(ctx)),
        ...(i.answer === null ? {} : { answer: i.answer }),
        ...(i.ai_feedback === null ? {} : { steps: i.ai_feedback.steps }),
      })),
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
    listTemplates, submitExerciseAttempt, listExerciseAttempts, getExerciseAttempt, listLatestLessonExerciseAttempts,
    startExam, listExams, getExam, saveExamAnswer, submitExam, getExamResult, getExamReview, getHealth,
  };
}

export type ExamsApi = ReturnType<typeof createExamsApi>;
