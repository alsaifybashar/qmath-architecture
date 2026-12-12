import { MaintenanceChecker, createIdempotencyRunner, problems } from '@qmath/server';
import type { HttpResult, IdempotencyRecord, IdempotencyStore } from '@qmath/server';
import { describe, expect, it } from 'vitest';
import { fakeDb } from '../../fake-db.test-helper.js';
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

function setup(respond: Responder = () => [], options: { maintenance?: boolean; configured?: boolean; token?: string | undefined } = {}) {
  const { db, calls } = fakeDb((text, values) => respond(text, values) ?? []);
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
    configured: () => options.configured ?? true,
    version: 'abc123',
    now: () => NOW,
  });
  return { api, calls };
}

async function call<P>(handler: ExamsHandler<P>, params: P, init: { path?: string; headers?: Record<string, string>; body?: unknown } = {}) {
  const headers = Object.fromEntries(Object.entries(init.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
  const ctx: ApiContext = { correlationId: 'corr-0001-test', headers };
  const request = new Request(`https://qmath.test/api/exams/v1${init.path ?? '/x'}`, {
    method: init.body === undefined ? 'GET' : 'POST',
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
    expect(JSON.parse(sent?.values[0] as string)).toEqual({ attemptId, userId: USER, questionId: EXERCISE, kind: 'exercise' });
  });

  it('marks an AI-graded answer GRADING_AI with the rubric as its max score', async () => {
    const { api, calls } = setup(withQuestion(question({ type: 'aiGraded', rubric: [{ maxPoints: 3 }] })));
    const { result } = await submit(api, { answer: 'Because the derivative is zero.' });
    expect(result?.body).toMatchObject({ status: 'GRADING_AI' });
    expect(calls.find((c) => c.text.includes('insert into'))?.values.slice(6, 10)).toEqual(['GRADING_AI', null, null, 3]);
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
  const row = { template_id: ATTEMPT, course_id: COURSE, title: { en: 'Final', sv: 'Slutprov' }, duration_sec: 3600, question_count: 20, premium: true };

  it('lists templates in the request locale, filtered by course', async () => {
    const { api, calls } = setup(() => [row]);
    const { result } = await call(api.listTemplates, undefined, { path: `/exam-templates?courseId=${COURSE}`, headers: { 'Accept-Language': 'sv' } });
    expect(result?.body).toEqual({ items: [{ templateId: ATTEMPT, courseId: COURSE, title: 'Slutprov', durationSec: 3600, questionCount: 20, premium: true }] });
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
