import { MaintenanceChecker, createIdempotencyRunner, problems } from '@qmath/server';
import type { HttpResult, IdempotencyRecord, IdempotencyStore } from '@qmath/server';
import { describe, expect, it } from 'vitest';
import { fakeDb } from '../../fake-db.test-helper.js';
import type { ExamArtifacts } from '../ai/artifacts.js';
import { contractErrors } from './contract.test-helper.js';
import { createExamsApi } from './handlers.js';
import type { ApiContext, ExamsHandler } from './handlers.js';

const USER = '01JF9A00000000000000000001';
const COURSE = '01JF9A00000000000000000002';
const EXERCISE = '01JF9A00000000000000000003';
const ATTEMPT = '01JF9A00000000000000000004';
const NOW = Date.parse('2026-12-12T10:00:00Z');
const claims = { 'qm:uid': USER, 'qm:tenant': 'b2c', 'qm:tier': 'premium', role: 'authenticated' };

type Responder = (text: string, values: readonly unknown[]) => unknown[] | Error | undefined;

function setup(respond: Responder = () => [], options: { maintenance?: boolean; configured?: boolean; token?: string | undefined; artifacts?: ExamArtifacts } = {}) {
  const { db, calls } = fakeDb((text, values) => respond(text, values) ?? []);
  const puts: { key: string; body: string }[] = [];
  const records = new Map<string, IdempotencyRecord>();
  const store: IdempotencyStore = {
    claim: async (key, record) => records.get(key) ?? void records.set(key, record),
    complete: async (key, result: HttpResult) => {
      const record = records.get(key);
      if (record) records.set(key, { ...record, status: 'completed', result });
    },
    release: async (key) => void records.delete(key),
  };
  const api = createExamsApi({
    db,
    maintenance: new MaintenanceChecker({ module: 'exams', load: async () => ({ enabled: options.maintenance ?? false, until: null }) }),
    idempotency: createIdempotencyRunner({ store }),
    verifyToken: async (token) => {
      if (token === undefined) throw problems.unauthenticated();
      return claims;
    },
    accessToken: async () => ('token' in options ? options.token : 'jwt'),
    artifacts: options.artifacts ?? { put: async (key, body) => void puts.push({ key, body }), erase: async () => 0 },
    configured: () => options.configured ?? true,
    version: 'abc123',
    now: () => NOW,
  });
  return { api, calls, puts };
}

async function call<P>(handler: ExamsHandler<P>, params: P, init: { path?: string; method?: string; headers?: Record<string, string>; body?: unknown } = {}) {
  const headers = Object.fromEntries(Object.entries(init.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
  const ctx: ApiContext = { correlationId: 'corr-0001-test', headers };
  const request = new Request(`https://qmath.test/api/exams/v1${init.path ?? '/x'}`, {
    method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
    headers: init.headers ?? {},
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
  try {
    return { result: await handler(request, ctx, params), error: undefined };
  } catch (error) {
    return { result: undefined, error: error as { code?: string } };
  }
}

const question = (over: Record<string, unknown> = {}) => ({
  type: 'numeric', answerKey: 4, tolerance: '0.01', units: null, rubric: null, version: 2, premium: false, ...over,
});
const withQuestion =
  (q: unknown): Responder =>
  (text) =>
    text.includes('from exams.question_bank') ? (q ? [q] : []) : undefined;
const attemptRow = {
  attempt_id: ATTEMPT, exercise_id: EXERCISE, status: 'GRADED', correct: true, score: '1', max_score: '1',
  feedback: { en: 'Correct.', sv: 'Rätt.' }, provisional: null, created_at: new Date(NOW),
};
const outbox = (calls: { text: string; values: readonly unknown[] }[]) =>
  calls.filter((c) => c.text.includes('.outbox (event_id')).map((c) => JSON.parse(c.values[3] as string) as { 'detail-type': string; data: Record<string, unknown> });
const submit = (api: ReturnType<typeof setup>['api'], body: unknown, headers: Record<string, string> = {}) =>
  call(api.submitExerciseAttempt, { exerciseId: EXERCISE }, { body, headers });

describe('POST /v1/exercises/{exerciseId}/attempts', () => {
  it('grades a numeric answer in process and stores it as the verified user', async () => {
    const { api, calls } = setup(withQuestion(question()));
    const { result } = await submit(api, { answer: 4.005 }, { 'Accept-Language': 'sv' });
    expect(result).toMatchObject({ status: 200, body: { correct: true, score: 1, maxScore: 1, feedback: 'Rätt.' } });
    expect(contractErrors('AttemptGraded', result?.body)).toEqual([]);
    const insert = calls.find((c) => c.text.includes('insert into exams.exercise_attempts'));
    expect(insert?.actor).toEqual({ kind: 'system' });
    expect(insert?.values.slice(1, 7)).toEqual([USER, 'b2c', EXERCISE, 2, '4.005', 'GRADED']);
  });

  it('defers a symbolic check to the exams_symbolic queue', async () => {
    const { api, calls } = setup(withQuestion(question({ type: 'symbolic', answerKey: 'x^2' })));
    const { result } = await submit(api, { answer: 'x*x' });
    expect(result?.status).toBe(202);
    expect(contractErrors('AttemptPending', result?.body)).toEqual([]);
    const { attemptId } = result?.body as { attemptId: string };
    const sent = calls.find((c) => c.text.includes('pgmq.send'));
    expect(JSON.parse(sent?.values[0] as string)).toEqual({ attemptId, userId: USER, questionId: EXERCISE, kind: 'exercise', correlationId: 'corr-0001-test' });
  });

  it('marks an AI-graded answer GRADING_AI, stores it under the student prefix and requests AI grading', async () => {
    const { api, calls, puts } = setup(withQuestion(question({ type: 'aiGraded', rubric: [{ maxPoints: 3 }] })));
    const { result } = await submit(api, { answer: 'Because the derivative is zero.' });
    expect(result?.body).toMatchObject({ status: 'GRADING_AI' });
    expect(calls.find((c) => c.text.includes('insert into'))?.values.slice(6, 10)).toEqual(['GRADING_AI', null, null, 3]);
    const { attemptId } = result?.body as { attemptId: string };
    const key = `${USER}/${attemptId}/${EXERCISE}.json`;
    expect(puts).toEqual([{ key, body: '"Because the derivative is zero."' }]);
    expect(outbox(calls)).toMatchObject([{
      'detail-type': 'ai.grading.requested',
      data: { kind: 'exercise', attemptId, userId: USER, tier: 'free', items: [{ questionId: EXERCISE, answerS3Key: key, gradingPackKey: `grading-packs/${EXERCISE}/2.json`, maxScore: 3 }] },
    }]);
  });

  it('fails the attempt and requests nothing when Storage refuses the answer', async () => {
    const artifacts = { put: async () => { throw new Error('storage down'); }, erase: async () => 0 };
    const { api, calls } = setup(withQuestion(question({ type: 'aiGraded', rubric: [{ maxPoints: 3 }] })), { artifacts });
    expect((await submit(api, { answer: 'Because.' })).error).toMatchObject({ message: 'storage down' });
    expect(outbox(calls)).toEqual([]);
  });

  it('refuses unknown, unpublished and premium questions and malformed bodies', async () => {
    expect((await submit(setup(withQuestion(undefined)).api, { answer: 1 })).error?.code).toBe('NOT_FOUND');
    expect((await submit(setup(withQuestion(question({ premium: true }))).api, { answer: 4 })).error?.code).toBe('TIER_REQUIRED');
    expect((await submit(setup(withQuestion(question())).api, { answer: 4, userId: USER })).error?.code).toBe('VALIDATION_FAILED');
    expect((await submit(setup(withQuestion(question())).api, { answer: 'four' })).error?.code).toBe('VALIDATION_FAILED');
    const { api } = setup(withQuestion(question()));
    expect((await call(api.submitExerciseAttempt, { exerciseId: 'nope' }, { body: { answer: 4 } })).error?.code).toBe('NOT_FOUND');
  });

  it('replays the first response for the same Idempotency-Key and refuses another body', async () => {
    const { api, calls } = setup(withQuestion(question()));
    const key = { 'Idempotency-Key': '01JF9A0000000000000000000K' };
    const first = await submit(api, { answer: 4 }, key);
    const again = await submit(api, { answer: 4 }, key);
    expect(again.result).toEqual(first.result);
    expect(calls.filter((c) => c.text.includes('insert into')).length).toBe(1);
    expect((await submit(api, { answer: 5 }, key)).error?.code).toBe('IDEMPOTENCY_KEY_REUSED');
  });

  it('needs a token and answers 503 MAINTENANCE when the module is in maintenance', async () => {
    expect((await submit(setup(withQuestion(question()), { token: undefined }).api, { answer: 4 })).error?.code).toBe('UNAUTHENTICATED');
    expect((await submit(setup(withQuestion(question()), { maintenance: true }).api, { answer: 4 })).error?.code).toBe('MAINTENANCE');
  });
});

describe('reading attempts', () => {
  it('pages the caller own attempts newest first', async () => {
    const { api, calls } = setup((text) => (text.includes('from exams.exercise_attempts') ? [attemptRow, { ...attemptRow, attempt_id: 'x' }] : undefined));
    const { result } = await call(api.listExerciseAttempts, { exerciseId: EXERCISE }, { path: '/exercises/x/attempts?limit=1' });
    expect(contractErrors('AttemptPage', result?.body)).toEqual([]);
    expect(result?.body).toMatchObject({ items: [{ attemptId: ATTEMPT, feedback: 'Correct.', submittedAt: '2026-12-12T10:00:00Z' }] });
    expect((result?.body as { nextCursor: string }).nextCursor).toBeTruthy();
    expect(calls[0]?.actor.kind).toBe('student');
    expect(calls[0]?.values).toEqual([USER, EXERCISE, null, 2]);
    const bad = await call(api.listExerciseAttempts, { exerciseId: EXERCISE }, { path: '/x?limit=99' });
    expect(bad.error?.code).toBe('VALIDATION_FAILED');
  });

  it('polls one attempt, and 404s when it is not the caller own', async () => {
    const { api } = setup((text) => (text.includes('attempt_id = $2') ? [{ ...attemptRow, status: 'GRADING_DEFERRED', correct: null, score: null, feedback: null }] : undefined));
    const { result } = await call(api.getExerciseAttempt, { attemptId: ATTEMPT });
    expect(result?.body).toEqual({ attemptId: ATTEMPT, exerciseId: EXERCISE, status: 'GRADING_DEFERRED', maxScore: 1, submittedAt: '2026-12-12T10:00:00Z' });
    expect(contractErrors('Attempt', result?.body)).toEqual([]);
    expect((await call(setup().api.getExerciseAttempt, { attemptId: ATTEMPT })).error?.code).toBe('NOT_FOUND');
  });
});

describe('GET /v1/exam-templates', () => {
  const row = { template_id: ATTEMPT, course_id: COURSE, title: { en: 'Final', sv: 'Slutprov' }, duration_sec: 3600, question_count: 20, premium: true, pass_ratio: '0.6' };

  it('lists templates in the request locale, filtered by course', async () => {
    const { api, calls } = setup(() => [row]);
    const { result } = await call(api.listTemplates, undefined, { path: `/exam-templates?courseId=${COURSE}`, headers: { 'Accept-Language': 'sv' } });
    expect(result?.body).toEqual({ items: [{ templateId: ATTEMPT, courseId: COURSE, title: 'Slutprov', durationSec: 3600, questionCount: 20, passRatio: 0.6, premium: true }] });
    expect(contractErrors('ExamTemplateList', result?.body)).toEqual([]);
    expect(calls[0]?.values).toEqual([COURSE]);
    expect((await call(api.listTemplates, undefined, { path: '/exam-templates?courseId=x' })).error?.code).toBe('VALIDATION_FAILED');
  });
});

describe('GET /v1/health', () => {
  it('checks configuration and Postgres, and ignores maintenance', async () => {
    const { result } = await call(setup(() => [], { maintenance: true }).api.getHealth, undefined);
    expect(result?.body).toEqual({ status: 'ok', module: 'exams', version: 'abc123' });
    expect(contractErrors('Health', result?.body, 'shared')).toEqual([]);
    expect((await call(setup(() => [], { configured: false }).api.getHealth, undefined)).error?.code).toBe('DEPENDENCY_UNAVAILABLE');
    expect((await call(setup(() => new Error('down')).api.getHealth, undefined)).error?.code).toBe('DEPENDENCY_UNAVAILABLE');
  });
});

const EXAM = '01JF9A00000000000000000005';
const TEMPLATE = '01JF9A00000000000000000006';
const Q1 = '01JF9A00000000000000000007';
const Q2 = '01JF9A00000000000000000008';
const KEY = { 'Idempotency-Key': '01JF9A0000000000000000000K' };
const stem = { en: 'Is 1 odd?', sv: 'Är 1 udda?' };
const tf = { type: 'tf', answerKey: true, tolerance: null, units: null, rubric: null };
const symbolic = { type: 'symbolic', answerKey: 'x^2', tolerance: null, units: null, rubric: null };

/** One attempt the fake database keeps state for: the conditional submit flips it once. */
function examDb(over: Record<string, unknown> = {}) {
  const exam: Record<string, unknown> | undefined = over['missing'] ? undefined : {
    attempt_id: EXAM, template_id: TEMPLATE, mode: 'timed', status: 'ACTIVE', grading_status: null, score: null, max_score: null,
    passed: null, deadline: new Date(NOW + 600_000), created_at: new Date(NOW - 600_000), submitted_at: null, ...over,
  };
  const respond: Responder = (text, values) => {
    if (text.includes('for update of a')) {
      return exam ? [{ template_id: TEMPLATE, course_id: COURSE, pass_ratio: '0.5', created_at: exam['created_at'], submitted_at: new Date(NOW) }] : [];
    }
    if (text.includes('q.topic_ids')) {
      return [
        { status: 'GRADED', score: '1', max_score: '1', provisional: null, topic_ids: ['01JF9A00000000000000000T0P'] },
        { status: 'PENDING_SYMBOLIC', score: null, max_score: '1', provisional: null, topic_ids: ['01JF9A00000000000000000T0P'] },
      ];
    }
    if (text.includes('count(*)::int as n from exams.attempts')) return [{ n: 2 }];
    if (text.includes('from exams.templates')) {
      return [{
        course_id: COURSE, duration_sec: 3600, question_count: 2, premium: over['premium'] ?? false,
        selection: over['selection'] ?? {}, pass_ratio: 'pass_ratio' in over ? over['pass_ratio'] : '0.5',
      }];
    }
    if (text.includes('as "questionId"')) return [{ questionId: Q2, version: 3, type: 'symbolic', topicIds: [] }, { questionId: Q1, version: 1, type: 'tf', topicIds: [] }];
    if (text.includes('with ordinality d(id, ord)')) {
      const bank: Record<string, object> = { [Q1]: { question_id: Q1, version: 1, stem, ...tf }, [Q2]: { question_id: Q2, version: 3, stem, ...symbolic } };
      return (values[0] as string[]).map((id) => bank[id] as object);
    }
    if (text.includes("set status = 'SUBMITTED'")) {
      if (exam?.['status'] !== 'ACTIVE') return [];
      exam['status'] = 'SUBMITTED';
      return [{ template_id: TEMPLATE, created_at: exam['created_at'] }];
    }
    if (text.includes('set grading_status') && exam) exam['grading_status'] = values[2];
    if (text.includes('i.answer, q.type')) return [{ question_id: Q1, answer: true, ...tf }, { question_id: Q2, answer: 'x*x', ...symbolic }];
    if (text.includes('select a.status, a.deadline')) return exam ? [{ status: exam['status'], deadline: exam['deadline'], ...tf }] : [];
    if (text.includes('q.type, q.stem')) {
      return [
        { question_id: Q1, type: 'tf', stem, max_score: '1', answer: true, status: 'GRADED', score: '1', feedback: { en: 'Correct.', sv: 'Rätt.' }, provisional: null },
        { question_id: Q2, type: 'symbolic', stem, max_score: '1', answer: null, status: 'PENDING_SYMBOLIC', score: null, feedback: null, provisional: null },
      ];
    }
    if (text.includes('from exams.attempts')) return exam ? [exam] : [];
    return undefined;
  };
  return { exam, respond };
}

describe('POST /v1/exams', () => {
  const start = (api: ReturnType<typeof setup>['api'], body: unknown, headers: Record<string, string> = KEY) => call(api.startExam, undefined, { body, headers });

  it('starts a timed exam with a server deadline, as the module, and emits exam.started', async () => {
    const { api, calls } = setup(examDb().respond);
    const { result } = await start(api, { mode: 'timed', templateId: TEMPLATE });
    expect(result?.status).toBe(201);
    expect(contractErrors('ExamStarted', result?.body)).toEqual([]);
    const { questions } = result?.body as { questions: { questionId: string }[] };
    expect(result?.body).toMatchObject({ deadline: '2026-12-12T11:00:00Z' });
    expect(questions.find((q) => q.questionId === Q1)).toEqual({ questionId: Q1, type: 'tf', stem: 'Is 1 odd?', maxScore: 1 });
    expect(JSON.stringify(result?.body)).not.toContain('answerKey');
    // drawExam (seeded shuffle) picks the order; the items are stored in the order the student sees them.
    const items = calls.find((c) => c.text.includes('insert into exams.attempt_items'));
    expect(items?.actor).toEqual({ kind: 'system' });
    const ids = items?.values[3] as string[];
    expect(ids).toEqual(questions.map((q) => q.questionId));
    expect([...ids].sort()).toEqual([Q1, Q2]);
    expect(items?.values.slice(1, 3)).toEqual([USER, 'b2c']);
    expect(items?.values[4]).toEqual(ids.map((id) => (id === Q1 ? 1 : 3)));
    const seed = calls.find((c) => c.text.includes('insert into exams.attempts'))?.values[5];
    expect(seed).toMatch(/^-?\d+$/);
    expect(outbox(calls)).toMatchObject([{ 'detail-type': 'exam.started', data: { userId: USER, courseId: COURSE, mode: 'timed', questionCount: 2 } }]);
  });

  it('refuses a missing key, bad bodies, unknown and premium templates, and a reused key', async () => {
    const { api, calls } = setup(examDb().respond);
    expect((await start(api, { mode: 'timed', templateId: TEMPLATE }, {})).error?.code).toBe('VALIDATION_FAILED');
    expect((await start(api, { mode: 'exam', templateId: TEMPLATE })).error?.code).toBe('VALIDATION_FAILED');
    expect((await start(api, { mode: 'timed', practiceSet: { itemIds: [Q1] } })).error?.code).toBe('VALIDATION_FAILED');
    expect((await start(setup(() => []).api, { mode: 'timed', templateId: TEMPLATE })).error?.code).toBe('NOT_FOUND');
    expect((await start(setup(examDb({ premium: true }).respond).api, { mode: 'timed', templateId: TEMPLATE })).error?.code).toBe('TIER_REQUIRED');
    const first = await start(api, { mode: 'timed', templateId: TEMPLATE });
    expect((await start(api, { mode: 'timed', templateId: TEMPLATE })).result).toEqual(first.result);
    expect(calls.filter((c) => c.text.includes('insert into exams.attempts')).length).toBe(1);
    expect((await start(api, { mode: 'adaptive', templateId: TEMPLATE })).error?.code).toBe('IDEMPOTENCY_KEY_REUSED');
  });

  it('refuses a template without a pass mark, and one whose selection its pool cannot fill (ADR-0045)', async () => {
    const noPassMark = setup(examDb({ pass_ratio: null }).respond);
    expect((await start(noPassMark.api, { mode: 'timed', templateId: TEMPLATE })).error).toMatchObject({ code: 'CONFLICT', detail: 'The exam has no pass mark yet' });
    const tooFew = setup(examDb({ selection: { types: ['tf'] } }).respond);
    expect((await start(tooFew.api, { mode: 'timed', templateId: TEMPLATE })).error?.code).toBe('CONFLICT');
    expect(tooFew.calls.some((c) => c.text.includes('insert into exams.attempts'))).toBe(false);
  });
});

describe('exam state and history', () => {
  it('pages the caller attempts', async () => {
    const { api, calls } = setup(examDb().respond);
    const { result } = await call(api.listExams, undefined, { path: '/exams' });
    expect(contractErrors('ExamPage', result?.body)).toEqual([]);
    expect(result?.body).toMatchObject({ items: [{ attemptId: EXAM, status: 'ACTIVE', startedAt: '2026-12-12T09:50:00Z' }], nextCursor: null });
    expect(calls[0]?.actor.kind).toBe('student');
  });

  it('reports the remaining time from the server clock and the saved answers', async () => {
    const { api, calls } = setup(examDb().respond);
    const { result } = await call(api.getExam, { attemptId: EXAM });
    expect(contractErrors('ExamState', result?.body)).toEqual([]);
    expect(result?.body).toMatchObject({ status: 'ACTIVE', remainingSec: 600, answers: { [Q1]: true } });
    expect(calls.some((c) => c.actor.kind === 'system')).toBe(false);
  });

  it('lazily submits an attempt past its deadline and grace', async () => {
    const { api, calls } = setup(examDb({ deadline: new Date(NOW - 16_000) }).respond);
    const { result } = await call(api.getExam, { attemptId: EXAM });
    expect(result?.body).toMatchObject({ status: 'SUBMITTED', remainingSec: 0 });
    expect(outbox(calls)).toMatchObject([
      { 'detail-type': 'exam.submitted', data: { reason: 'timeout', submittedAt: '2026-12-12T09:59:59Z', durationSec: 599 } },
      { 'detail-type': 'exam.graded', data: { final: false } },
    ]);
  });

  it('404s on another student attempt and on a malformed ID', async () => {
    expect((await call(setup(examDb({ missing: true }).respond).api.getExam, { attemptId: EXAM })).error?.code).toBe('NOT_FOUND');
    expect((await call(setup().api.getExam, { attemptId: 'x' })).error?.code).toBe('NOT_FOUND');
  });
});

describe('PUT /v1/exams/{attemptId}/answers/{questionId}', () => {
  const save = (respond: Responder, answer: unknown) => {
    const { api, calls } = setup(respond);
    return call(api.saveExamAnswer, { attemptId: EXAM, questionId: Q1 }, { method: 'PUT', body: { answer } }).then((r) => ({ ...r, calls }));
  };

  it('saves the answer as the student', async () => {
    const { result, calls } = await save(examDb().respond, false);
    expect(result?.status).toBe(204);
    const update = calls.find((c) => c.text.includes('set answer'));
    expect(update?.actor.kind).toBe('student');
    expect(update?.values).toEqual([USER, EXAM, Q1, 'false']);
  });

  it('returns EXAM_CLOSED after the grace period or submit, and validates the answer', async () => {
    expect((await save(examDb({ deadline: new Date(NOW - 16_000) }).respond, true)).error?.code).toBe('EXAM_CLOSED');
    expect((await save(examDb({ deadline: new Date(NOW - 10_000) }).respond, true)).result?.status).toBe(204);
    expect((await save(examDb({ status: 'SUBMITTED' }).respond, true)).error?.code).toBe('EXAM_CLOSED');
    expect((await save(examDb().respond, 'yes')).error?.code).toBe('VALIDATION_FAILED');
    expect((await save(examDb({ missing: true }).respond, true)).error?.code).toBe('NOT_FOUND');
    const closedByDb = examDb().respond;
    const raced: Responder = (text, values) => (text.includes('set answer') ? Object.assign(new Error('exams: the attempt is closed'), { code: '42501' }) : closedByDb(text, values));
    expect((await save(raced, true)).error?.code).toBe('EXAM_CLOSED');
  });
});

describe('POST /v1/exams/{attemptId}/submit', () => {
  it('grades auto items, queues symbolic ones and reports PARTIAL', async () => {
    const { api, calls } = setup(examDb().respond);
    const { result } = await call(api.submitExam, { attemptId: EXAM }, { method: 'POST', headers: KEY });
    expect(contractErrors('ExamSubmitted', result?.body)).toEqual([]);
    expect(result?.body).toEqual({ attemptId: EXAM, gradingStatus: 'PARTIAL', items: [{ questionId: Q1, status: 'GRADED' }, { questionId: Q2, status: 'PENDING_SYMBOLIC' }] });
    const grades = calls.find((c) => c.text.includes('update exams.attempt_items i'));
    expect(grades?.actor).toEqual({ kind: 'system' });
    expect(grades?.values.slice(2, 5)).toEqual([[Q1, Q2], ['GRADED', 'PENDING_SYMBOLIC'], [1, null]]);
    const sent = calls.find((c) => c.text.includes('pgmq.send'));
    expect(JSON.parse(sent?.values[0] as string)).toEqual({ attemptId: EXAM, userId: USER, questionId: Q2, kind: 'exam', correlationId: 'corr-0001-test' });
    expect(outbox(calls)).toMatchObject([
      { 'detail-type': 'exam.submitted', data: { reason: 'manual', durationSec: 600, pendingAiItems: 0, pendingSymbolicItems: 1 } },
      {
        'detail-type': 'exam.graded',
        data: {
          userId: USER, attemptId: EXAM, templateId: TEMPLATE, courseId: COURSE, score: 1, maxScore: 2, passed: true, durationSec: 600,
          attemptNo: 2, final: false, perTopic: [{ topicId: '01JF9A00000000000000000T0P', score: 1, max: 1 }],
        },
      },
    ]);
    const stored = calls.find((c) => c.text.includes('set grading_status'));
    expect(stored?.values).toEqual([USER, EXAM, 'PARTIAL', 2, false, 1, true]);
  });

  it('replays the same key, refuses a second submit with 409 and an unknown attempt with 404', async () => {
    const { api } = setup(examDb().respond);
    const first = await call(api.submitExam, { attemptId: EXAM }, { method: 'POST', headers: KEY });
    expect((await call(api.submitExam, { attemptId: EXAM }, { method: 'POST', headers: KEY })).result).toEqual(first.result);
    const other = { 'Idempotency-Key': '01JF9A0000000000000000000M' };
    expect((await call(api.submitExam, { attemptId: EXAM }, { method: 'POST', headers: other })).error?.code).toBe('CONFLICT');
    expect((await call(setup(examDb({ missing: true }).respond).api.submitExam, { attemptId: EXAM }, { method: 'POST', headers: KEY })).error?.code).toBe('NOT_FOUND');
    expect((await call(api.submitExam, { attemptId: EXAM }, { method: 'POST' })).error?.code).toBe('VALIDATION_FAILED');
  });
});

describe('GET /v1/exams/{attemptId}/result', () => {
  it('returns per-item results once submitted, and 409 while the exam is open', async () => {
    const { api } = setup(examDb({ status: 'SUBMITTED', grading_status: 'PARTIAL', max_score: '2' }).respond);
    const { result } = await call(api.getExamResult, { attemptId: EXAM }, { headers: { 'Accept-Language': 'sv' } });
    expect(contractErrors('ExamResult', result?.body)).toEqual([]);
    expect(result?.body).toEqual({
      attemptId: EXAM, gradingStatus: 'PARTIAL', maxScore: 2,
      items: [{ questionId: Q1, status: 'GRADED', score: 1, maxScore: 1, feedback: 'Rätt.' }, { questionId: Q2, status: 'PENDING_SYMBOLIC', maxScore: 1 }],
    });
    expect((await call(setup(examDb().respond).api.getExamResult, { attemptId: EXAM })).error?.code).toBe('CONFLICT');
  });
});

describe('GET /v1/exams/{attemptId}/review', () => {
  const withKeys = (respond: Responder): Responder => (text, values) =>
    text.includes('q.answer_key, q.symbolic_form')
      ? [
          { question_id: Q1, answer: true, answer_key: true, symbolic_form: null, units: null },
          { question_id: Q2, answer: null, answer_key: '"x^2"', symbolic_form: 'x^2', units: null },
        ]
      : respond(text, values);

  it('shows solutions and the student answers once submitted, on the student role', async () => {
    const { api, calls } = setup(withKeys(examDb({ status: 'SUBMITTED' }).respond));
    const { result } = await call(api.getExamReview, { attemptId: EXAM });
    expect(contractErrors('ExamReview', result?.body)).toEqual([]);
    expect(result?.body).toEqual({ attemptId: EXAM, items: [{ questionId: Q1, solution: 'true', answer: true }, { questionId: Q2, solution: 'x^2' }] });
    expect(calls.find((c) => c.text.includes('q.answer_key'))?.actor.kind).toBe('student');
  });

  it('answers 409 while the exam is open, 404 for an unknown attempt, 401 without a token and 503 in maintenance', async () => {
    const open = setup(withKeys(examDb().respond));
    expect((await call(open.api.getExamReview, { attemptId: EXAM })).error).toMatchObject({ code: 'CONFLICT' });
    expect(open.calls.some((c) => c.text.includes('q.answer_key'))).toBe(false);
    expect((await call(setup(examDb({ missing: true }).respond).api.getExamReview, { attemptId: EXAM })).error?.code).toBe('NOT_FOUND');
    expect((await call(setup(examDb().respond).api.getExamReview, { attemptId: 'nope' })).error?.code).toBe('NOT_FOUND');
    expect((await call(setup(examDb().respond, { token: undefined }).api.getExamReview, { attemptId: EXAM })).error?.code).toBe('UNAUTHENTICATED');
    expect((await call(setup(examDb().respond, { maintenance: true }).api.getExamReview, { attemptId: EXAM })).error?.code).toBe('MAINTENANCE');
  });
});

describe('POST /v1/exams/{attemptId}/review-requests', () => {
  const body = { questionId: Q2, reason: 'Step 2 is right.' };
  const target = (row: object | undefined, insert?: Error): Responder => (text) => {
    if (text.includes('select i.status, q.type')) return row ? [row] : [];
    if (text.includes('insert into exams.review_requests') && insert) return insert;
    return undefined;
  };
  const ask = (respond: Responder, b: unknown = body, headers: Record<string, string> = {}) => {
    const s = setup(respond);
    return { ...s, run: () => call(s.api.requestExamReview, { attemptId: EXAM }, { body: b, headers }) };
  };

  it('files a request for an AI grade as the verified user, on the student role', async () => {
    const { run, calls } = ask(target({ status: 'GRADED', type: 'aiGraded' }));
    const { result } = await run();
    expect(result?.status).toBe(201);
    expect(contractErrors('ReviewRequestCreated', result?.body)).toEqual([]);
    const { requestId } = result?.body as { requestId: string };
    const insert = calls.find((c) => c.text.includes('insert into exams.review_requests'));
    expect(insert?.actor.kind).toBe('student');
    expect(insert?.values).toEqual([requestId, USER, 'b2c', EXAM, Q2, 'Step 2 is right.']);
  });

  it('replays an Idempotency-Key and refuses it with another body', async () => {
    const s = setup(target({ status: 'NEEDS_REVIEW', type: 'aiGraded' }));
    const post = (b: unknown) => call(s.api.requestExamReview, { attemptId: EXAM }, { body: b, headers: KEY });
    const first = await post(body);
    expect((await post(body)).result).toEqual(first.result);
    expect((await post({ ...body, reason: 'Other.' })).error?.code).toBe('IDEMPOTENCY_KEY_REUSED');
    expect(s.calls.filter((c) => c.text.includes('insert into exams.review_requests'))).toHaveLength(1);
  });

  it('refuses items that are not AI grades, a second request, unknown items and bad bodies', async () => {
    for (const row of [{ status: 'GRADED', type: 'tf' }, { status: 'GRADING_AI', type: 'aiGraded' }, { status: 'PENDING_AI', type: 'aiGraded' }, { status: 'UNDETERMINED', type: 'symbolic' }]) {
      const { run, calls } = ask(target(row));
      expect((await run()).error?.code, JSON.stringify(row)).toBe('CONFLICT');
      expect(calls.some((c) => c.text.includes('insert into'))).toBe(false);
    }
    const duplicate = Object.assign(new Error('duplicate key'), { code: '23505' });
    expect((await ask(target({ status: 'GRADED', type: 'aiGraded' }, duplicate)).run()).error).toMatchObject({ code: 'CONFLICT', detail: 'A review is already requested for this item' });
    expect((await ask(target(undefined)).run()).error?.code).toBe('NOT_FOUND');
    for (const bad of [{ questionId: Q2 }, { ...body, reason: '' }, { ...body, reason: 'x'.repeat(2001) }, { ...body, questionId: 'nope' }, { ...body, extra: 1 }, []]) {
      expect((await ask(target({ status: 'GRADED', type: 'aiGraded' }), bad).run()).error?.code, JSON.stringify(bad)).toBe('VALIDATION_FAILED');
    }
    const s = setup(target({ status: 'GRADED', type: 'aiGraded' }), { token: undefined });
    expect((await call(s.api.requestExamReview, { attemptId: EXAM }, { body })).error?.code).toBe('UNAUTHENTICATED');
  });
});
