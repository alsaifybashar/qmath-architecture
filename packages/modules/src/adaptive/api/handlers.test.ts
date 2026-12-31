import { MaintenanceChecker, createIdempotencyRunner, problems } from '@qmath/server';
import type { HttpResult, IdempotencyRecord, IdempotencyStore } from '@qmath/server';
import { describe, expect, it, vi } from 'vitest';
import type { AnswerRecord } from '../../exams/answer-history/index.js';
import { fakeDb } from '../../fake-db.test-helper.js';
import { contractErrors } from './contract.test-helper.js';
import { createAdaptiveApi } from './handlers.js';
import type { AdaptiveApiDeps, AdaptiveHandler, ApiContext } from './handlers.js';

const USER = '01JF9A00000000000000000001';
const REC = '01JF9A00000000000000000002';
const COURSE = '01JF9A00000000000000000003';
const ITEM = '01JF9A00000000000000000004';
const TOPIC = '01JF9A00000000000000000005';
const claims = { 'qm:uid': USER, 'qm:tenant': 'b2c', 'qm:tier': 'premium', role: 'authenticated' };
const recRow = { recommendation_id: REC, item_type: 'lesson', item_id: ITEM, reason_code: 'WEAK_TOPIC', topic_id: TOPIC };

type Responder = (text: string, values: readonly unknown[]) => unknown[] | Error | undefined;

function setup(respond: Responder = () => [], options: { maintenance?: boolean; token?: string | undefined; order?: readonly string[] | Error | Promise<string[]>; answers?: AdaptiveApiDeps['answers']; openMistakes?: AdaptiveApiDeps['openMistakes'] } = {}) {
  const { db, calls } = fakeDb((text, values) => respond(text, values) ?? []);
  const orderReads: string[] = [];
  const errors: unknown[][] = [];
  const records = new Map<string, IdempotencyRecord>();
  const store: IdempotencyStore = {
    claim: async (key, record) => {
      const existing = records.get(key);
      if (existing) return existing;
      records.set(key, record);
      return undefined;
    },
    complete: async (key, result: HttpResult) => {
      const record = records.get(key);
      if (record) records.set(key, { ...record, status: 'completed', result });
    },
    release: async (key) => void records.delete(key),
  };
  const deps: AdaptiveApiDeps = {
    db,
    maintenance: new MaintenanceChecker({ module: 'adaptive', load: async () => ({ enabled: options.maintenance ?? false, until: null }) }),
    idempotency: createIdempotencyRunner({ store }),
    verifyToken: async (token) => {
      if (token === undefined) throw problems.unauthenticated();
      return claims;
    },
    accessToken: async () => ('token' in options ? options.token : 'jwt'),
    exerciseOrder: async (courseId) => {
      orderReads.push(courseId);
      if (options.order instanceof Error) throw options.order;
      return options.order ?? [];
    },
    answers: options.answers ?? (async () => []),
    openMistakes: options.openMistakes ?? (async () => []),
    onError: (...args) => void errors.push(args),
    configured: () => true,
    version: 'abc123',
    now: () => Date.parse('2026-12-12T10:00:00Z'),
    random: () => 0,
  };
  return { api: createAdaptiveApi(deps), calls, orderReads, errors };
}

async function call<P>(
  handler: AdaptiveHandler<P>,
  params: P,
  init: { method?: string; path?: string; headers?: Record<string, string>; body?: unknown } = {},
) {
  const headers = Object.fromEntries(Object.entries(init.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
  const ctx: ApiContext = { correlationId: 'corr-0001-test', headers };
  const request = new Request(`https://qmath.test${init.path ?? '/api/adaptive/v1/x'}`, {
    method: init.method ?? 'GET',
    headers: init.headers ?? {},
    ...(init.body === undefined ? {} : { body: typeof init.body === 'string' ? init.body : JSON.stringify(init.body) }),
  });
  try {
    return { result: (await handler(request, ctx, params)) as HttpResult, error: undefined };
  } catch (error) {
    return { result: undefined, error: error as { code?: string; status?: number } };
  }
}

describe('GET /v1/dashboard', () => {
  it('builds the dashboard from the student\'s own rows', async () => {
    const { api, calls } = setup((text) => {
      if (text.includes('dashboard_summary')) return [{ summary: { progress: [{ date: '2026-12-01', mastery: 0.5 }] }, current_streak: 3, longest_streak: 9 }];
      if (text.includes('adaptive.practice_days')) return [];
      if (text.includes('adaptive.mastery')) return [{ topic_id: TOPIC, mastery: '0.8500' }, { topic_id: ITEM, mastery: '0.2000' }];
      if (text.includes('adaptive.habits')) return [{ sessions: 2, active_seconds: 1200 }];
      if (text.includes('adaptive.recommendations')) return [recRow];
      if (text.includes('adaptive.topic_items')) return [{ item_id: ITEM, course_id: COURSE }];
      return undefined;
    });
    const { result } = await call(api.getDashboard, undefined);
    expect(contractErrors('Dashboard', result?.body)).toEqual([]);
    expect(result?.body).toMatchObject({
      strengths: [{ topicId: TOPIC, mastery: 0.85 }],
      weaknesses: [{ topicId: ITEM, mastery: 0.2 }],
      studyHabits: { activeDaysLast30: 1, avgSessionMin: 10 },
      streak: { current: 3, longest: 9 },
      topRecommendation: { recommendationId: REC, type: 'lesson', id: ITEM, courseId: COURSE, reasonCode: 'WEAK_TOPIC', topicId: TOPIC },
    });
    // Only the course of an item, which names no user, is read as the system actor.
    const items = calls.filter((q) => q.text.includes('topic_items'));
    expect(items).toMatchObject([{ actor: { kind: 'system' }, values: [[ITEM]] }]);
    expect(calls.filter((q) => !items.includes(q)).every((q) => q.actor.kind === 'student' && q.values[0] === USER)).toBe(true);
  });

  it('adds the last final exam results, oldest first, and the topics that lost most points', async () => {
    const { api, calls } = setup((text) => {
      if (text.includes('from adaptive.exam_summaries s')) return [{ topic_id: TOPIC, lost: '4.5' }];
      if (text.includes('adaptive.exam_summaries')) {
        return [
          { attempt_id: REC, day: '2026-12-20', score: '8', max_score: '10', passed: true },
          { attempt_id: ITEM, day: '2026-12-01', score: '4', max_score: '10', passed: false },
        ];
      }
      return undefined;
    });
    const { result } = await call(api.getDashboard, undefined);
    expect(contractErrors('Dashboard', result?.body)).toEqual([]);
    expect(result?.body).toMatchObject({
      examResults: [{ date: '2026-12-01', share: 0.4, passed: false }, { date: '2026-12-20', share: 0.8, passed: true }],
      examTopics: [{ topicId: TOPIC, lostPoints: 4.5 }],
    });
    expect(calls.filter((q) => q.text.includes('exam_summaries')).every((q) => q.actor.kind === 'student' && q.values[0] === USER)).toBe(true);
  });

  it('leaves out the exam results of a student without a final one', async () => {
    const { api } = setup();
    const { result } = await call(api.getDashboard, undefined);
    expect(result?.body).not.toHaveProperty('examResults');
    expect(result?.body).not.toHaveProperty('examTopics');
  });

  it('lists the topics to review today, longest due first, without future ones and ones without a published exercise', async () => {
    const topic = (n: number) => `01JF9A0000000000000000010${n}`;
    const row = (n: number, day: string, failed: boolean) => ({ topic_id: topic(n), day, failed });
    const { api, calls } = setup((text) => {
      if (text.includes('adaptive.practice_days')) {
        return [
          row(1, '2026-12-11', true),
          row(2, '2026-12-12', true),
          row(3, '2026-12-04', false),
          row(4, '2026-12-01', false),
          row(6, '2026-12-01', true),
        ];
      }
      if (text.includes('from adaptive.mastery')) return [{ topic_id: topic(3), mastery: '0.9200' }, { topic_id: topic(4), mastery: '0.7000' }];
      if (text.includes('topic_items')) return [1, 3, 4].map((n) => ({ topic_id: topic(n), course_id: COURSE, exercise_ids: [ITEM] }));
      return undefined;
    });
    const { result } = await call(api.getDashboard, undefined);
    expect(contractErrors('Dashboard', result?.body)).toEqual([]);
    expect(result?.body).toMatchObject({ reviewToday: [4, 3, 1].map((n) => ({ topicId: topic(n), courseId: COURSE, exerciseIds: [ITEM] })) });
    expect(calls.filter((q) => q.text.includes('topic_items'))).toMatchObject([{ actor: { kind: 'system' }, values: [[6, 4, 3, 1].map(topic)] }]);
    expect(calls.find((q) => q.text.includes('practice_days'))).toMatchObject({ actor: { kind: 'student' }, values: [USER] });
  });

  it('serves an empty dashboard to a new student', async () => {
    const { api } = setup();
    const { result } = await call(api.getDashboard, undefined);
    expect(contractErrors('Dashboard', result?.body)).toEqual([]);
    expect(result?.body).toMatchObject({ reviewToday: [] });
    expect(result?.body).not.toHaveProperty('topRecommendation');
    expect(result?.body).not.toHaveProperty('recommendationSnoozed');
  });

  it('says that a recommendation is snoozed only without a top one, and only while its item is published', async () => {
    const dashboard = async (active: unknown[], published: unknown[]) => {
      const { api } = setup((text) => {
        if (text.includes('topic_items')) return published;
        if (text.includes('snoozed_until > now()')) return [{ item_id: ITEM }];
        return text.includes('adaptive.recommendations') ? active : undefined;
      });
      const { result } = await call(api.getDashboard, undefined);
      expect(contractErrors('Dashboard', result?.body)).toEqual([]);
      return result?.body;
    };
    const course = { item_id: ITEM, course_id: COURSE };
    expect(await dashboard([], [course])).toMatchObject({ recommendationSnoozed: true });
    expect(await dashboard([{ ...recRow, item_id: REC }], [course])).toMatchObject({ recommendationSnoozed: true });
    expect(await dashboard([], [])).not.toHaveProperty('recommendationSnoozed');
    const top = await dashboard([recRow], [course]);
    expect(top).toHaveProperty('topRecommendation');
    expect(top).not.toHaveProperty('recommendationSnoozed');
  });

  it('answers 401 without a token and 503 MAINTENANCE in maintenance', async () => {
    expect((await call(setup(() => [], { token: undefined }).api.getDashboard, undefined)).error?.code).toBe('UNAUTHENTICATED');
    const { error } = await call(setup(() => [], { maintenance: true }).api.getDashboard, undefined, { path: '/api/adaptive/v1/dashboard' });
    expect(error?.code).toBe('MAINTENANCE');
  });
});

describe('GET /v1/recommendations', () => {
  it('lists active recommendations with bilingual reasons, without items that are no longer published', async () => {
    const { api, calls } = setup((text) => (text.includes('topic_items') ? [{ item_id: ITEM, course_id: COURSE }] : [recRow, { ...recRow, recommendation_id: TOPIC, item_id: REC }]));
    const { result } = await call(api.listRecommendations, undefined);
    expect(contractErrors('RecommendationList', result?.body)).toEqual([]);
    expect(result?.body).toMatchObject({ items: [{ id: ITEM, courseId: COURSE }] });
    expect(calls[0]?.values).toEqual([USER, 20]);
  });
});

describe('POST /v1/recommendations/{id}/dismiss', () => {
  it('dismisses or snoozes the caller\'s recommendation', async () => {
    const { api, calls } = setup(() => [{}]);
    expect((await call(api.dismissRecommendation, { recommendationId: REC }, { method: 'POST' })).result?.status).toBe(204);
    expect(calls[0]).toMatchObject({ actor: { kind: 'student' }, values: [USER, REC, null] });
    await call(api.dismissRecommendation, { recommendationId: REC }, { method: 'POST', body: { snoozeDays: 7 } });
    expect(calls[1]?.values).toEqual([USER, REC, 7]);
  });

  it('answers 404 for another user\'s or a malformed id, 400 for a bad body', async () => {
    const { api } = setup();
    expect((await call(api.dismissRecommendation, { recommendationId: REC }, { method: 'POST' })).error?.code).toBe('NOT_FOUND');
    expect((await call(api.dismissRecommendation, { recommendationId: 'x' }, { method: 'POST' })).error?.code).toBe('NOT_FOUND');
    const bad = await call(api.dismissRecommendation, { recommendationId: REC }, { method: 'POST', body: { snoozeDays: 0 } });
    expect(bad.error?.code).toBe('VALIDATION_FAILED');
  });

  it('replays an Idempotency-Key and refuses it with another body', async () => {
    const { api, calls } = setup(() => [{}]);
    const headers = { 'Idempotency-Key': '01JF9A0000000000000000000K' };
    const params = { recommendationId: REC };
    await call(api.dismissRecommendation, params, { method: 'POST', headers, body: { snoozeDays: 2 } });
    await call(api.dismissRecommendation, params, { method: 'POST', headers, body: { snoozeDays: 2 } });
    expect(calls).toHaveLength(1);
    const other = await call(api.dismissRecommendation, params, { method: 'POST', headers, body: { snoozeDays: 3 } });
    expect(other.error?.code).toBe('IDEMPOTENCY_KEY_REUSED');
  });
});

describe('GET /v1/mastery', () => {
  it('returns mastery per topic, filtered by course', async () => {
    const { api, calls } = setup(() => [{ topic_id: TOPIC, mastery: '0.5000' }]);
    const { result } = await call(api.getMastery, undefined, { path: `/api/adaptive/v1/mastery?courseId=${COURSE}` });
    expect(contractErrors('MasteryList', result?.body)).toEqual([]);
    expect(result?.body).toEqual({ courseId: COURSE, items: [{ topicId: TOPIC, mastery: 0.5 }] });
    expect(calls[0]?.values).toEqual([USER, COURSE]);
  });

  it('rejects a malformed courseId', async () => {
    const { error } = await call(setup().api.getMastery, undefined, { path: '/api/adaptive/v1/mastery?courseId=x' });
    expect(error?.code).toBe('VALIDATION_FAILED');
  });
});

describe('GET /v1/insights', () => {
  const READ_ABOUT = '01JF9A00000000000000000006';
  /** TOPIC was practised and is due since 9 December, READ_ABOUT only read about. */
  const state: Responder = (text) => {
    if (text.includes('adaptive.practice_days')) return ['2026-12-08', '2026-12-05'].map((day) => ({ topic_id: TOPIC, day, failed: true }));
    if (text.includes('adaptive.mastery')) return [{ topic_id: TOPIC, mastery: '0.2000' }, { topic_id: READ_ABOUT, mastery: '0.3000' }];
    if (text.includes('unnest')) return [{ topic_id: TOPIC, course_id: COURSE, exercise_ids: [ITEM] }];
    if (text.includes('difficulty')) {
      const known = [{ item_id: exercise(0), difficulty: 'hard', published: true }, { item_id: exercise(1), difficulty: 'easy', published: false }];
      return /where.*unpublished_at/s.test(text) ? known.filter((k) => k.published) : known;
    }
    return undefined;
  };
  const exercise = (i: number) => `01JF9A00000000000000001${String(i).padStart(3, '0')}`;
  /** Newest first, as exams gives them; the first of all, an answer to a hard exercise, was wrong. The second exercise is easy. */
  const history = (n: number): AnswerRecord[] =>
    Array.from({ length: n }, (_, i) => ({
      exerciseId: exercise(i % 1000), topicIds: [TOPIC], answeredAt: new Date(Date.UTC(2024, 0, 1 + i, 8)).toISOString(), status: 'GRADED' as const,
      correct: i > 0, durationSec: 60, hintsUsed: i === 1 ? 1 : 0, attemptNo: 1, canOpen: true,
    })).reverse();
  const open = [{ exerciseId: exercise(0), topicIds: [TOPIC] }];
  const held = { reviewToday: [{ topicId: TOPIC, courseId: COURSE, exerciseIds: [ITEM] }] };
  const partial = { answersAvailable: false, findings: [], ...held, topics: [{ topicId: TOPIC, mastery: 0.2, reviewOn: '2026-12-09', lastPractisedOn: '2026-12-08' }, { topicId: READ_ABOUT, mastery: 0.3 }] };

  it('counts the answers of the user of the token, whoever the request names', async () => {
    const asked: string[] = [];
    const { api, calls } = setup(state, { answers: async (userId) => (asked.push(userId), history(12)), openMistakes: async (userId) => (asked.push(userId), open) });
    const { result } = await call(api.getInsights, undefined, { path: `/api/adaptive/v1/insights?userId=${REC}&qm:uid=${REC}`, headers: { 'x-user-id': REC } });
    expect(result).toMatchObject({ status: 200, headers: { 'cache-control': 'private, no-store' } });
    expect(contractErrors('Insights', result?.body)).toEqual([]);
    expect(result?.body).toEqual({
      answersAvailable: true,
      firstTries: 12,
      findings: [{ code: 'REVIEW_DUE', kind: 'fact', topicId: TOPIC, count: 1 }, { code: 'OPEN_MISTAKES', kind: 'fact', open: 1, wrong: 1 }],
      levels: [
        { difficulty: 'easy', firstTries: 1, right: 1, groups: [] },
        { difficulty: 'medium', firstTries: 10, right: 10, groups: [] },
        { difficulty: 'hard', firstTries: 1, right: 0, groups: [] },
      ],
      mistakes: { open: 1, repaired: 0 },
      ...held,
      topics: [
        { topicId: TOPIC, mastery: 0.2, reviewOn: '2026-12-09', lastPractisedOn: '2026-12-08', answers: 12, firstTries: 12, right: 11, rightWithHint: 1, mistakes: { open: 1, repaired: 0 }, lastFive: [true, true, true, true, true] },
        // Mastery 0.3 is only the starting value: no answers and no dates.
        { topicId: READ_ABOUT, mastery: 0.3, answers: 0, firstTries: 0, right: 0, rightWithHint: 0, mistakes: { open: 0, repaired: 0 }, lastFive: [] },
      ],
    });
    expect(asked).toEqual([USER, USER]);
    const own = calls.filter((q) => !q.text.includes('topic_items'));
    expect(own.length).toBeGreaterThan(0);
    expect(own.every((q) => q.actor.kind === 'student' && q.values[0] === USER)).toBe(true);
    expect(calls.filter((q) => !own.includes(q)).every((q) => q.actor.kind === 'system' && !JSON.stringify(q.values).includes(USER))).toBe(true);
  });

  it('takes the open mistakes from exams, whatever the topic graph says, and leaves out a repaired one that the student cannot open', async () => {
    // Exams: exercise 0 went wrong and then right, and is closed to the student; exercise 1 is open though the graph has it unpublished.
    const repeat: AnswerRecord = { ...(history(1)[0] as AnswerRecord), answeredAt: '2026-01-01T08:00:00Z', correct: true, attemptNo: 2 };
    const answers = [repeat, ...history(12)].map((a) => ({ ...a, canOpen: a.exerciseId !== exercise(0) }));
    const openMistakes = async () => [{ exerciseId: exercise(1), topicIds: [TOPIC] }];
    const { result } = await call(setup(state, { answers: async () => answers, openMistakes }).api.getInsights, undefined);
    expect(result?.body).toMatchObject({
      firstTries: 12,
      findings: [{ code: 'REVIEW_DUE' }, { code: 'OPEN_MISTAKES', open: 1, wrong: 1 }],
      mistakes: { open: 1, repaired: 0 },
      topics: [{ answers: 13, mistakes: { open: 1, repaired: 0 } }, {}],
    });
  });

  it('keeps to the contract with patterns', async () => {
    // Quick answers are wrong, the later half is better, and every right answer used a hint.
    const answers = history(80).map((a, i) => ({ ...a, hintsUsed: 1, correct: i < 40 || i % 4 === 0, durationSec: i < 40 || i % 4 === 0 ? 60 : 5 }));
    const { result } = await call(setup(state, { answers: async () => answers }).api.getInsights, undefined);
    expect(contractErrors('Insights', result?.body)).toEqual([]);
    expect(result?.body).toMatchObject({ findings: [{ code: 'IMPROVING' }, { code: 'TOO_FAST' }, { code: 'HINTS' }] });
  });

  it('serves a new student', async () => {
    const { result } = await call(setup().api.getInsights, undefined);
    expect(contractErrors('Insights', result?.body)).toEqual([]);
    expect(result?.body).toMatchObject({ answersAvailable: true, firstTries: 0, findings: [], reviewToday: [], topics: [] });
  });

  it.each(['answers', 'openMistakes'] as const)('answers with what adaptive holds when the read of %s fails, and reports the error without the user', async (read) => {
    const down = new Error('exams is down');
    const { api, errors } = setup(state, { answers: async () => history(12), [read]: async () => Promise.reject(down) });
    const { result } = await call(api.getInsights, undefined);
    expect(contractErrors('Insights', result?.body)).toEqual([]);
    expect(result).toMatchObject({ status: 200 });
    expect(result?.body).toEqual(partial);
    expect(errors).toEqual([[down, 'corr-0001-test']]);
  });

  it.each(['answers', 'openMistakes'] as const)('does the same after 1.5 s without the %s', async (read) => {
    vi.useFakeTimers();
    try {
      const { api, errors } = setup(state, { answers: async () => history(12), [read]: () => new Promise(() => undefined) });
      let settled = false;
      const answer = call(api.getInsights, undefined).finally(() => (settled = true));
      await vi.advanceTimersByTimeAsync(1_400);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(200);
      expect((await answer).result?.body).toEqual(partial);
      expect(errors).toEqual([[expect.objectContaining({ message: 'the answers took longer than 1500 ms' }), 'corr-0001-test']]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('takes well under the 10 s of the route for 1,000 answers', async () => {
    const { api } = setup(state, { answers: async () => history(1000) });
    const start = performance.now();
    expect((await call(api.getInsights, undefined)).result?.body).toMatchObject({ firstTries: 1000 });
    expect(performance.now() - start).toBeLessThan(1_000);
  });

  it('answers 401 without a token and 503 MAINTENANCE in maintenance, without reading the answers', async () => {
    const answers = vi.fn(async () => []);
    expect((await call(setup(state, { token: undefined, answers }).api.getInsights, undefined)).error?.code).toBe('UNAUTHENTICATED');
    const { error } = await call(setup(state, { maintenance: true, answers }).api.getInsights, undefined, { path: '/api/adaptive/v1/insights' });
    expect(error?.code).toBe('MAINTENANCE');
    expect(answers).not.toHaveBeenCalled();
  });
});

describe('POST /v1/practice-sets', () => {
  const body = { courseId: COURSE, size: 1, focus: 'weak' };
  const world = (attempted: string[] = []): Responder => (text) => {
    if (text.includes('topic_items')) return [{ item_id: ITEM, topic_ids: [TOPIC] }, { item_id: REC, topic_ids: [COURSE] }];
    if (text.includes('adaptive.mastery')) return [{ topic_id: TOPIC, mastery: '0.1000' }];
    if (text.includes('attempted_exercises')) return attempted.map((exercise_id, i) => ({ exercise_id, needs_repeat: i > 0, last_at: new Date(0) }));
    return undefined;
  };

  it('selects the weakest exercises for any student, without looking at the tier', async () => {
    const { api, calls } = setup(world());
    const { result } = await call(api.createPracticeSet, undefined, { method: 'POST', body });
    expect(contractErrors('PracticeSet', result?.body)).toEqual([]);
    expect(result?.body).toEqual({ itemIds: [ITEM], unattemptedCount: 1 });
    expect(calls.some((q) => q.text.includes('tier_projection'))).toBe(false);
    expect(calls.find((q) => q.text.includes('topic_items'))).toMatchObject({ actor: { kind: 'system' }, values: [COURSE, null] });
    expect(calls.find((q) => q.text.includes('attempted_exercises'))).toMatchObject({ actor: { kind: 'student' }, values: [USER] });
  });

  it('takes new exercises in the order of the course, and by ID with the error reported when that cannot be read', async () => {
    const unmet: Responder = (text, values) => (text.includes('adaptive.mastery') ? [] : world()(text, values));
    const pick = async (order: readonly string[] | Error) => {
      const { api, orderReads, errors } = setup(unmet, { order });
      const { result } = await call(api.createPracticeSet, undefined, { method: 'POST', body: { ...body, size: 5 } });
      expect(orderReads).toEqual([COURSE]);
      return { itemIds: (result?.body as { itemIds: string[] } | undefined)?.itemIds, errors };
    };
    expect(await pick([ITEM, REC])).toEqual({ itemIds: [ITEM, REC], errors: [] });
    const down = new Error('content is down');
    expect(await pick(down)).toEqual({ itemIds: [REC, ITEM], errors: [[down, 'corr-0001-test']] });
  });

  it('goes on by ID after 1.5 s without the order of the course, also when that read fails later', async () => {
    vi.useFakeTimers();
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    try {
      let fail: (error: Error) => void = () => undefined;
      const failsLate = new Promise<string[]>((_, reject) => (fail = reject));
      for (const order of [new Promise<string[]>(() => undefined), failsLate]) {
        const { api, errors } = setup((text, values) => (text.includes('adaptive.mastery') ? [] : world()(text, values)), { order });
        let settled = false;
        const answer = call(api.createPracticeSet, undefined, { method: 'POST', body: { ...body, size: 5 } }).finally(() => (settled = true));
        await vi.advanceTimersByTimeAsync(1_400);
        expect(settled).toBe(false);
        await vi.advanceTimersByTimeAsync(200);
        expect((await answer).result?.body).toEqual({ itemIds: [REC, ITEM], unattemptedCount: 2 });
        expect(errors).toEqual([[expect.objectContaining({ message: 'the course order took longer than 1500 ms' }), 'corr-0001-test']]);
      }
      vi.useRealTimers();
      fail(new Error('content is down'));
      await new Promise((resolve) => setImmediate(resolve));
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', unhandled);
      vi.useRealTimers();
    }
  });

  it.each([{ topicId: TOPIC }, { focus: 'mixed' }])('does not read the order of the course for %o', async (choice) => {
    const { api, orderReads } = setup(world());
    expect((await call(api.createPracticeSet, undefined, { method: 'POST', body: { ...body, ...choice } })).result?.status).toBe(200);
    expect(orderReads).toEqual([]);
  });

  it('puts exercises never attempted first and counts them', async () => {
    const { api } = setup(world([ITEM]));
    const { result } = await call(api.createPracticeSet, undefined, { method: 'POST', body: { ...body, size: 5 } });
    expect(result?.body).toEqual({ itemIds: [REC, ITEM], unattemptedCount: 1 });
  });

  it('puts what went wrong before what did not, with one query for the topic graph and two for the student', async () => {
    const { api, calls } = setup(world([ITEM, REC]));
    const { result } = await call(api.createPracticeSet, undefined, { method: 'POST', body: { ...body, size: 5 } });
    expect(result?.body).toEqual({ itemIds: [REC, ITEM], unattemptedCount: 0 });
    expect(calls.filter((q) => q.text.includes('from adaptive.'))).toHaveLength(3);
  });

  it('narrows the set to one topic', async () => {
    const { api, calls } = setup(world());
    await call(api.createPracticeSet, undefined, { method: 'POST', body: { ...body, topicId: TOPIC } });
    expect(calls.find((q) => q.text.includes('topic_items'))?.values).toEqual([COURSE, TOPIC]);
    expect((await call(api.createPracticeSet, undefined, { method: 'POST', body: { ...body, topicId: 'x' } })).error?.code).toBe('VALIDATION_FAILED');
  });

  it('rejects unknown fields and out-of-range sizes', async () => {
    const { api } = setup(world());
    expect((await call(api.createPracticeSet, undefined, { method: 'POST', body: { ...body, userId: USER } })).error?.code).toBe('VALIDATION_FAILED');
    expect((await call(api.createPracticeSet, undefined, { method: 'POST', body: { ...body, size: 51 } })).error?.code).toBe('VALIDATION_FAILED');
  });
});

describe('GET /v1/health', () => {
  it('reports health from the database only and works in maintenance', async () => {
    const { api } = setup(() => [], { maintenance: true });
    const { result } = await call(api.getHealth, undefined, { path: '/api/adaptive/v1/health' });
    expect(result?.body).toEqual({ status: 'ok', module: 'adaptive', version: 'abc123' });
    expect((await call(setup(() => new Error('down')).api.getHealth, undefined)).error?.code).toBe('DEPENDENCY_UNAVAILABLE');
  });
});
