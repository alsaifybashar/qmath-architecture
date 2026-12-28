import { MaintenanceChecker, createIdempotencyRunner, problems } from '@qmath/server';
import type { HttpResult, IdempotencyRecord, IdempotencyStore } from '@qmath/server';
import { describe, expect, it, vi } from 'vitest';
import { fakeDb } from '../../fake-db.test-helper.js';
import { contractErrors } from './contract.test-helper.js';
import { GraderUnavailableError } from '../symbolic/grader.js';
import type { GradeRequest, GradeVerdict, SymbolicGrader } from '../symbolic/grader.js';
import { createExamsApi } from './handlers.js';
import type { ApiContext, ExamsHandler } from './handlers.js';

const USER = '01JF9A00000000000000000001';
const COURSE = '01JF9A00000000000000000002';
const EXERCISE = '01JF9A00000000000000000003';
const ATTEMPT = '01JF9A00000000000000000004';
/** The question behind the exercise item: an attached exercise has its own item ID (ADR-0049). */
const QUESTION = '01JF9A00000000000000000005';
const NOW = Date.parse('2026-12-12T10:00:00Z');
const claims = { 'qm:uid': USER, 'qm:tenant': 'b2c', 'qm:tier': 'premium', role: 'authenticated' };

type Responder = (text: string, values: readonly unknown[]) => unknown[] | Error | undefined;

type GraderOption = GradeVerdict | Error | 'open';

function setup(
  respond: Responder = () => [],
  options: { maintenance?: boolean; configured?: boolean; token?: string | undefined; grader?: GraderOption; weakTopics?: (userId: string, courseId: string) => Promise<string[]> } = {},
) {
  const graded: GradeRequest[] = [];
  const outcome = options.grader ?? { verdict: 'CORRECT', reason: null };
  const grader: SymbolicGrader = {
    available: () => outcome !== 'open',
    grade: async (request) => {
      graded.push(request);
      if (outcome instanceof Error || outcome === 'open') throw outcome;
      return outcome;
    },
  };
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
    grader,
    ...(options.weakTopics ? { weakTopics: options.weakTopics } : {}),
    accessToken: async () => ('token' in options ? options.token : 'jwt'),
    configured: () => options.configured ?? true,
    version: 'abc123',
    now: () => NOW,
  });
  return { api, calls, graded };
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

const SOLUTION = { en: '$2 + 2 = 4$', sv: '$2 + 2 = 4$ (sv)' };
const question = (over: Record<string, unknown> = {}) => ({
  item_id: EXERCISE, question_id: QUESTION, type: 'numeric', answer_key: 4, tolerance: '0.01', units: null, symbolic_form: null, rubric: null, solution: SOLUTION, version: 2, premium: false,
  stem: { en: 'Compute $2 + 2$', sv: 'Beräkna $2 + 2$' }, options: null, variables: null, lastDraw: null, lastStem: null, ...over,
});
const withQuestion =
  (q: unknown): Responder =>
  (text) =>
    text.includes('from exams.question_bank') ? (q ? [q] : []) : undefined;
/** The question, plus the final attempt `exercise.attempted` reads back. */
const graded =
  (q: unknown): Responder =>
  (text, values) =>
    text.includes('as attempt_no')
      ? [{ user_id: USER, exercise_id: EXERCISE, lesson_id: '01JF9A00000000000000000L01', topic_ids: [], type: 'numeric', correct: true, score: 1, max_score: 1, attempt_no: 1, duration_sec: 0, hints_used: 0 }]
      : withQuestion(q)(text, values);
const attemptRow = {
  attempt_id: ATTEMPT, exercise_id: EXERCISE, status: 'GRADED', correct: true, score: '1', max_score: '1',
  feedback: { en: 'Correct.', sv: 'Rätt.' }, ai_feedback: null, created_at: new Date(NOW),
  solution: SOLUTION, answerKey: 4, symbolicForm: null, units: null, premium: false,
};
const outbox = (calls: { text: string; values: readonly unknown[] }[]) =>
  calls.filter((c) => c.text.includes('.outbox (event_id')).map((c) => JSON.parse(c.values[3] as string) as { 'detail-type': string; data: Record<string, unknown> });
const submit = (api: ReturnType<typeof setup>['api'], body: unknown, headers: Record<string, string> = {}) =>
  call(api.submitExerciseAttempt, { exerciseId: EXERCISE }, { body, headers });

describe('POST /v1/exercises/{exerciseId}/attempts', () => {
  it('grades a numeric answer in process, stores it as the verified user and emits exercise.attempted in that transaction', async () => {
    const { api, calls } = setup(graded(question()));
    const { result } = await submit(api, { answer: 4.005 }, { 'Accept-Language': 'sv' });
    expect(result).toMatchObject({ status: 200, body: { status: 'GRADED', correct: true, score: 1, maxScore: 1, feedback: 'Rätt.', solution: SOLUTION.sv } });
    expect(contractErrors('AttemptGraded', result?.body)).toEqual([]);
    const insert = calls.find((c) => c.text.includes('insert into exams.exercise_attempts'));
    expect(insert?.actor).toEqual({ kind: 'system' });
    expect(insert?.values.slice(1, 7)).toEqual([USER, 'b2c', EXERCISE, 2, '4.005', 'GRADED']);
    expect(outbox(calls).map((e) => [e['detail-type'], e.data['gradingMode']])).toEqual([['exercise.attempted', 'auto']]);
  });

  it('stores the seconds and the hints that the browser sent, and 0 when an old browser sends none', async () => {
    const { api, calls } = setup(graded(question()));
    await submit(api, { answer: 4.005, durationSec: 120, hintsUsed: 2 });
    await submit(api, { answer: 4.005 });
    const stored = calls.filter((c) => c.text.includes('insert into exams.exercise_attempts')).map((c) => c.values.slice(13, 15));
    expect(stored).toEqual([[120, 2], [0, 0]]);
  });

  it('grades a symbolic answer with one synchronous SymPy call, outside any transaction', async () => {
    const { api, calls, graded: sent } = setup(graded(question({ type: 'symbolic', answer_key: 'x^2', tolerance: null })), { grader: { verdict: 'INCORRECT', reason: null } });
    const { result } = await submit(api, { answer: 'x*x*x' });
    expect(result).toMatchObject({ status: 200, body: { status: 'GRADED', correct: false, score: 0, maxScore: 1, feedback: 'Not correct.', solution: SOLUTION.en } });
    expect(contractErrors('AttemptGraded', result?.body)).toEqual([]);
    expect(sent).toEqual([{ answer: 'x*x*x', answerKey: 'x^2', tolerance: null, units: null }]);
    expect(calls.find((c) => c.text.includes('insert into'))?.values.slice(6, 9)).toEqual(['GRADED', false, 0]);
    expect(calls.some((c) => c.text.includes('pgmq.send'))).toBe(false);
    expect(outbox(calls).map((e) => e.data['gradingMode'])).toEqual(['symbolic']);
  });

  it('scores an unreadable symbolic answer 0 as UNDETERMINED, with the solution', async () => {
    const { api, calls } = setup(withQuestion(question({ type: 'symbolic', answer_key: 'x^2' })), { grader: { verdict: 'UNDETERMINED', reason: 'PARSE_ERROR' } });
    const { result } = await submit(api, { answer: 'x**' });
    expect(result).toMatchObject({
      status: 200, body: { status: 'UNDETERMINED', correct: false, score: 0, maxScore: 1, feedback: 'The answer could not be read.', solution: SOLUTION.en },
    });
    expect(contractErrors('AttemptGraded', result?.body)).toEqual([]);
    expect(calls.find((c) => c.text.includes('insert into'))?.values.slice(6, 9)).toEqual(['UNDETERMINED', false, 0]);
  });

  it.each([
    ['a timeout', Object.assign(new Error('timeout'), { name: 'TimeoutError' })],
    ['a 503', new GraderUnavailableError('status 503')],
    ['an open breaker', 'open'],
  ] as const)('defers a symbolic check to the exams_symbolic queue on %s, with the solution', async (_name, outcome) => {
    const { api, calls, graded } = setup(withQuestion(question({ type: 'symbolic', answer_key: 'x^2' })), { grader: outcome });
    const { result } = await submit(api, { answer: 'x*x' });
    expect(result).toMatchObject({ status: 202, body: { status: 'GRADING_DEFERRED', solution: SOLUTION.en } });
    expect(contractErrors('AttemptPending', result?.body)).toEqual([]);
    expect(graded.length).toBe(outcome === 'open' ? 0 : 1);
    const { attemptId } = result?.body as { attemptId: string };
    const sent = calls.find((c) => c.text.includes('pgmq.send'));
    expect(JSON.parse(sent?.values[0] as string)).toEqual({ attemptId, userId: USER, questionId: QUESTION, kind: 'exercise', correlationId: 'corr-0001-test' });
  });

  it('gives a step-by-step answer with a correct final answer full marks, with no AI (ADR-0047)', async () => {
    const q = question({ type: 'aiGraded', answer_key: 'Differentiate.', symbolic_form: '2*x', tolerance: null, rubric: [{ maxPoints: 1 }, { maxPoints: 2 }] });
    const { api, calls, graded: sent } = setup(graded(q));
    const { result } = await submit(api, { answer: "f'(x) = 2x" });
    expect(result).toMatchObject({ status: 200, body: { correct: true, score: 3, maxScore: 3, solution: SOLUTION.en } });
    expect(sent[0]?.answer).toBe('2x');
    expect(calls.some((c) => c.text.includes('exams_ai_requests'))).toBe(false);
    expect(outbox(calls).map((e) => [e['detail-type'], e.data['gradingMode']])).toEqual([['exercise.attempted', 'symbolic']]);
  });

  it('sends a step-by-step answer with a wrong final answer to AI, saying what the code found', async () => {
    const q = question({ type: 'aiGraded', answer_key: 'Differentiate.', symbolic_form: '2*x', tolerance: null, rubric: [{ maxPoints: 3 }] });
    const { api, calls } = setup(withQuestion(q), { grader: { verdict: 'INCORRECT', reason: null } });
    const { result } = await submit(api, { answer: "f'(x) = 3x" });
    expect(result).toMatchObject({ status: 202, body: { status: 'GRADING_AI', solution: SOLUTION.en } });
    const sent = calls.find((c) => c.text.includes("pgmq.send('exams_ai_requests'"));
    expect(JSON.parse(sent?.values[0] as string)).toMatchObject({ kind: 'exercise', symbolicFinalCorrect: false });
  });

  it('marks an AI-graded answer GRADING_AI and queues it for the AI request job in the same transaction', async () => {
    const { api, calls, graded } = setup(withQuestion(question({ type: 'aiGraded', answer_key: 'A model answer.', rubric: [{ maxPoints: 3 }] })));
    const { result } = await submit(api, { answer: 'Because the derivative is zero.' });
    expect(result?.body).toMatchObject({ status: 'GRADING_AI', solution: SOLUTION.en });
    expect(contractErrors('AttemptPending', result?.body)).toEqual([]);
    expect(graded).toEqual([]);
    expect(calls.find((c) => c.text.includes('insert into'))?.values.slice(6, 10)).toEqual(['GRADING_AI', null, null, 3]);
    const { attemptId } = result?.body as { attemptId: string };
    const sent = calls.find((c) => c.text.includes("pgmq.send('exams_ai_requests'"));
    expect(sent?.actor).toEqual({ kind: 'system' });
    expect(JSON.parse(sent?.values[0] as string)).toEqual({ attemptId, userId: USER, kind: 'exercise', correlationId: 'corr-0001-test' });
    expect(outbox(calls)).toEqual([]);
  });

  it('refuses unknown, unpublished and premium questions and malformed bodies', async () => {
    expect((await submit(setup(withQuestion(undefined)).api, { answer: 1 })).error?.code).toBe('NOT_FOUND');
    // The token says premium; only exams' own entitlement copy counts.
    expect((await submit(setup(withQuestion(question({ premium: true }))).api, { answer: 4 })).error?.code).toBe('TIER_REQUIRED');
    expect((await submit(setup(withQuestion(question())).api, { answer: 4, userId: USER })).error?.code).toBe('VALIDATION_FAILED');
    expect((await submit(setup(withQuestion(question())).api, { answer: 'four' })).error?.code).toBe('VALIDATION_FAILED');
    const { api } = setup(withQuestion(question()));
    expect((await call(api.submitExerciseAttempt, { exerciseId: 'nope' }, { body: { answer: 4 } })).error?.code).toBe('NOT_FOUND');
  });

  it('grades a premium exercise for a student whose entitlement copy is premium, and reads only exercise items', async () => {
    const { api, calls } = setup((text, values) =>
      text.includes('from exams.entitlements') ? (values[0] === USER ? [{}] : []) : withQuestion(question({ premium: true }))(text, values),
    );
    expect((await submit(api, { answer: 4 })).result?.status).toBe(200);
    expect(calls.find((c) => c.text.includes('from exams.question_bank'))?.text).toContain("q.item_id = any($2::text[]) and q.item_type = 'exercise' and q.unpublished_at is null");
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

describe('an exercise with random numbers (LRN-04c)', () => {
  const variables = [{ name: 'a', min: 2, max: 99, step: 1 }];
  const drawn = (over: Record<string, unknown> = {}) =>
    question({ stem: { en: 'Double {{a}}', sv: 'Dubbla {{a}}' }, answer_key: '2*a', solution: { en: '{{2*a}}', sv: '{{2*a}}' }, variables, ...over });
  const list = (api: ReturnType<typeof setup>['api'], query = `ids=${EXERCISE}`, headers: Record<string, string> = {}) =>
    call(api.listExerciseDraws, undefined, { path: `/exercise-draws?${query}`, headers });
  type Draws = { items: { draw: string; stem: string }[] };

  it('shows the next draw as the student, and grades that draw with its own key, stem and solution', async () => {
    const { api, calls } = setup(graded(drawn()));
    const shown = await list(api, undefined, { 'Accept-Language': 'sv' });
    expect(contractErrors('ExerciseDrawList', shown.result?.body)).toEqual([]);
    expect(calls.every((c) => c.actor.kind === 'student' && c.text.startsWith('select'))).toBe(true);
    const { draw, stem } = (shown.result?.body as Draws).items[0] as Draws['items'][number];
    expect(draw).toBe('2.1');
    const a = Number(/^Dubbla (\d+)$/.exec(stem)?.[1]);
    const { result } = await submit(api, { answer: 2 * a, draw }, { 'Accept-Language': 'sv' });
    expect(result?.body).toEqual({ status: 'GRADED', correct: true, score: 1, maxScore: 1, feedback: 'Rätt.', solution: String(2 * a), draw, stem });
    expect(contractErrors('AttemptGraded', result?.body)).toEqual([]);
    const stored = calls.find((c) => c.text.includes('insert into exams.exercise_attempts'))?.values;
    expect(stored?.[11]).toBe(1);
    expect(JSON.parse(stored?.[12] as string)).toMatchObject({ stem: { sv: stem }, answer_key: 2 * a, tolerance: '0.01' });
  });

  it('needs a draw, and answers any other with the present question, storing nothing', async () => {
    const { api, calls } = setup(withQuestion(drawn({ version: 3 })));
    const { items: [now] } = (await list(api)).result?.body as Draws;
    expect((await submit(api, { answer: 4 })).error).toMatchObject({ code: 'VALIDATION_FAILED', extra: { errors: [{ path: 'draw' }] } });
    expect((await submit(api, { answer: 4, draw: 3 })).error?.code).toBe('VALIDATION_FAILED');
    for (const draw of ['2.1', '3.2', '3.1 ', '', '\u0000']) {
      expect((await submit(api, { answer: 4, draw })).error).toMatchObject({ code: 'CONFLICT', extra: { draw: '3.1', stem: now?.stem } });
    }
    expect(calls.some((c) => c.text.includes('insert into'))).toBe(false);
  });

  it('never grades an answer to earlier numbers against an exercise that has none now', async () => {
    const { error } = await submit(setup(withQuestion(question())).api, { answer: 4, draw: '1.1' });
    expect(error).toMatchObject({ code: 'CONFLICT', extra: { stem: 'Compute $2 + 2$' } });
    expect((error as { extra?: { draw?: string } }).extra?.draw).toBeUndefined();
  });

  it('leaves out premium exercises without an entitlement and those without random numbers, and refuses malformed IDs', async () => {
    expect((await list(setup(withQuestion(drawn({ premium: true }))).api)).result?.body).toEqual({ items: [] });
    expect((await list(setup(withQuestion(question())).api)).result?.body).toEqual({ items: [] });
    const { api } = setup();
    for (const query of ['', 'ids=', 'ids=x', `ids=${Array(51).fill(EXERCISE).join(',')}`]) expect((await list(api, query)).error?.code).toBe('VALIDATION_FAILED');
    expect((await list(setup(undefined, { token: undefined }).api)).error?.code).toBe('UNAUTHENTICATED');
    expect((await list(setup(undefined, { maintenance: true }).api)).error?.code).toBe('MAINTENANCE');
  });
});

describe('reading attempts', () => {
  it('pages the caller own attempts newest first', async () => {
    const { api, calls } = setup((text) => (text.includes('from exams.exercise_attempts') ? [attemptRow, { ...attemptRow, attempt_id: 'x' }] : undefined));
    const { result } = await call(api.listExerciseAttempts, { exerciseId: EXERCISE }, { path: '/exercises/x/attempts?limit=1' });
    expect(contractErrors('AttemptPage', result?.body)).toEqual([]);
    expect(result?.body).toMatchObject({ items: [{ attemptId: ATTEMPT, feedback: 'Correct.', solution: SOLUTION.en, submittedAt: '2026-12-12T10:00:00Z' }] });
    expect((result?.body as { nextCursor: string }).nextCursor).toBeTruthy();
    expect(calls[0]?.actor.kind).toBe('student');
    expect(calls[0]?.values).toEqual([USER, EXERCISE, null, 2]);
    const bad = await call(api.listExerciseAttempts, { exerciseId: EXERCISE }, { path: '/x?limit=99' });
    expect(bad.error?.code).toBe('VALIDATION_FAILED');
  });

  it('polls one attempt, and 404s when it is not the caller own', async () => {
    const { api } = setup((text) => (text.includes('attempt_id = $2') ? [{ ...attemptRow, status: 'GRADING_DEFERRED', correct: null, score: null, feedback: null }] : undefined));
    const { result } = await call(api.getExerciseAttempt, { attemptId: ATTEMPT });
    expect(result?.body).toEqual({
      attemptId: ATTEMPT, exerciseId: EXERCISE, status: 'GRADING_DEFERRED', maxScore: 1, solution: SOLUTION.en, submittedAt: '2026-12-12T10:00:00Z',
    });
    expect(contractErrors('Attempt', result?.body)).toEqual([]);
    expect((await call(setup().api.getExerciseAttempt, { attemptId: ATTEMPT })).error?.code).toBe('NOT_FOUND');
  });
});

describe('reading attempts at a premium exercise', () => {
  const steps = [{ step: '$2x$', awarded: 1, maxScore: 1, comment: 'Rätt.' }];
  const premiumRow = { ...attemptRow, correct: false, score: '2', max_score: '3', feedback: null, ai_feedback: { feedback: 'Bra början.', steps }, premium: true };
  const own = { attemptId: ATTEMPT, exerciseId: EXERCISE, status: 'GRADED', correct: false, score: 2, maxScore: 3, feedback: 'Bra början.', steps, submittedAt: '2026-12-12T10:00:00Z' };
  // The token always says premium; only exams' own entitlement copy counts.
  const reads = (entitled: boolean, rows: unknown[] = [premiumRow]) =>
    setup((text) => (text.includes('from exams.entitlements') ? (entitled ? [{}] : []) : text.includes('from exams.exercise_attempts') ? rows : undefined));
  const both = async (api: ReturnType<typeof setup>['api']) => ({
    one: (await call(api.getExerciseAttempt, { attemptId: ATTEMPT })).result?.body,
    page: (await call(api.listExerciseAttempts, { exerciseId: EXERCISE }, { path: '/exercises/x/attempts' })).result?.body,
  });

  it('shows the solution on both routes while the entitlement copy is premium, read as the student', async () => {
    const { api, calls } = reads(true);
    const { one, page } = await both(api);
    expect(one).toEqual({ ...own, solution: SOLUTION.en });
    expect(page).toEqual({ items: [{ ...own, solution: SOLUTION.en }], nextCursor: null });
    expect(calls.filter((c) => c.text.includes('exams.entitlements')).map((c) => [c.actor.kind, c.values])).toEqual([['student', [USER]], ['student', [USER]]]);
  });

  it("hides it on both routes once the student is downgraded, keeping the student's own score, status and AI feedback", async () => {
    const { one, page } = await both(reads(false).api);
    expect(one).toEqual(own);
    expect(page).toEqual({ items: [own], nextCursor: null });
    expect(contractErrors('Attempt', one)).toEqual([]);
    expect(contractErrors('AttemptPage', page)).toEqual([]);
  });

  it('leaves a free exercise unchanged without premium, and still 404s on an attempt that is not the caller own', async () => {
    const free = await both(reads(false, [{ ...premiumRow, premium: false }]).api);
    expect(free.one).toEqual({ ...own, solution: SOLUTION.en });
    expect(free.page).toEqual({ items: [{ ...own, solution: SOLUTION.en }], nextCursor: null });
    const { api, calls } = reads(true, []);
    expect((await call(api.getExerciseAttempt, { attemptId: ATTEMPT })).error?.code).toBe('NOT_FOUND');
    expect(calls.find((c) => c.text.includes('x.attempt_id = $2'))?.values).toEqual([USER, ATTEMPT]);
  });
});

describe('GET /v1/lessons/{lessonId}/exercise-attempts/latest', () => {
  const LESSON = '01JF9A00000000000000000006';
  const OTHER = '01JF9A00000000000000000007';
  const aiRow = { ...attemptRow, exercise_id: OTHER, attempt_id: OTHER, correct: false, score: '2', max_score: '3', feedback: null, premium: true,
    ai_feedback: { feedback: 'Bra början.', steps: [{ step: '$2x$', awarded: 1, maxScore: 1, comment: 'Rätt.' }] } };
  const latest = (rows: unknown[], premium: boolean) =>
    setup((text) => (text.includes('cross join lateral') ? rows : text.includes('exams.entitlements') ? (premium ? [{}] : []) : undefined));
  const get = (api: ReturnType<typeof setup>['api'], query = '', headers: Record<string, string> = {}) =>
    call(api.listLatestLessonExerciseAttempts, { lessonId: LESSON }, { path: `/lessons/${LESSON}/exercise-attempts/latest${query}`, headers });

  it("returns the caller's latest attempt per exercise, with the AI feedback and the solution, as the student", async () => {
    const { api, calls } = latest([attemptRow, aiRow], true);
    const { result } = await get(api, '', { 'Accept-Language': 'sv' });
    expect(contractErrors('AttemptPage', result?.body)).toEqual([]);
    expect(result?.body).toEqual({
      items: [
        { attemptId: ATTEMPT, exerciseId: EXERCISE, status: 'GRADED', correct: true, score: 1, maxScore: 1, feedback: 'Rätt.', solution: SOLUTION.sv, submittedAt: '2026-12-12T10:00:00Z' },
        { attemptId: OTHER, exerciseId: OTHER, status: 'GRADED', correct: false, score: 2, maxScore: 3, feedback: 'Bra början.', steps: aiRow.ai_feedback.steps, solution: SOLUTION.sv, submittedAt: '2026-12-12T10:00:00Z' },
      ],
      nextCursor: null,
    });
    expect(result?.headers).toEqual({ 'cache-control': 'private, no-store' });
    expect(calls.every((c) => c.actor.kind === 'student')).toBe(true);
    expect(calls.find((c) => c.text.includes('exams.entitlements'))?.values).toEqual([USER]);
    expect(calls.find((c) => c.text.includes('cross join lateral'))?.values).toEqual([USER, LESSON, true, null, 21]);
  });

  it('leaves premium exercises out without a premium entitlement, and returns an empty page for a lesson without attempts', async () => {
    const { api, calls } = latest([], false);
    expect((await get(api)).result?.body).toEqual({ items: [], nextCursor: null });
    expect(calls.find((c) => c.text.includes('cross join lateral'))?.values[2]).toBe(false);
  });

  it('pages by exercise ID', async () => {
    const first = await get(latest([attemptRow, aiRow], false).api, '?limit=1');
    const { items, nextCursor } = first.result?.body as { items: { exerciseId: string }[]; nextCursor: string };
    expect(items.map((i) => i.exerciseId)).toEqual([EXERCISE]);
    const { api, calls } = latest([aiRow], false);
    expect((await get(api, `?limit=1&cursor=${nextCursor}`)).result?.body).toMatchObject({ items: [{ exerciseId: OTHER }], nextCursor: null });
    expect(calls.find((c) => c.text.includes('cross join lateral'))?.values.slice(3)).toEqual([EXERCISE, 2]);
  });

  it('refuses a malformed lesson ID or limit, a missing token, and answers 503 in maintenance', async () => {
    expect((await call(setup().api.listLatestLessonExerciseAttempts, { lessonId: 'nope' })).error?.code).toBe('NOT_FOUND');
    expect((await get(setup().api, '?limit=51')).error?.code).toBe('VALIDATION_FAILED');
    expect((await get(setup(undefined, { token: undefined }).api)).error?.code).toBe('UNAUTHENTICATED');
    expect((await get(setup(undefined, { maintenance: true }).api)).error?.code).toBe('MAINTENANCE');
  });
});

describe('GET /v1/mistakes', () => {
  const get = (api: ReturnType<typeof setup>['api'], query = '') => call(api.listMistakes, {} as never, { path: `/mistakes${query}` });

  it('returns wrong attempts with their topics as the student, and pages by attempt ID', async () => {
    const rows = ['01JF9A00000000000000000009', ATTEMPT].map((attempt_id) => ({ ...attemptRow, attempt_id, correct: false, score: '0', topic_ids: [EXERCISE] }));
    const { api, calls } = setup((text) => (text.includes('b.topic_ids') ? rows : undefined));
    const { result } = await get(api, '?limit=1');
    expect(contractErrors('MistakePage', result?.body)).toEqual([]);
    const { items, nextCursor } = result?.body as { items: unknown[]; nextCursor: string };
    expect(items).toMatchObject([{ attemptId: rows[0]?.attempt_id, correct: false, topicIds: [EXERCISE] }]);
    expect(calls.every((c) => c.actor.kind === 'student')).toBe(true);
    await get(api, `?limit=1&cursor=${nextCursor}`);
    expect(calls.filter((c) => c.text.includes('b.topic_ids')).map((c) => c.values)).toEqual([[USER, false, null, 2], [USER, false, rows[0]?.attempt_id, 2]]);
  });

  it('refuses a bad limit, a missing token, and answers 503 in maintenance', async () => {
    expect((await get(setup().api, '?limit=51')).error?.code).toBe('VALIDATION_FAILED');
    expect((await get(setup(undefined, { token: undefined }).api)).error?.code).toBe('UNAUTHENTICATED');
    expect((await get(setup(undefined, { maintenance: true }).api)).error?.code).toBe('MAINTENANCE');
  });
});

describe('a polled AI-graded attempt (ADR-0047)', () => {
  const aiFeedback = { feedback: 'Bra början.', steps: [{ step: '$2x$', awarded: 1, maxScore: 1, comment: 'Rätt.' }] };

  it('returns the AI score, feedback and steps once graded, and NOT_GRADED with the solution when the AI could not grade it', async () => {
    const row = { ...attemptRow, status: 'GRADED', correct: false, score: '2', max_score: '3', feedback: null, ai_feedback: aiFeedback };
    const graded = await call(setup((text) => (text.includes('attempt_id = $2') ? [row] : undefined)).api.getExerciseAttempt, { attemptId: ATTEMPT });
    expect(graded.result?.body).toMatchObject({ status: 'GRADED', score: 2, maxScore: 3, feedback: 'Bra början.', steps: aiFeedback.steps, solution: SOLUTION.en });
    expect(contractErrors('Attempt', graded.result?.body)).toEqual([]);
    const notGraded = { ...row, status: 'NOT_GRADED', correct: null, score: null, ai_feedback: null };
    const { result } = await call(setup((text) => (text.includes('attempt_id = $2') ? [notGraded] : undefined)).api.getExerciseAttempt, { attemptId: ATTEMPT });
    expect(result?.body).toEqual({ attemptId: ATTEMPT, exerciseId: EXERCISE, status: 'NOT_GRADED', maxScore: 3, solution: SOLUTION.en, submittedAt: '2026-12-12T10:00:00Z' });
    expect(contractErrors('Attempt', result?.body)).toEqual([]);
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
const tf = { type: 'tf', answerKey: true, tolerance: null, units: null, symbolicForm: null, rubric: null };
const symbolic = { type: 'symbolic', answerKey: 'x^2', tolerance: null, units: null, symbolicForm: null, rubric: null };

/** One attempt the fake database keeps state for: the conditional submit flips it once. */
function examDb(over: Record<string, unknown> = {}) {
  const exam: Record<string, unknown> | undefined = over['missing'] ? undefined : {
    attempt_id: EXAM, template_id: TEMPLATE, mode: 'timed', status: 'ACTIVE', grading_status: null, score: null, max_score: null,
    passed: null, deadline: new Date(NOW + 600_000), created_at: new Date(NOW - 600_000), submitted_at: null, ...over,
  };
  const respond: Responder = (text, values) => {
    if (text.includes('for update of a')) {
      return exam ? [{ template_id: TEMPLATE, course_id: COURSE, mode: exam['mode'], pass_ratio: '0.5', created_at: exam['created_at'], submitted_at: new Date(NOW) }] : [];
    }
    if (text.includes('topic_ids from exams.attempt_items')) {
      return [
        { status: 'GRADED', score: '1', max_score: '1', topic_ids: ['01JF9A00000000000000000T0P'] },
        { status: 'PENDING_SYMBOLIC', score: null, max_score: '1', topic_ids: ['01JF9A00000000000000000T0P'] },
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
        { question_id: Q1, type: 'tf', stem, max_score: '1', answer: true, status: 'GRADED', score: '1', feedback: { en: 'Correct.', sv: 'Rätt.' }, ai_feedback: null, premium: false },
        { question_id: Q2, type: 'symbolic', stem, max_score: '1', answer: null, status: 'PENDING_SYMBOLIC', score: null, feedback: null, ai_feedback: null, premium: false },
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
    expect((items?.values[6] as string[]).map((p) => JSON.parse(p).stem)).toEqual([{ en: 'Is 1 odd?', sv: expect.any(String) }, { en: 'Is 1 odd?', sv: expect.any(String) }]);
    const seed = calls.find((c) => c.text.includes('insert into exams.attempts'))?.values[5];
    expect(seed).toMatch(/^-?\d+$/);
    expect(outbox(calls)).toMatchObject([{ 'detail-type': 'exam.started', data: { userId: USER, courseId: COURSE, mode: 'timed', questionCount: 2 } }]);
  });

  it('draws the numbers of a question with variables, stores them with the key, and shows only the text', async () => {
    const base = examDb().respond;
    const drawn = {
      type: 'numeric', stem: { en: 'What is {{a}} + 1?', sv: 'Vad är {{a}} + 1?' }, answer_key: 'a + 1', symbolic_form: null, solution: { en: '{{a + 1}}', sv: '{{a + 1}}' },
      tolerance: null, units: null, variables: [{ name: 'a', min: 100, max: 900, step: 1 }],
    };
    const { api, calls } = setup((text, values) => {
      const rows = base(text, values);
      return text.includes('with ordinality d(id, ord)') ? (rows as { question_id: string }[]).map((r) => (r.question_id === Q1 ? { ...r, ...drawn } : r)) : rows;
    });
    const { result } = await start(api, { mode: 'timed', templateId: TEMPLATE });
    expect(contractErrors('ExamStarted', result?.body)).toEqual([]);
    const { questions } = result?.body as { questions: { questionId: string; stem: string }[] };
    const at = questions.findIndex((q) => q.questionId === Q1);
    const a = Number(/^What is (\d{3}) \+ 1\?$/.exec(questions[at]?.stem ?? '')?.[1]);
    expect(questions[at]).toEqual({ questionId: Q1, type: 'numeric', stem: `What is ${a} + 1?`, maxScore: 1 });
    const stored = calls.find((c) => c.text.includes('insert into exams.attempt_items'))?.values[6] as string[];
    expect(JSON.parse(stored[at] as string)).toMatchObject({ stem: { sv: `Vad är ${a} + 1?` }, answer_key: a + 1, solution: { en: String(a + 1) } });
    expect(JSON.parse(stored[1 - at] as string)).toMatchObject({ stem: { en: 'Is 1 odd?' } });
  });

  it('refuses a missing key, bad bodies, unknown and premium templates, and a reused key', async () => {
    const { api, calls } = setup(examDb().respond);
    expect((await start(api, { mode: 'timed', templateId: TEMPLATE }, {})).error?.code).toBe('VALIDATION_FAILED');
    expect((await start(api, { mode: 'exam', templateId: TEMPLATE })).error?.code).toBe('VALIDATION_FAILED');
    expect((await start(api, { mode: 'timed', practiceSet: { itemIds: [Q1] } })).error?.code).toBe('VALIDATION_FAILED');
    expect((await start(setup(() => []).api, { mode: 'timed', templateId: TEMPLATE })).error?.code).toBe('NOT_FOUND');
    expect((await start(setup(examDb({ premium: true }).respond).api, { mode: 'timed', templateId: TEMPLATE })).error?.code).toBe('TIER_REQUIRED');
    const entitled = examDb({ premium: true }).respond;
    const premium = await start(setup((text, values) => (text.includes('from exams.entitlements') ? [{}] : entitled(text, values))).api, { mode: 'timed', templateId: TEMPLATE });
    expect(premium.result?.status).toBe(201);
    const first = await start(api, { mode: 'timed', templateId: TEMPLATE });
    expect((await start(api, { mode: 'timed', templateId: TEMPLATE })).result).toEqual(first.result);
    expect(calls.filter((c) => c.text.includes('insert into exams.attempts')).length).toBe(1);
    expect((await start(api, { mode: 'adaptive', templateId: TEMPLATE })).error?.code).toBe('IDEMPOTENCY_KEY_REUSED');
  });

  describe('as practice (mode adaptive)', () => {
    const W = '01JF9A00000000000000000T0W';
    const withTopics = (respond: Responder): Responder => (text, values) =>
      text.includes('as "questionId"')
        ? [{ questionId: Q2, version: 3, type: 'symbolic', topicIds: [W] }, { questionId: Q1, version: 1, type: 'tf', topicIds: [] }]
        : respond(text, values);
    const order = (r: { result: HttpResult | undefined }) => (r.result?.body as { questions: { questionId: string }[] }).questions.map((q) => q.questionId);

    it('reads the weak topics once, for the template course, and leads with their questions', async () => {
      const asked: string[][] = [];
      const { api, calls } = setup(withTopics(examDb().respond), { weakTopics: async (...args) => (asked.push(args), [W]) });
      const r = await start(api, { mode: 'adaptive', templateId: TEMPLATE });
      expect(asked).toEqual([[USER, COURSE]]);
      expect(order(r)[0]).toBe(Q2);
      expect(r.result?.body).not.toHaveProperty('weakTopicsUnavailable');
      expect(contractErrors('ExamStarted', r.result?.body)).toEqual([]);
      expect(calls.find((c) => c.text.includes('insert into exams.attempts'))?.values[4]).toBe('adaptive');
      expect(outbox(calls)).toMatchObject([{ 'detail-type': 'exam.started', data: { mode: 'adaptive' } }]);
    });

    it.each([
      ['fails', async () => Promise.reject(new Error('down'))],
      ['is late', () => new Promise<string[]>(() => undefined)],
    ])('draws normally and says so when the weak-topics read %s', async (_name, weakTopics) => {
      vi.useFakeTimers();
      try {
        const normal = await start(setup(withTopics(examDb().respond)).api, { mode: 'timed', templateId: TEMPLATE });
        const { api } = setup(withTopics(examDb().respond), { weakTopics });
        const pending = start(api, { mode: 'adaptive', templateId: TEMPLATE });
        await vi.advanceTimersByTimeAsync(1_600);
        const r = await pending;
        expect(r.result?.status).toBe(201);
        expect(r.result?.body).toMatchObject({ weakTopicsUnavailable: true });
        expect(contractErrors('ExamStarted', r.result?.body)).toEqual([]);
        expect(order(r).sort()).toEqual(order(normal).sort());
      } finally {
        vi.useRealTimers();
      }
    });

    it('says the same when no reader is wired, and does not call it for a normal exam', async () => {
      expect((await start(setup(examDb().respond).api, { mode: 'adaptive', templateId: TEMPLATE })).result?.body).toMatchObject({ weakTopicsUnavailable: true });
      let called = false;
      const { api } = setup(examDb().respond, { weakTopics: async () => ((called = true), []) });
      expect((await start(api, { mode: 'timed', templateId: TEMPLATE })).result?.body).not.toHaveProperty('weakTopicsUnavailable');
      expect(called).toBe(false);
    });

    it('refuses a premium template before it calls adaptive', async () => {
      let called = false;
      const { api } = setup(examDb({ premium: true }).respond, { weakTopics: async () => ((called = true), []) });
      expect((await start(api, { mode: 'adaptive', templateId: TEMPLATE })).error?.code).toBe('TIER_REQUIRED');
      expect(called).toBe(false);
    });

    it('draws normally without a flag for a student with no weak topics', async () => {
      const { api } = setup(examDb().respond, { weakTopics: async () => [] });
      expect((await start(api, { mode: 'adaptive', templateId: TEMPLATE })).result?.body).not.toHaveProperty('weakTopicsUnavailable');
    });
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

  it('403s on a finished attempt with a premium question once exams own entitlement copy is gone; a running one stays open', async () => {
    // The token always says premium; only exams' own entitlement copy counts.
    const premiumItems = (entitled: boolean, status = 'SUBMITTED'): Responder => {
      const base = examDb({ status }).respond;
      return (text, values) => {
        if (text.includes('from exams.entitlements')) return entitled ? [{}] : [];
        const rows = base(text, values);
        return text.includes('q.type, q.stem') ? (rows as object[]).map((r, n) => ({ ...r, premium: n === 1 })) : rows;
      };
    };
    expect((await call(setup(premiumItems(false)).api.getExam, { attemptId: EXAM })).error?.code).toBe('TIER_REQUIRED');
    expect((await call(setup(premiumItems(true)).api.getExam, { attemptId: EXAM })).result?.status).toBe(200);
    expect((await call(setup(premiumItems(false, 'ACTIVE')).api.getExam, { attemptId: EXAM })).result?.status).toBe(200);
  });
});

describe('PUT /v1/exams/{attemptId}/answers/{questionId}', () => {
  const save = (base: Responder, answer: unknown, extra: object = {}) => {
    const { api, calls } = setup((text, values) => base(text, values) ?? (text.includes('set answer') ? [{ question_id: Q1 }] : undefined));
    return call(api.saveExamAnswer, { attemptId: EXAM, questionId: Q1 }, { method: 'PUT', body: { answer, ...extra } }).then((r) => ({ ...r, calls }));
  };

  it('saves the answer as the student', async () => {
    const { result, calls } = await save(examDb().respond, false);
    expect(result?.status).toBe(204);
    const update = calls.find((c) => c.text.includes('set answer'));
    expect(update?.actor.kind).toBe('student');
    expect(update?.values).toEqual([USER, EXAM, Q1, 'false', 0]);
  });

  it('passes on how long ago the answer was typed, and refuses anything but a non-negative integer', async () => {
    const { calls } = await save(examDb().respond, false, { typedAgoMs: 90_000 });
    expect(calls.find((c) => c.text.includes('set answer'))?.values).toEqual([USER, EXAM, Q1, 'false', 90_000]);
    for (const typedAgoMs of [-1, 1.5, '5', null, 1e300]) {
      const { error, calls: none } = await save(examDb().respond, false, { typedAgoMs });
      expect(error).toMatchObject({ code: 'VALIDATION_FAILED', extra: { errors: [{ path: 'typedAgoMs' }] } });
      expect(none.some((c) => c.text.includes('set answer'))).toBe(false);
    }
    expect((await save(examDb().respond, false, { typedAgoMs: 1, at: 2 })).error).toMatchObject({ extra: { errors: [{ path: 'at' }] } });
  });

  it('refuses the seconds and the hints of an exercise on an exam answer', async () => {
    for (const extra of [{ durationSec: 90 }, { hintsUsed: 2 }]) {
      const { error, calls } = await save(examDb().respond, false, extra);
      expect(error).toMatchObject({ code: 'VALIDATION_FAILED' });
      expect(calls.some((c) => c.text.includes('set answer'))).toBe(false);
    }
  });

  it('refuses an answer older than the stored one with CONFLICT and the stored answer, never 204 or EXAM_CLOSED', async () => {
    const base = examDb().respond;
    const stale: Responder = (text, values) =>
      text.includes('set answer') ? [] : text.startsWith('select answer from exams.attempt_items') ? [{ answer: true }] : base(text, values);
    expect((await save(stale, false, { typedAgoMs: 90_000 })).error).toMatchObject({ code: 'CONFLICT', extra: { answer: true } });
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

  it('stores no pass mark and sends no exam.graded for a practice attempt', async () => {
    const { api, calls } = setup(examDb({ mode: 'adaptive' }).respond);
    const { result } = await call(api.submitExam, { attemptId: EXAM }, { method: 'POST', headers: KEY });
    expect(result?.body).toMatchObject({ gradingStatus: 'PARTIAL' });
    expect(outbox(calls).map((e) => e['detail-type'])).toEqual(['exam.submitted']);
    expect(calls.find((c) => c.text.includes('set grading_status'))?.values).toEqual([USER, EXAM, 'PARTIAL', 2, false, 1, null]);
    expect(calls.some((c) => c.text.includes('count(*)::int as n from exams.attempts'))).toBe(false);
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
      attemptId: EXAM, mode: 'timed', gradingStatus: 'PARTIAL', maxScore: 2,
      items: [{ questionId: Q1, status: 'GRADED', score: 1, maxScore: 1, feedback: 'Rätt.' }, { questionId: Q2, status: 'PENDING_SYMBOLIC', maxScore: 1 }],
    });
    expect((await call(setup(examDb().respond).api.getExamResult, { attemptId: EXAM })).error?.code).toBe('CONFLICT');
  });

  it('shows the AI score, feedback and steps of a graded AI item, and a NOT_GRADED item without a score', async () => {
    const steps = [{ step: '$2x$', awarded: 2, maxScore: 2 }];
    const exam = examDb({ status: 'SUBMITTED', grading_status: 'COMPLETE', score: '2', max_score: '3', passed: true });
    const { api } = setup((text, values) =>
      text.includes('q.type, q.stem')
        ? [
            { question_id: Q1, type: 'aiGraded', stem, max_score: '3', answer: 'x', status: 'GRADED', score: '2', feedback: null, ai_feedback: { feedback: 'Good.', steps } },
            { question_id: Q2, type: 'aiGraded', stem, max_score: '4', answer: 'y', status: 'NOT_GRADED', score: null, feedback: null, ai_feedback: null },
          ]
        : exam.respond(text, values),
    );
    const { result } = await call(api.getExamResult, { attemptId: EXAM });
    expect(contractErrors('ExamResult', result?.body)).toEqual([]);
    expect(result?.body).toEqual({
      attemptId: EXAM, mode: 'timed', gradingStatus: 'COMPLETE', score: 2, maxScore: 3, passed: true,
      items: [{ questionId: Q1, status: 'GRADED', score: 2, maxScore: 3, feedback: 'Good.', steps }, { questionId: Q2, status: 'NOT_GRADED', maxScore: 4 }],
    });
  });
});

describe('GET /v1/exams/{attemptId}/review', () => {
  const steps = [{ step: '$x^2$', awarded: 1, maxScore: 2, comment: 'Half way.' }];
  /** `premium`: whether Q2 is a premium question; `entitled`: exams' own entitlement copy (the token always says premium). */
  const withKeys = (respond: Responder, { premium = false, entitled = false } = {}): Responder => (text, values) =>
    text.includes('i.ai_feedback, q.solution')
      ? [
          { question_id: Q1, answer: true, ai_feedback: null, solution: SOLUTION, answerKey: true, symbolicForm: null, units: null, premium: false },
          { question_id: Q2, answer: 'x', ai_feedback: { feedback: 'Close.', steps }, solution: null, answerKey: 'x^2', symbolicForm: 'x^2', units: null, premium },
        ]
      : text.includes('from exams.entitlements')
        ? (entitled ? [{}] : [])
        : respond(text, values);
  const review = { attemptId: EXAM, items: [{ questionId: Q1, solution: SOLUTION.en, answer: true }, { questionId: Q2, solution: 'x^2', answer: 'x', steps }] };

  it('shows the step-by-step solutions, the student answers and the AI steps once submitted, on the student role', async () => {
    const { api, calls } = setup(withKeys(examDb({ status: 'SUBMITTED' }).respond));
    const { result } = await call(api.getExamReview, { attemptId: EXAM }, { headers: { 'Accept-Language': 'sv' } });
    expect(contractErrors('ExamReview', result?.body)).toEqual([]);
    expect(result?.body).toEqual({
      attemptId: EXAM,
      items: [{ questionId: Q1, solution: SOLUTION.sv, answer: true }, { questionId: Q2, solution: 'x^2', answer: 'x', steps }],
    });
    expect(calls.find((c) => c.text.includes('q.solution'))?.actor.kind).toBe('student');
    // A free exam pays no entitlement read.
    expect(calls.some((c) => c.text.includes('exams.entitlements'))).toBe(false);
  });

  it('shows a premium question solution while the entitlement copy is premium, read in the student transaction', async () => {
    const { api, calls } = setup(withKeys(examDb({ status: 'SUBMITTED' }).respond, { premium: true, entitled: true }));
    expect((await call(api.getExamReview, { attemptId: EXAM })).result?.body).toEqual(review);
    expect(calls.find((c) => c.text.includes('exams.entitlements'))).toMatchObject({ actor: { kind: 'student' }, values: [USER] });
  });

  it('refuses the review with 403 TIER_REQUIRED once the student is downgraded, and still 404s on another student attempt', async () => {
    const downgraded = setup(withKeys(examDb({ status: 'SUBMITTED', grading_status: 'PARTIAL', max_score: '2' }).respond, { premium: true }));
    expect((await call(downgraded.api.getExamReview, { attemptId: EXAM })).error?.code).toBe('TIER_REQUIRED');
    // The result keeps the student's own grades.
    expect((await call(downgraded.api.getExamResult, { attemptId: EXAM })).result?.status).toBe(200);
    const other = setup(withKeys(examDb({ missing: true }).respond, { premium: true, entitled: true }));
    expect((await call(other.api.getExamReview, { attemptId: EXAM })).error?.code).toBe('NOT_FOUND');
    expect(other.calls.some((c) => c.text.includes('q.solution'))).toBe(false);
  });

  it('answers 409 while the exam is open, 404 for an unknown attempt, 401 without a token and 503 in maintenance', async () => {
    const open = setup(withKeys(examDb().respond));
    expect((await call(open.api.getExamReview, { attemptId: EXAM })).error).toMatchObject({ code: 'CONFLICT' });
    expect(open.calls.some((c) => c.text.includes('q.solution'))).toBe(false);
    expect((await call(setup(examDb({ missing: true }).respond).api.getExamReview, { attemptId: EXAM })).error?.code).toBe('NOT_FOUND');
    expect((await call(setup(examDb().respond).api.getExamReview, { attemptId: 'nope' })).error?.code).toBe('NOT_FOUND');
    expect((await call(setup(examDb().respond, { token: undefined }).api.getExamReview, { attemptId: EXAM })).error?.code).toBe('UNAUTHENTICATED');
    expect((await call(setup(examDb().respond, { maintenance: true }).api.getExamReview, { attemptId: EXAM })).error?.code).toBe('MAINTENANCE');
  });
});
